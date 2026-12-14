import { Database } from "bun:sqlite";
import crypto from "crypto";
import fs from "fs";
import path from "path";

const PORT = Number(process.env.COURIER_PORT || 4100);
const HOST = process.env.COURIER_HOST || "127.0.0.1";
const COURIER_KEY = process.env.COURIER_KEY || "ganti_kunci_kurir_lokal";

const DB_PATH = path.resolve(
  process.env.SQLITE_PATH || "./repp-state/repp_hub.sqlite"
);

const SEED_DATA_DIR = process.env.SEED_DATA_DIR
  ? path.resolve(process.env.SEED_DATA_DIR)
  : "";

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const ALLOWED_REPP_DIALOG_FILES = [
  "dialog.json",
  "dialog_tentang.json",
  "dialog_proyek.json",
  "afk.json",
  "afkspecial.json",
  "quotes.json",
  "projects.json",
];
const ALLOWED_DIALOG_SET = new Set(ALLOWED_REPP_DIALOG_FILES);

const db = new Database(DB_PATH, { create: true });
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA synchronous = NORMAL;");
db.exec("PRAGMA busy_timeout = 5000;");
db.exec("PRAGMA foreign_keys = ON;");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    peek_password TEXT DEFAULT '',
    role TEXT NOT NULL DEFAULT 'user',
    name_color TEXT DEFAULT '',
    bio TEXT DEFAULT '',
    wins INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    matches_played INTEGER NOT NULL DEFAULT 0,
    total_damage INTEGER NOT NULL DEFAULT 0,
    favorite_character TEXT NOT NULL DEFAULT 'classic',
    last_login TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS repp_visitors (
    session_id TEXT PRIMARY KEY,
    ip TEXT NOT NULL DEFAULT '127.0.0.1',
    name TEXT NOT NULL DEFAULT '',
    timestamp TEXT NOT NULL,
    seen_intro INTEGER NOT NULL DEFAULT 1,
    location TEXT NOT NULL DEFAULT 'Unknown',
    coords TEXT NOT NULL DEFAULT '',
    maps TEXT NOT NULL DEFAULT '',
    browser TEXT NOT NULL DEFAULT 'Unknown',
    os TEXT NOT NULL DEFAULT 'Unknown',
    device TEXT NOT NULL DEFAULT 'desktop'
  );

  CREATE TABLE IF NOT EXISTS repp_dialogs (
    file_name TEXT PRIMARY KEY,
    content_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS games (
    id TEXT PRIMARY KEY,
    owner_id INTEGER,
    name TEXT NOT NULL,
    r2_key TEXT NOT NULL,
    size INTEGER DEFAULT 0,
    year INTEGER DEFAULT 2025,
    screen TEXT DEFAULT '',
    mod_info TEXT DEFAULT '',
    vendor TEXT DEFAULT '',
    version TEXT DEFAULT '1.0',
    changelog TEXT DEFAULT '',
    downloads INTEGER DEFAULT 0,
    description TEXT DEFAULT '',
    cover TEXT DEFAULT '',
    screenshot_folder TEXT DEFAULT '',
    folder_slug TEXT DEFAULT '',
    icon TEXT DEFAULT 'default.png',
    comments_open INTEGER NOT NULL DEFAULT 1,
    is_hidden INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS forum_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    game_id TEXT,
    post_type TEXT DEFAULT 'release',
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    image_key TEXT,
    comments_open INTEGER NOT NULL DEFAULT 1,
    is_hidden INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    target_type TEXT NOT NULL CHECK(target_type IN ('game', 'forum')),
    target_id TEXT NOT NULL,
    body TEXT NOT NULL,
    image_key TEXT,
    is_hidden INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_keybinds (
    user_id INTEGER PRIMARY KEY,
    keybinds_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS password_reset_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    username TEXT NOT NULL,
    note TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    requested_at TEXT NOT NULL,
    resolved_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

// Migrasi aman untuk kolom baru
for (const alterSql of [
  `ALTER TABLE users ADD COLUMN peek_password TEXT DEFAULT ''`,
  `ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'`,
  `ALTER TABLE users ADD COLUMN name_color TEXT DEFAULT ''`,
  `ALTER TABLE users ADD COLUMN wins INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN losses INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN matches_played INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN total_damage INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN favorite_character TEXT NOT NULL DEFAULT 'classic'`,
  `ALTER TABLE users ADD COLUMN last_login TEXT`,
  `ALTER TABLE games ADD COLUMN comments_open INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE games ADD COLUMN is_hidden INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE forum_posts ADD COLUMN comments_open INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE forum_posts ADD COLUMN image_key TEXT`,
  `ALTER TABLE forum_posts ADD COLUMN is_hidden INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE comments ADD COLUMN image_key TEXT`,
  `ALTER TABLE comments ADD COLUMN is_hidden INTEGER NOT NULL DEFAULT 0`,
]) {
  try {
    db.exec(alterSql);
  } catch (_e) {}
}

function generateRandomPassword(length = 10) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function getDefaultDialogValue(filename) {
  return filename === "dialog.json" || filename.startsWith("dialog_") ? {} : [];
}

function isEmptyJsonPlaceholder(rawStr) {
  if (!rawStr) return true;
  const compact = String(rawStr).replace(/\s+/g, "");
  return compact === "{}" || compact === "[]";
}

function seedDialogsIfMissing() {
  const now = new Date().toISOString();
  for (const filename of ALLOWED_REPP_DIALOG_FILES) {
    const existing = db
      .query("SELECT file_name, content_json FROM repp_dialogs WHERE file_name = ?")
      .get(filename);

    if (existing && !isEmptyJsonPlaceholder(existing.content_json)) continue;

    let initialValue = getDefaultDialogValue(filename);
    if (SEED_DATA_DIR) {
      const candidate = path.join(SEED_DATA_DIR, filename);
      if (fs.existsSync(candidate)) {
        try {
          const raw = fs.readFileSync(candidate, "utf-8").trim();
          if (raw) initialValue = JSON.parse(raw);
        } catch (err) {
          console.error(`[SEED DIALOG ERROR] ${candidate}:`, err.message);
        }
      }
    }

    db.query(
      `INSERT INTO repp_dialogs (file_name, content_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(file_name) DO UPDATE SET
         content_json = excluded.content_json,
         updated_at = excluded.updated_at`
    ).run(filename, JSON.stringify(initialValue), now);
  }
}

seedDialogsIfMissing();

function getDialogFromDb(filename) {
  if (!ALLOWED_DIALOG_SET.has(filename)) return null;
  const row = db
    .query("SELECT content_json FROM repp_dialogs WHERE file_name = ?")
    .get(filename);

  if (!row) {
    const fallback = getDefaultDialogValue(filename);
    db.query(
      "INSERT OR IGNORE INTO repp_dialogs (file_name, content_json, updated_at) VALUES (?, ?, ?)"
    ).run(filename, JSON.stringify(fallback), new Date().toISOString());
    return fallback;
  }

  try {
    return JSON.parse(row.content_json);
  } catch {
    return getDefaultDialogValue(filename);
  }
}

function saveDialogToDb(filename, payload) {
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO repp_dialogs (file_name, content_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(file_name) DO UPDATE SET
       content_json = excluded.content_json,
       updated_at = excluded.updated_at`
  ).run(filename, JSON.stringify(payload), now);
}

function rowToVisitorObj(row) {
  return {
    ip: row.ip ?? "127.0.0.1",
    name: row.name ?? "",
    timestamp: row.timestamp ?? new Date().toISOString(),
    seenIntro: Boolean(row.seen_intro),
    location: row.location ?? "Unknown",
    coords: row.coords ?? "",
    maps: row.maps ?? "",
    browser: row.browser ?? "Unknown",
    os: row.os ?? "Unknown",
    device: row.device ?? "desktop",
  };
}

function getAllVisitorsMap() {
  const rows = db
    .query("SELECT * FROM repp_visitors ORDER BY timestamp DESC")
    .all();
  const result = {};
  for (const r of rows) {
    result[r.session_id] = rowToVisitorObj(r);
  }
  return result;
}

function hashPasswordScrypt(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

async function verifyAnyPassword(password, storedHash) {
  if (!password || !storedHash) return false;

  if (storedHash.includes(":")) {
    const [salt, originalHex] = storedHash.split(":");
    const derived = crypto.scryptSync(password, salt, 64);
    const original = Buffer.from(originalHex, "hex");
    if (derived.length !== original.length) return false;
    return crypto.timingSafeEqual(derived, original);
  }

  try {
    return await Bun.password.verify(password, storedHash);
  } catch {
    return false;
  }
}

function runTx(fn) {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function formatUserProfile(user) {
  return {
    id: user.id,
    username: user.username,
    display_name: user.display_name || user.username,
    peek_password: user.peek_password || "",
    role: user.role || "user",
    name_color: user.name_color || "",
    bio: user.bio || "",
    wins: user.wins ?? 0,
    losses: user.losses ?? 0,
    matches_played: user.matches_played ?? 0,
    matchesPlayed: user.matches_played ?? 0,
    total_damage: user.total_damage ?? 0,
    totalDamage: user.total_damage ?? 0,
    favorite_character: user.favorite_character || "classic",
    favoriteCharacter: user.favorite_character || "classic",
    last_login: user.last_login || null,
    lastLogin: user.last_login || null,
    created_at: user.created_at,
  };
}

function deleteUserAndAllData(uid) {
  return runTx(() => {
    const user = db.query("SELECT id, username FROM users WHERE id = ?").get(uid);
    if (!user) return null;

    // Ambil seluruh game & post milik user agar komentar yang menempel di kontennya juga bersih
    const userGames = db.query("SELECT id FROM games WHERE owner_id = ?").all(uid);
    for (const g of userGames) {
      db.query("DELETE FROM comments WHERE target_type = 'game' AND target_id = ?").run(String(g.id));
    }

    const userPosts = db.query("SELECT id FROM forum_posts WHERE user_id = ?").all(uid);
    for (const fp of userPosts) {
      db.query("DELETE FROM comments WHERE target_type = 'forum' AND target_id = ?").run(String(fp.id));
    }

    // Hapus semua komentar, post forum, game, keybinds fight, reset request, dan akun utama
    db.query("DELETE FROM comments WHERE user_id = ?").run(uid);
    db.query("DELETE FROM forum_posts WHERE user_id = ?").run(uid);
    db.query("DELETE FROM games WHERE owner_id = ?").run(uid);
    db.query("DELETE FROM user_keybinds WHERE user_id = ?").run(uid);
    db.query("DELETE FROM password_reset_requests WHERE user_id = ?").run(uid);
    db.query("DELETE FROM users WHERE id = ?").run(uid);

    return user;
  });
}

Bun.serve({
  hostname: HOST,
  port: PORT,
  async fetch(req) {
    if (req.headers.get("x-courier-key") !== COURIER_KEY) {
      return Response.json({ error: "Forbidden" }, { status: 403 });
    }

    const url = new URL(req.url);
    const p = url.pathname;
    const method = req.method;

    try {
      // ============================================================
      // 1. AUTENTIKASI TERPADU & LUPA PASSWORD
      // ============================================================
      if (p === "/crud/auth/login" && method === "POST") {
        const { username, password } = await req.json();
        const cleanUser = String(username || "").trim().toLowerCase();
        const user = db
          .query("SELECT * FROM users WHERE LOWER(username) = ? LIMIT 1")
          .get(cleanUser);

        const valid = user
          ? await verifyAnyPassword(String(password || ""), user.password_hash)
          : false;

        if (!valid) {
          return Response.json(
            { ok: false, error: "Username atau password salah" },
            { status: 401 }
          );
        }

        const now = new Date().toISOString();
        db.query("UPDATE users SET last_login = ? WHERE id = ?").run(now, user.id);
        const refreshed = db.query("SELECT * FROM users WHERE id = ?").get(user.id);

        return Response.json({
          ok: true,
          user: formatUserProfile(refreshed),
        });
      }

      if (p === "/crud/auth/forgot-password" && method === "POST") {
        const { username, note } = await req.json();
        const cleanUser = String(username || "").trim().toLowerCase();
        const user = db
          .query("SELECT id, username FROM users WHERE LOWER(username) = ? LIMIT 1")
          .get(cleanUser);

        if (!user) {
          return Response.json(
            { ok: false, error: "Username tidak ditemukan" },
            { status: 404 }
          );
        }

        const existing = db
          .query(
            "SELECT id FROM password_reset_requests WHERE user_id = ? AND status = 'pending'"
          )
          .get(user.id);

        if (!existing) {
          db.query(
            `INSERT INTO password_reset_requests (user_id, username, note, status, requested_at)
             VALUES (?, ?, ?, 'pending', ?)`
          ).run(
            user.id,
            user.username,
            String(note || "").trim(),
            new Date().toISOString()
          );
        }

        return Response.json({
          ok: true,
          alreadyPending: Boolean(existing),
          message:
            "Permintaan reset password telah dikirim ke Super Admin. Password lama tetap berlaku sampai di-reset oleh Super Admin.",
        });
      }

      // ============================================================
      // 2. CRUD PENGGUNA (USERS)
      // ============================================================
      if (p === "/crud/users" && method === "GET") {
        const rows = db
          .query(
            `SELECT u.id, u.username, u.display_name, u.peek_password, u.role, u.name_color,
                    u.bio, u.wins, u.losses, u.matches_played, u.total_damage,
                    u.favorite_character, u.last_login, u.created_at,
                    (SELECT COUNT(*) FROM games g WHERE g.owner_id = u.id) AS games_count,
                    (SELECT COUNT(*) FROM forum_posts fp WHERE fp.user_id = u.id) AS posts_count,
                    (SELECT COUNT(*) FROM comments c WHERE c.user_id = u.id) AS comments_count
             FROM users u
             ORDER BY u.id DESC`
          )
          .all();
        return Response.json({ ok: true, data: rows });
      }

      if (p === "/crud/users" && method === "POST") {
        const { username, display_name, password, bio, role, name_color } = await req.json();
        const cleanUser = String(username || "").trim().toLowerCase();
        const plainPassword = String(password || "");

        if (!/^[a-z0-9_]{3,24}$/.test(cleanUser) || plainPassword.length < 4) {
          return Response.json(
            {
              ok: false,
              error: "Username 3-24 karakter dan password minimal 4 karakter",
            },
            { status: 400 }
          );
        }

        if (db.query("SELECT id FROM users WHERE LOWER(username) = ?").get(cleanUser)) {
          return Response.json(
            { ok: false, error: "Username sudah terdaftar" },
            { status: 409 }
          );
        }

        const now = new Date().toISOString();
        const safeRole = role === "admin" ? "admin" : "user";
        const safeColor = name_color ? String(name_color).trim() : "";

        const info = db
          .query(
            `INSERT INTO users (
               username, display_name, password_hash, peek_password, role, name_color, bio,
               wins, losses, matches_played, total_damage, favorite_character, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 'classic', ?)`
          )
          .run(
            cleanUser,
            String(display_name || cleanUser).trim(),
            hashPasswordScrypt(plainPassword),
            plainPassword,
            safeRole,
            safeColor,
            String(bio || "").trim(),
            now
          );

        const created = db
          .query(
            `SELECT id, username, display_name, peek_password, role, name_color, bio, wins, losses,
                    matches_played, total_damage, favorite_character, last_login, created_at
             FROM users WHERE id = ?`
          )
          .get(Number(info.lastInsertRowid));

        return Response.json({ ok: true, data: created }, { status: 201 });
      }

      if (p === "/crud/users" && method === "PUT") {
        const { id, username, display_name, bio, new_password, role, name_color } = await req.json();
        const uid = Number(id);
        const current = db.query("SELECT * FROM users WHERE id = ?").get(uid);
        if (!current) {
          return Response.json(
            { ok: false, error: "User tidak ditemukan" },
            { status: 404 }
          );
        }

        let nextUsername = current.username;
        if (username !== undefined) {
          const cleanNew = String(username).trim().toLowerCase();
          if (!/^[a-z0-9_]{3,24}$/.test(cleanNew)) {
            return Response.json(
              { ok: false, error: "Username harus 3-24 karakter (huruf kecil, angka, underscore)" },
              { status: 400 }
            );
          }
          const dup = db
            .query("SELECT id FROM users WHERE LOWER(username) = ? AND id != ?")
            .get(cleanNew, uid);
          if (dup) {
            return Response.json(
              { ok: false, error: "Username sudah dipakai akun lain" },
              { status: 409 }
            );
          }
          nextUsername = cleanNew;
        }

        const nextName =
          display_name !== undefined ? String(display_name).trim() : current.display_name;
        const nextBio = bio !== undefined ? String(bio).trim() : current.bio;
        const nextRole =
          role !== undefined ? (role === "admin" ? "admin" : "user") : (current.role || "user");
        const nextColor =
          name_color !== undefined ? String(name_color).trim() : (current.name_color || "");

        let nextHash = current.password_hash;
        let nextPeek = current.peek_password || "";
        if (new_password && String(new_password).length >= 4) {
          nextPeek = String(new_password);
          nextHash = hashPasswordScrypt(nextPeek);
        }

        runTx(() => {
          db.query(
            `UPDATE users
             SET username = ?, display_name = ?, bio = ?, role = ?, name_color = ?,
                 password_hash = ?, peek_password = ?
             WHERE id = ?`
          ).run(nextUsername, nextName, nextBio, nextRole, nextColor, nextHash, nextPeek, uid);

          if (nextUsername !== current.username) {
            db.query("UPDATE password_reset_requests SET username = ? WHERE user_id = ?").run(
              nextUsername,
              uid
            );
          }
        });

        const updated = db
          .query(
            `SELECT id, username, display_name, peek_password, role, name_color, bio, wins, losses,
                    matches_played, total_damage, favorite_character, last_login, created_at
             FROM users WHERE id = ?`
          )
          .get(uid);

        return Response.json({ ok: true, data: updated });
      }

      if (p === "/crud/users" && method === "DELETE") {
        const uid = Number(url.searchParams.get("id"));
        const deleted = deleteUserAndAllData(uid);
        if (!deleted) {
          return Response.json({ ok: false, error: "User tidak ditemukan" }, { status: 404 });
        }
        return Response.json({ ok: true, deleted });
      }

      // ============================================================
      // 3. RESET PASSWORD ACAK & PERMINTAAN RESET PASSWORD
      // ============================================================
      if (p === "/crud/reset-requests" && method === "GET") {
        const rows = db
          .query(
            `SELECT r.*, u.display_name, u.peek_password
             FROM password_reset_requests r
             LEFT JOIN users u ON u.id = r.user_id
             ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.id DESC`
          )
          .all();
        return Response.json({ ok: true, data: rows });
      }

      if (p === "/crud/reset-requests/approve" && method === "POST") {
        const body = await req.json();
        const { requestId, userId } = body;
        const now = new Date().toISOString();
        const randomPwd =
          body.customPassword && String(body.customPassword).trim().length >= 4
            ? String(body.customPassword).trim()
            : generateRandomPassword(10);
        const resetHash = hashPasswordScrypt(randomPwd);

        const result = runTx(() => {
          let targetUserId = userId ? Number(userId) : null;
          let reqRow = null;

          if (requestId) {
            reqRow = db
              .query("SELECT * FROM password_reset_requests WHERE id = ?")
              .get(Number(requestId));
            if (!reqRow) return null;
            targetUserId = reqRow.user_id;
          }

          const user = db.query("SELECT id, username FROM users WHERE id = ?").get(targetUserId);
          if (!user) return null;

          db.query("UPDATE users SET password_hash = ?, peek_password = ? WHERE id = ?").run(
            resetHash,
            randomPwd,
            user.id
          );

          if (reqRow) {
            db.query(
              "UPDATE password_reset_requests SET status = 'completed', resolved_at = ? WHERE id = ?"
            ).run(now, reqRow.id);
          } else {
            db.query(
              "UPDATE password_reset_requests SET status = 'completed', resolved_at = ? WHERE user_id = ? AND status = 'pending'"
            ).run(now, user.id);
          }

          return {
            user_id: user.id,
            username: user.username,
            reset_to: randomPwd,
          };
        });

        if (!result) {
          return Response.json(
            { ok: false, error: "Data request/user tidak ditemukan" },
            { status: 404 }
          );
        }

        return Response.json({ ok: true, data: result });
      }

      if (p === "/crud/reset-requests/reject" && method === "POST") {
        const { requestId } = await req.json();
        db.query(
          "UPDATE password_reset_requests SET status = 'rejected', resolved_at = ? WHERE id = ?"
        ).run(new Date().toISOString(), Number(requestId));
        return Response.json({ ok: true });
      }

      if (p === "/crud/reset-requests" && method === "DELETE") {
        const id = Number(url.searchParams.get("id"));
        db.query("DELETE FROM password_reset_requests WHERE id = ?").run(id);
        return Response.json({ ok: true });
      }

      // ============================================================
      // 4. CRUD REPP.MY.ID DI SQLITE
      // ============================================================
      if (p === "/crud/repp/visitors" && method === "GET") {
        return Response.json({ ok: true, data: getAllVisitorsMap() });
      }

      if (p === "/crud/repp/visitors" && method === "POST") {
        const body = await req.json();
        const sid = String(body.sessionId || crypto.randomUUID()).trim();
        const existing = db
          .query("SELECT * FROM repp_visitors WHERE session_id = ?")
          .get(sid);

        const nextRecord = {
          session_id: sid,
          ip: body.ip ?? existing?.ip ?? "127.0.0.1",
          name: body.name !== undefined ? String(body.name).trim() : (existing?.name ?? ""),
          timestamp: body.timestamp ?? existing?.timestamp ?? new Date().toISOString(),
          seen_intro:
            body.seenIntro !== undefined
              ? (body.seenIntro ? 1 : 0)
              : (existing?.seen_intro ?? 1),
          location: body.location ?? existing?.location ?? "Unknown",
          coords: body.coords ?? existing?.coords ?? "",
          maps: body.maps ?? existing?.maps ?? "",
          browser: body.browser ?? existing?.browser ?? "Unknown",
          os: body.os ?? existing?.os ?? "Unknown",
          device: body.device ?? existing?.device ?? "desktop",
        };

        db.query(
          `INSERT INTO repp_visitors (
             session_id, ip, name, timestamp, seen_intro,
             location, coords, maps, browser, os, device
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(session_id) DO UPDATE SET
             ip = excluded.ip,
             name = excluded.name,
             timestamp = excluded.timestamp,
             seen_intro = excluded.seen_intro,
             location = excluded.location,
             coords = excluded.coords,
             maps = excluded.maps,
             browser = excluded.browser,
             os = excluded.os,
             device = excluded.device`
        ).run(
          nextRecord.session_id,
          nextRecord.ip,
          nextRecord.name,
          nextRecord.timestamp,
          nextRecord.seen_intro,
          nextRecord.location,
          nextRecord.coords,
          nextRecord.maps,
          nextRecord.browser,
          nextRecord.os,
          nextRecord.device
        );

        const saved = db
          .query("SELECT * FROM repp_visitors WHERE session_id = ?")
          .get(sid);

        return Response.json({
          ok: true,
          sessionId: sid,
          data: rowToVisitorObj(saved),
        });
      }

      if (p === "/crud/repp/visitors" && method === "PUT") {
        const body = await req.json();
        const sid = String(body.sessionId || "").trim();
        const existing = db
          .query("SELECT * FROM repp_visitors WHERE session_id = ?")
          .get(sid);

        if (!existing) {
          return Response.json(
            { ok: false, error: "Session tidak ditemukan" },
            { status: 404 }
          );
        }

        const nextName =
          body.name !== undefined ? String(body.name).trim() : existing.name;
        const nextSeen =
          body.seenIntro !== undefined
            ? (body.seenIntro ? 1 : 0)
            : existing.seen_intro;
        const nextLoc =
          body.location !== undefined
            ? String(body.location).trim()
            : existing.location;

        db.query(
          `UPDATE repp_visitors
           SET name = ?, seen_intro = ?, location = ?
           WHERE session_id = ?`
        ).run(nextName, nextSeen, nextLoc, sid);

        const updated = db
          .query("SELECT * FROM repp_visitors WHERE session_id = ?")
          .get(sid);

        return Response.json({ ok: true, data: rowToVisitorObj(updated) });
      }

      if (p === "/crud/repp/visitors" && method === "DELETE") {
        const sid = String(url.searchParams.get("sessionId") || "").trim();
        if (!sid) {
          return Response.json(
            { ok: false, error: "sessionId wajib disertakan" },
            { status: 400 }
          );
        }

        const info = db
          .query("DELETE FROM repp_visitors WHERE session_id = ?")
          .run(sid);

        if (info.changes === 0) {
          return Response.json(
            { ok: false, error: "Session tidak ditemukan" },
            { status: 404 }
          );
        }

        return Response.json({ ok: true });
      }

      if (p === "/crud/repp/dialogs" && method === "GET") {
        const fileParam = url.searchParams.get("file");

        if (!fileParam) {
          const allFiles = {};
          for (const fname of ALLOWED_REPP_DIALOG_FILES) {
            allFiles[fname] = getDialogFromDb(fname);
          }
          return Response.json({
            ok: true,
            data: allFiles,
            files: ALLOWED_REPP_DIALOG_FILES,
          });
        }

        const cleanName = path.basename(String(fileParam));
        if (!ALLOWED_DIALOG_SET.has(cleanName)) {
          return Response.json(
            { ok: false, error: "Nama file dialog tidak diizinkan" },
            { status: 400 }
          );
        }

        return Response.json({
          ok: true,
          file: cleanName,
          data: getDialogFromDb(cleanName),
        });
      }

      if (p === "/crud/repp/dialogs" && (method === "PUT" || method === "POST")) {
        const body = await req.json();
        const fileParam = url.searchParams.get("file") || body.file || "dialog.json";
        const cleanName = path.basename(String(fileParam));

        if (!ALLOWED_DIALOG_SET.has(cleanName)) {
          return Response.json(
            { ok: false, error: "Nama file dialog tidak diizinkan" },
            { status: 400 }
          );
        }

        const payload =
          body.dialogs !== undefined
            ? body.dialogs
            : body.data !== undefined
              ? body.data
              : body;

        if (payload === undefined || payload === null || typeof payload !== "object") {
          return Response.json(
            { ok: false, error: "Format JSON dialog tidak valid" },
            { status: 400 }
          );
        }

        saveDialogToDb(cleanName, payload);
        return Response.json({
          ok: true,
          file: cleanName,
          data: payload,
        });
      }

      // ============================================================
      // 5. CRUD PROGRESS FIGHT.REPP.MY.ID
      // ============================================================
      if (p === "/crud/fight/progress" && method === "GET") {
        const rows = db
          .query(
            `SELECT id AS user_id, username, display_name,
                    COALESCE(wins, 0) AS wins,
                    COALESCE(losses, 0) AS losses,
                    COALESCE(matches_played, 0) AS matches_played,
                    COALESCE(total_damage, 0) AS total_damage,
                    COALESCE(favorite_character, 'classic') AS favorite_character,
                    last_login
             FROM users
             ORDER BY COALESCE(wins, 0) DESC, id ASC`
          )
          .all();
        return Response.json({ ok: true, data: rows });
      }

      if (p.startsWith("/crud/fight/progress/") && method === "GET") {
        const userId = Number(p.split("/").pop());
        const user = db
          .query(
            `SELECT id AS user_id, username, display_name,
                    COALESCE(wins, 0) AS wins,
                    COALESCE(losses, 0) AS losses,
                    COALESCE(matches_played, 0) AS matches_played,
                    COALESCE(total_damage, 0) AS total_damage,
                    COALESCE(favorite_character, 'classic') AS favorite_character,
                    last_login
             FROM users WHERE id = ?`
          )
          .get(userId);

        if (!user) {
          return Response.json(
            { ok: false, error: "User tidak ditemukan" },
            { status: 404 }
          );
        }
        return Response.json({ ok: true, data: user });
      }

      if (p === "/crud/fight/progress" && (method === "POST" || method === "PUT")) {
        const {
          user_id,
          wins,
          losses,
          matches_played,
          total_damage,
          favorite_character,
        } = await req.json();

        const uid = Number(user_id);
        const current = db.query("SELECT * FROM users WHERE id = ?").get(uid);
        if (!current) {
          return Response.json(
            { ok: false, error: "User tidak ditemukan" },
            { status: 404 }
          );
        }

        const nextWins = wins !== undefined ? Number(wins) : (current.wins ?? 0);
        const nextLosses = losses !== undefined ? Number(losses) : (current.losses ?? 0);
        const nextMatches =
          matches_played !== undefined
            ? Number(matches_played)
            : (current.matches_played ?? 0);
        const nextDamage =
          total_damage !== undefined ? Number(total_damage) : (current.total_damage ?? 0);
        const nextChar =
          favorite_character !== undefined
            ? String(favorite_character).trim()
            : (current.favorite_character || "classic");

        db.query(
          `UPDATE users SET
             wins = ?,
             losses = ?,
             matches_played = ?,
             total_damage = ?,
             favorite_character = ?
           WHERE id = ?`
        ).run(nextWins, nextLosses, nextMatches, nextDamage, nextChar, uid);

        const updated = db
          .query(
            `SELECT id AS user_id, username, display_name,
                    COALESCE(wins, 0) AS wins,
                    COALESCE(losses, 0) AS losses,
                    COALESCE(matches_played, 0) AS matches_played,
                    COALESCE(total_damage, 0) AS total_damage,
                    COALESCE(favorite_character, 'classic') AS favorite_character,
                    last_login
             FROM users WHERE id = ?`
          )
          .get(uid);

        return Response.json({ ok: true, data: updated });
      }

      if (p === "/crud/fight/progress" && method === "DELETE") {
        const uid = Number(url.searchParams.get("user_id"));
        db.query(
          `UPDATE users SET
             wins = 0,
             losses = 0,
             matches_played = 0,
             total_damage = 0,
             favorite_character = 'classic'
           WHERE id = ?`
        ).run(uid);
        return Response.json({ ok: true });
      }

      // ============================================================
      // 6. CRUD LENGKAP JAVA.REPP.MY.ID + RINCIAN PER AKUN
      // ============================================================
      if (p === "/crud/java/summary" && method === "GET") {
        const usersCount = db.query("SELECT COUNT(*) AS c FROM users").get()?.c ?? 0;
        const gamesCount = db.query("SELECT COUNT(*) AS c FROM games").get()?.c ?? 0;
        const postsCount = db.query("SELECT COUNT(*) AS c FROM forum_posts").get()?.c ?? 0;
        const commentsCount = db.query("SELECT COUNT(*) AS c FROM comments").get()?.c ?? 0;

        const users = db
          .query(
            `SELECT u.id, u.username, u.display_name, u.peek_password, u.role, u.name_color,
                    u.bio, u.created_at, u.last_login,
                    (SELECT COUNT(*) FROM games g WHERE g.owner_id = u.id) AS games_count,
                    (SELECT COUNT(*) FROM forum_posts fp WHERE fp.user_id = u.id) AS posts_count,
                    (SELECT COUNT(*) FROM comments c WHERE c.user_id = u.id) AS comments_count
             FROM users u
             ORDER BY u.id DESC`
          )
          .all();

        const posts = db
          .query(
            `SELECT p.id, p.user_id, u.username, u.display_name, u.role, u.name_color,
                    p.game_id, g.name AS game_name, p.post_type, p.title, p.body,
                    p.image_key, p.comments_open, COALESCE(p.is_hidden, 0) AS is_hidden, p.created_at
             FROM forum_posts p
             LEFT JOIN users u ON u.id = p.user_id
             LEFT JOIN games g ON g.id = p.game_id
             ORDER BY p.id DESC
             LIMIT 100`
          )
          .all();

        const games = db
          .query(
            `SELECT g.*, u.username AS uploader_username, u.display_name AS uploader_name,
                    u.role AS uploader_role, u.name_color AS uploader_name_color,
                    COALESCE(g.is_hidden, 0) AS is_hidden
             FROM games g
             LEFT JOIN users u ON g.owner_id = u.id
             ORDER BY g.updated_at DESC, g.name ASC`
          )
          .all();

        const comments = db
          .query(
            `SELECT c.*, u.username, u.display_name, u.role, u.name_color,
                    COALESCE(c.is_hidden, 0) AS is_hidden,
                    CASE
                      WHEN c.target_type = 'game' THEN COALESCE((SELECT g.name FROM games g WHERE g.id = c.target_id), c.target_id)
                      WHEN c.target_type = 'forum' THEN COALESCE((SELECT fp.title FROM forum_posts fp WHERE CAST(fp.id AS TEXT) = c.target_id), 'Post #' || c.target_id)
                      ELSE c.target_id
                    END AS target_title
             FROM comments c
             LEFT JOIN users u ON u.id = c.user_id
             ORDER BY c.id DESC
             LIMIT 150`
          )
          .all();

        return Response.json({
          ok: true,
          stats: { usersCount, gamesCount, postsCount, commentsCount },
          users,
          posts,
          games,
          comments,
        });
      }

      // Rincian lengkap untuk 1 akun saat nama pengguna diklik di dashboard
      if (p.startsWith("/crud/java/user-detail/") && method === "GET") {
        const uid = Number(p.split("/").pop());
        const user = db
          .query(
            `SELECT id, username, display_name, peek_password, role, name_color, bio,
                    wins, losses, matches_played, total_damage, favorite_character,
                    last_login, created_at
             FROM users WHERE id = ?`
          )
          .get(uid);

        if (!user) {
          return Response.json({ ok: false, error: "Akun tidak ditemukan" }, { status: 404 });
        }

        const games = db
          .query(
            `SELECT g.*, COALESCE(g.is_hidden, 0) AS is_hidden
             FROM games g
             WHERE g.owner_id = ?
             ORDER BY g.updated_at DESC, g.name ASC`
          )
          .all(uid);

        const posts = db
          .query(
            `SELECT p.*, g.name AS game_name, COALESCE(p.is_hidden, 0) AS is_hidden
             FROM forum_posts p
             LEFT JOIN games g ON g.id = p.game_id
             WHERE p.user_id = ?
             ORDER BY p.id DESC`
          )
          .all(uid);

        const comments = db
          .query(
            `SELECT c.*, COALESCE(c.is_hidden, 0) AS is_hidden,
                    CASE
                      WHEN c.target_type = 'game' THEN COALESCE((SELECT g.name FROM games g WHERE g.id = c.target_id), c.target_id)
                      WHEN c.target_type = 'forum' THEN COALESCE((SELECT fp.title FROM forum_posts fp WHERE CAST(fp.id AS TEXT) = c.target_id), 'Post #' || c.target_id)
                      ELSE c.target_id
                    END AS target_title
             FROM comments c
             WHERE c.user_id = ?
             ORDER BY c.id DESC`
          )
          .all(uid);

        return Response.json({
          ok: true,
          user,
          summary: {
            gamesCount: games.length,
            postsCount: posts.length,
            commentsCount: comments.length,
          },
          games,
          posts,
          comments,
        });
      }

      if (p === "/crud/java/users/role" && (method === "POST" || method === "PUT")) {
        const { id, role, name_color } = await req.json();
        const uid = Number(id);
        const current = db.query("SELECT * FROM users WHERE id = ?").get(uid);
        if (!current) {
          return Response.json({ ok: false, error: "User tidak ditemukan" }, { status: 404 });
        }
        const nextRole = role === "admin" ? "admin" : "user";
        const nextColor =
          name_color !== undefined ? String(name_color).trim() : (current.name_color || "");

        db.query("UPDATE users SET role = ?, name_color = ? WHERE id = ?").run(
          nextRole,
          nextColor,
          uid
        );
        const updated = db
          .query(
            "SELECT id, username, display_name, peek_password, role, name_color, bio, created_at FROM users WHERE id = ?"
          )
          .get(uid);
        return Response.json({ ok: true, data: updated });
      }

      if (p === "/crud/java/games" && method === "GET") {
        const includeHidden = url.searchParams.get("includeHidden") === "1";
        const rows = includeHidden
          ? db
              .query(
                `SELECT g.*, u.username AS uploader_username, u.display_name AS uploader_name,
                        u.role AS uploader_role, u.name_color AS uploader_name_color,
                        COALESCE(g.is_hidden, 0) AS is_hidden
                 FROM games g
                 LEFT JOIN users u ON g.owner_id = u.id
                 ORDER BY g.updated_at DESC, g.name ASC`
              )
              .all()
          : db
              .query(
                `SELECT g.*, u.username AS uploader_username, u.display_name AS uploader_name,
                        u.role AS uploader_role, u.name_color AS uploader_name_color,
                        COALESCE(g.is_hidden, 0) AS is_hidden
                 FROM games g
                 LEFT JOIN users u ON g.owner_id = u.id
                 WHERE COALESCE(g.is_hidden, 0) = 0
                 ORDER BY g.updated_at DESC, g.name ASC`
              )
              .all();
        return Response.json({ ok: true, data: rows });
      }

      if (p === "/crud/java/games" && method === "POST") {
        const g = await req.json();
        const now = new Date().toISOString();
        db.query(
          `INSERT INTO games (
             id, owner_id, name, r2_key, size, year, screen, mod_info, vendor,
             version, changelog, downloads, description, cover, screenshot_folder,
             folder_slug, icon, comments_open, is_hidden, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 1, 0, ?)`
        ).run(
          g.id,
          g.owner_id ?? null,
          g.name,
          g.r2_key || "",
          Number(g.size || 0),
          Number(g.year || 2026),
          g.screen || "240×320",
          g.mod_info || "",
          g.vendor || "",
          g.version || "1.0",
          g.changelog || "",
          g.description || "",
          g.cover || "/image/default.png",
          g.screenshot_folder || "",
          g.folder_slug || "",
          g.icon || "default.png",
          now
        );
        const created = db
          .query(
            `SELECT g.*, u.username AS uploader_username, u.display_name AS uploader_name,
                    u.role AS uploader_role, u.name_color AS uploader_name_color
             FROM games g LEFT JOIN users u ON g.owner_id = u.id WHERE g.id = ?`
          )
          .get(g.id);
        return Response.json({ ok: true, data: created }, { status: 201 });
      }

      if (p === "/crud/java/games" && method === "PUT") {
        const body = await req.json();
        const current = db.query("SELECT * FROM games WHERE id = ?").get(String(body.id));
        if (!current) {
          return Response.json({ ok: false, error: "Game tidak ditemukan" }, { status: 404 });
        }
        const now = new Date().toISOString();
        db.query(
          `UPDATE games SET
             name = ?, r2_key = ?, size = ?, year = ?, screen = ?, mod_info = ?,
             vendor = ?, version = ?, changelog = ?, downloads = ?, description = ?,
             cover = ?, screenshot_folder = ?, folder_slug = ?, icon = ?,
             comments_open = ?, is_hidden = ?, updated_at = ?
           WHERE id = ?`
        ).run(
          body.name ?? current.name,
          body.r2_key ?? current.r2_key,
          body.size !== undefined ? Number(body.size) : current.size,
          body.year !== undefined ? Number(body.year) : current.year,
          body.screen ?? current.screen,
          body.mod_info ?? current.mod_info,
          body.vendor ?? current.vendor,
          body.version ?? current.version,
          body.changelog ?? current.changelog,
          body.downloads !== undefined ? Number(body.downloads) : current.downloads,
          body.description ?? current.description,
          body.cover ?? current.cover,
          body.screenshot_folder ?? current.screenshot_folder,
          body.folder_slug ?? current.folder_slug,
          body.icon ?? current.icon,
          body.comments_open !== undefined ? (body.comments_open ? 1 : 0) : current.comments_open,
          body.is_hidden !== undefined ? (body.is_hidden ? 1 : 0) : (current.is_hidden ?? 0),
          now,
          current.id
        );
        const updated = db
          .query(
            `SELECT g.*, u.username AS uploader_username, u.display_name AS uploader_name,
                    u.role AS uploader_role, u.name_color AS uploader_name_color
             FROM games g LEFT JOIN users u ON g.owner_id = u.id WHERE g.id = ?`
          )
          .get(current.id);
        return Response.json({ ok: true, data: updated });
      }

      if (p === "/crud/java/games" && method === "DELETE") {
        const id = String(url.searchParams.get("id") || "");
        runTx(() => {
          db.query("DELETE FROM comments WHERE target_type = 'game' AND target_id = ?").run(id);
          db.query("DELETE FROM games WHERE id = ?").run(id);
        });
        return Response.json({ ok: true });
      }

      if (p === "/crud/java/posts" && method === "GET") {
        const includeHidden = url.searchParams.get("includeHidden") === "1";
        const limit = Number(url.searchParams.get("limit") || 50);
        const sql = includeHidden
          ? `SELECT p.*, u.username, u.display_name, u.role, u.name_color,
                    g.name AS game_name, g.screen, g.size, COALESCE(p.is_hidden, 0) AS is_hidden
             FROM forum_posts p
             JOIN users u ON p.user_id = u.id
             LEFT JOIN games g ON p.game_id = g.id
             ORDER BY p.id DESC LIMIT ?`
          : `SELECT p.*, u.username, u.display_name, u.role, u.name_color,
                    g.name AS game_name, g.screen, g.size, COALESCE(p.is_hidden, 0) AS is_hidden
             FROM forum_posts p
             JOIN users u ON p.user_id = u.id
             LEFT JOIN games g ON p.game_id = g.id
             WHERE COALESCE(p.is_hidden, 0) = 0
             ORDER BY p.id DESC LIMIT ?`;
        return Response.json({ ok: true, data: db.query(sql).all(limit) });
      }

      if (p === "/crud/java/posts" && method === "POST") {
        const body = await req.json();
        const now = new Date().toISOString();
        const info = db
          .query(
            `INSERT INTO forum_posts (
               user_id, game_id, post_type, title, body, image_key, comments_open, is_hidden, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?)`
          )
          .run(
            Number(body.user_id),
            body.game_id || null,
            body.post_type || "release",
            String(body.title || "").trim(),
            String(body.body || "").trim(),
            body.image_key || null,
            now
          );
        const created = db
          .query(
            `SELECT p.*, u.username, u.display_name, u.role, u.name_color, g.name AS game_name
             FROM forum_posts p LEFT JOIN users u ON u.id = p.user_id LEFT JOIN games g ON g.id = p.game_id
             WHERE p.id = ?`
          )
          .get(Number(info.lastInsertRowid));
        return Response.json({ ok: true, data: created }, { status: 201 });
      }

      if (p === "/crud/java/posts" && method === "PUT") {
        const body = await req.json();
        const postId = Number(body.id);
        const current = db.query("SELECT * FROM forum_posts WHERE id = ?").get(postId);
        if (!current) {
          return Response.json({ ok: false, error: "Post tidak ditemukan" }, { status: 404 });
        }
        db.query(
          "UPDATE forum_posts SET comments_open = ?, is_hidden = ? WHERE id = ?"
        ).run(
          body.comments_open !== undefined ? (body.comments_open ? 1 : 0) : current.comments_open,
          body.is_hidden !== undefined ? (body.is_hidden ? 1 : 0) : (current.is_hidden ?? 0),
          postId
        );
        return Response.json({ ok: true });
      }

      if (p === "/crud/java/posts" && method === "DELETE") {
        const id = Number(url.searchParams.get("id"));
        runTx(() => {
          db.query("DELETE FROM comments WHERE target_type = 'forum' AND target_id = ?").run(
            String(id)
          );
          db.query("DELETE FROM forum_posts WHERE id = ?").run(id);
        });
        return Response.json({ ok: true });
      }

      if (p === "/crud/java/comments" && method === "GET") {
        const targetType = String(url.searchParams.get("targetType") || "game");
        const targetId = String(url.searchParams.get("targetId") || "");
        const includeHidden = url.searchParams.get("includeHidden") === "1";
        const limit = Number(url.searchParams.get("limit") || 100);
        const sql = includeHidden
          ? `SELECT c.*, u.username, u.display_name, u.role, u.name_color, COALESCE(c.is_hidden, 0) AS is_hidden
             FROM comments c JOIN users u ON u.id = c.user_id
             WHERE c.target_type = ? AND c.target_id = ?
             ORDER BY c.id ASC LIMIT ?`
          : `SELECT c.*, u.username, u.display_name, u.role, u.name_color, COALESCE(c.is_hidden, 0) AS is_hidden
             FROM comments c JOIN users u ON u.id = c.user_id
             WHERE c.target_type = ? AND c.target_id = ? AND COALESCE(c.is_hidden, 0) = 0
             ORDER BY c.id ASC LIMIT ?`;
        return Response.json({
          ok: true,
          data: db.query(sql).all(targetType, targetId, limit),
        });
      }

      if (p === "/crud/java/comments" && method === "POST") {
        const body = await req.json();
        const now = new Date().toISOString();
        const info = db
          .query(
            `INSERT INTO comments (user_id, target_type, target_id, body, image_key, is_hidden, created_at)
             VALUES (?, ?, ?, ?, ?, 0, ?)`
          )
          .run(
            Number(body.user_id),
            String(body.target_type),
            String(body.target_id),
            String(body.body || ""),
            body.image_key || null,
            now
          );
        const created = db.query("SELECT * FROM comments WHERE id = ?").get(Number(info.lastInsertRowid));
        return Response.json({ ok: true, data: created }, { status: 201 });
      }

      if (p === "/crud/java/comments" && method === "PUT") {
        const body = await req.json();
        const cid = Number(body.id);
        const current = db.query("SELECT * FROM comments WHERE id = ?").get(cid);
        if (!current) {
          return Response.json({ ok: false, error: "Komentar tidak ditemukan" }, { status: 404 });
        }
        db.query("UPDATE comments SET is_hidden = ? WHERE id = ?").run(
          body.is_hidden !== undefined ? (body.is_hidden ? 1 : 0) : (current.is_hidden ?? 0),
          cid
        );
        return Response.json({ ok: true });
      }

      if (p === "/crud/java/comments" && method === "DELETE") {
        const id = Number(url.searchParams.get("id"));
        db.query("DELETE FROM comments WHERE id = ?").run(id);
        return Response.json({ ok: true });
      }

      return Response.json(
        { ok: false, error: "Endpoint CRUD tidak ditemukan" },
        { status: 404 }
      );
    } catch (err) {
      console.error(`[COURIER ERROR] ${method} ${p}:`, err);
      return Response.json({ ok: false, error: err.message }, { status: 500 });
    }
  },
});

console.log(`🚚 Kurir CRUD aktif di http://${HOST}:${PORT} (DB: ${DB_PATH})`);