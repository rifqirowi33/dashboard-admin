let adminToken = sessionStorage.getItem("repp_superadmin_token") || "";
let currentTab = "repp";
let activeDialogFile = "dialog.json";
let currentDialogData = null;
let dialogEditMode = "visual"; // "visual" | "raw"
let visitorsPollTimer = null;
let javaRealtimeTimer = null;
let lastVisitorsSignature = "";
let lastJavaUsersSignature = "";
let selectedJavaUserId = null;
let selectedJavaUserDetail = null;
let selectedJavaDetailSection = "summary"; // "summary" | "games" | "posts" | "comments"
const revealedPasswordUsers = new Set();

const DEFAULT_ROLE_RULES = {
  admin: {
    canDeletePost: true,
    canDeleteGame: true,
    canHideGame: true,
    canHidePost: true,
    canHideComment: true,
    canDeleteComment: true,
    canModerateModeratorComment: true,
  },
  moderator: {
    canDeletePost: false,
    canDeleteGame: false,
    canHideGame: false,
    canHidePost: false,
    canHideComment: true,
    canDeleteComment: true,
    protectAdminComment: true,
  },
};

function getRoleRules() {
  try {
    const raw = localStorage.getItem("repp_java_role_rules");
    if (!raw) return JSON.parse(JSON.stringify(DEFAULT_ROLE_RULES));
    const parsed = JSON.parse(raw);
    return {
      admin: { ...DEFAULT_ROLE_RULES.admin, ...(parsed.admin || {}) },
      moderator: { ...DEFAULT_ROLE_RULES.moderator, ...(parsed.moderator || {}) },
    };
  } catch {
    return JSON.parse(JSON.stringify(DEFAULT_ROLE_RULES));
  }
}

const loginScreen = document.getElementById("login-screen");
const dashScreen = document.getElementById("dash-screen");
const passInput = document.getElementById("admin-pass-input");
const loginError = document.getElementById("login-error");
const tabContent = document.getElementById("tab-content");
const toastEl = document.getElementById("toast");

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toastEl.classList.add("hidden"), 3000);
}

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

function stopVisitorsPolling() {
  if (visitorsPollTimer) {
    clearInterval(visitorsPollTimer);
    visitorsPollTimer = null;
  }
}

function stopJavaPolling() {
  if (javaRealtimeTimer) {
    clearInterval(javaRealtimeTimer);
    javaRealtimeTimer = null;
  }
}

// ============================================================
// HELPER COLLAPSE REUSABLE (UNTUK SEMUA CARD & SECTION)
// ============================================================
function isSectionCollapsed(key, defaultCollapsed = false) {
  const saved = sessionStorage.getItem("repp_collapse_" + key);
  if (saved === null) return defaultCollapsed;
  return saved === "1";
}

function setSectionCollapsed(key, collapsed) {
  sessionStorage.setItem("repp_collapse_" + key, collapsed ? "1" : "0");
}

function collapsibleCard(id, titleHtml, bodyHtml, { collapsed = false, rightHtml = "" } = {}) {
  const isClosed = isSectionCollapsed(id, collapsed);
  return `
    <div class="card" id="card-${esc(id)}">
      <div class="collapse-header" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <button type="button" class="collapse-toggle" data-collapse-id="${esc(id)}" style="background:none;border:none;color:inherit;font:inherit;font-weight:600;padding:0;cursor:pointer;display:flex;align-items:center;gap:8px;text-align:left;">
          <span class="collapse-arrow" style="display:inline-block;width:14px;">${isClosed ? "▶" : "▼"}</span>
          <span>${titleHtml}</span>
        </button>
        ${rightHtml ? `<div class="actions" onclick="event.stopPropagation()">${rightHtml}</div>` : ""}
      </div>
      <div class="collapse-body ${isClosed ? "hidden" : ""}" id="collapse-body-${esc(id)}" style="margin-top:12px;">
        ${bodyHtml}
      </div>
    </div>
  `;
}

function collapsibleSubSection(id, titleHtml, bodyHtml, { collapsed = false, actionHtml = "" } = {}) {
  const isClosed = isSectionCollapsed("sub_" + id, collapsed);
  return `
    <div style="border:1px solid #2b3240;border-radius:8px;padding:10px;margin-bottom:12px;background:#12161f;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:${isClosed ? "0" : "8px"};">
        <button type="button" class="collapse-toggle" data-collapse-id="sub_${esc(id)}" style="background:none;border:none;color:inherit;font:inherit;padding:0;cursor:pointer;display:flex;align-items:center;gap:8px;text-align:left;">
          <span class="collapse-arrow" style="display:inline-block;width:14px;">${isClosed ? "▶" : "▼"}</span>
          <span>${titleHtml}</span>
        </button>
        ${actionHtml ? `<div class="actions">${actionHtml}</div>` : ""}
      </div>
      <div class="collapse-body ${isClosed ? "hidden" : ""}" id="collapse-body-sub_${esc(id)}">
        ${bodyHtml}
      </div>
    </div>
  `;
}

document.addEventListener("click", (e) => {
  const btn = e.target.closest(".collapse-toggle");
  if (!btn) return;
  const key = btn.dataset.collapseId;
  const body = document.getElementById("collapse-body-" + key);
  const arrow = btn.querySelector(".collapse-arrow");
  if (!body) return;

  const nextClosed = !body.classList.contains("hidden");
  body.classList.toggle("hidden", nextClosed);
  if (arrow) arrow.textContent = nextClosed ? "▶" : "▼";
  setSectionCollapsed(key, nextClosed);
});

async function adminApi(url, method = "GET", body = null) {
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${adminToken}`,
      ...(body !== null ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  });

  if (res.status === 401) {
    logout();
    return null;
  }
  return res.json();
}

async function login() {
  loginError.textContent = "";
  const pwd = passInput.value.trim();
  if (!pwd) {
    loginError.textContent = "Password tidak boleh kosong.";
    return;
  }

  const res = await fetch("/api/admin/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: pwd }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    loginError.textContent = data.error || "Password salah.";
    return;
  }

  adminToken = pwd;
  sessionStorage.setItem("repp_superadmin_token", adminToken);
  enterDashboard();
}

function logout() {
  stopVisitorsPolling();
  stopJavaPolling();
  adminToken = "";
  sessionStorage.removeItem("repp_superadmin_token");
  dashScreen.classList.add("hidden");
  loginScreen.classList.remove("hidden");
}

function enterDashboard() {
  loginScreen.classList.add("hidden");
  dashScreen.classList.remove("hidden");
  loadTab(currentTab);
}

async function loadTab(tabName) {
  stopVisitorsPolling();
  stopJavaPolling();
  currentTab = tabName;
  document.querySelectorAll(".tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabName);
  });

  if (tabName === "repp") return renderReppTab();
  if (tabName === "reset") return renderResetTab();
  if (tabName === "fight") return renderFightTab();
  if (tabName === "java") return renderJavaTab();
}

// ============================================================
// HELPER RENDER EDITOR DIALOG VISUAL (BERBASIS TEKS LANGSUNG)
// ============================================================
function buildDialogVisualHtml(data) {
  if (data === null || data === undefined) {
    return `<p class="muted">Memuat isi dialog...</p>`;
  }

  if (Array.isArray(data) && data.every((item) => typeof item === "string")) {
    const rowsHtml = data.map((line, idx) => `
      <div class="actions" style="margin-bottom:6px;">
        <span class="muted" style="min-width:28px;">#${idx + 1}</span>
        <input type="text" class="compact dlg-line-input" data-section="__root__" data-index="${idx}" value="${esc(line)}" style="flex:1;" />
        <button type="button" class="btn danger sm" onclick="removeDialogLine('__root__', ${idx})">Hapus</button>
      </div>
    `).join("");

    return collapsibleSubSection(
      `${activeDialogFile}_root`,
      `Daftar Baris Teks (${data.length} baris)`,
      rowsHtml,
      {
        actionHtml: `<button type="button" class="btn ok sm" onclick="addDialogLine('__root__')">+ Tambah Baris</button>`,
      }
    );
  }

  if (typeof data === "object" && !Array.isArray(data)) {
    const keys = Object.keys(data);
    if (keys.length === 0) {
      return `<p class="muted">File JSON masih kosong <code>{}</code>. Pastikan <code>SEED_DATA_DIR</code> sudah diisi atau beralih ke mode <strong>Raw JSON</strong> untuk mengisi struktur awal.</p>`;
    }

    return keys.map((sectionKey) => {
      const val = data[sectionKey];
      const secId = `${activeDialogFile}_${sectionKey}`;

      if (Array.isArray(val) && val.every((x) => typeof x === "string")) {
        const rowsHtml = val.map((line, idx) => `
          <div class="actions" style="margin-bottom:6px;">
            <span class="muted" style="min-width:28px;">#${idx + 1}</span>
            <input type="text" class="compact dlg-line-input" data-section="${esc(sectionKey)}" data-index="${idx}" value="${esc(line)}" style="flex:1;" />
            <button type="button" class="btn danger sm" onclick="removeDialogLine('${esc(sectionKey)}', ${idx})">Hapus</button>
          </div>
        `).join("");

        return collapsibleSubSection(
          secId,
          `Bagian: <code>${esc(sectionKey)}</code> <span class="muted">(${val.length} baris)</span>`,
          rowsHtml,
          {
            actionHtml: `<button type="button" class="btn ok sm" onclick="addDialogLine('${esc(sectionKey)}')">+ Tambah Baris</button>`,
          }
        );
      }

      if (val && typeof val === "object" && !Array.isArray(val)) {
        const objHtml = Object.entries(val).map(([subKey, subVal]) => `
          <div class="actions" style="margin-bottom:6px;">
            <code style="min-width:90px;">${esc(subKey)}</code>
            <input type="text" class="compact dlg-obj-input" data-section="${esc(sectionKey)}" data-subkey="${esc(subKey)}" value="${esc(subVal)}" style="flex:1;" />
          </div>
        `).join("");

        return collapsibleSubSection(
          secId,
          `Bagian: <code>${esc(sectionKey)}</code>`,
          objHtml
        );
      }

      const subJsonHtml = `
        <textarea class="dlg-json-sub" data-section="${esc(sectionKey)}" rows="3">${esc(JSON.stringify(val, null, 2))}</textarea>
      `;
      return collapsibleSubSection(
        secId,
        `Bagian: <code>${esc(sectionKey)}</code>`,
        subJsonHtml
      );
    }).join("");
  }

  return `
    <p class="muted">Struktur file ini bertingkat. Edit langsung pada editor JSON di bawah:</p>
    <textarea id="dialogs-json-fallback" rows="14">${esc(JSON.stringify(data, null, 2))}</textarea>
  `;
}

function collectDialogFromEditor() {
  if (dialogEditMode === "raw") {
    const rawEl = document.getElementById("dialogs-json-raw");
    return JSON.parse(rawEl.value);
  }

  const fallbackEl = document.getElementById("dialogs-json-fallback");
  if (fallbackEl) {
    return JSON.parse(fallbackEl.value);
  }

  const cloned = JSON.parse(JSON.stringify(currentDialogData));

  document.querySelectorAll(".dlg-line-input").forEach((inp) => {
    const sec = inp.dataset.section;
    const idx = Number(inp.dataset.index);
    if (sec === "__root__" && Array.isArray(cloned)) {
      cloned[idx] = inp.value;
    } else if (cloned && Array.isArray(cloned[sec])) {
      cloned[sec][idx] = inp.value;
    }
  });

  document.querySelectorAll(".dlg-obj-input").forEach((inp) => {
    const sec = inp.dataset.section;
    const sub = inp.dataset.subkey;
    if (cloned && cloned[sec] && typeof cloned[sec] === "object") {
      cloned[sec][sub] = inp.value;
    }
  });

  document.querySelectorAll(".dlg-json-sub").forEach((ta) => {
    const sec = ta.dataset.section;
    if (cloned) {
      cloned[sec] = JSON.parse(ta.value);
    }
  });

  return cloned;
}

window.addDialogLine = (sectionKey) => {
  currentDialogData = collectDialogFromEditor();
  if (sectionKey === "__root__" && Array.isArray(currentDialogData)) {
    currentDialogData.push("");
  } else if (currentDialogData && Array.isArray(currentDialogData[sectionKey])) {
    currentDialogData[sectionKey].push("");
  }
  renderDialogEditorArea();
};

window.removeDialogLine = (sectionKey, idx) => {
  currentDialogData = collectDialogFromEditor();
  if (sectionKey === "__root__" && Array.isArray(currentDialogData)) {
    currentDialogData.splice(idx, 1);
  } else if (currentDialogData && Array.isArray(currentDialogData[sectionKey])) {
    currentDialogData[sectionKey].splice(idx, 1);
  }
  renderDialogEditorArea();
};

function renderDialogEditorArea() {
  const container = document.getElementById("dialog-editor-body");
  if (!container) return;

  if (dialogEditMode === "raw") {
    container.innerHTML = `<textarea id="dialogs-json-raw" rows="14">${esc(JSON.stringify(currentDialogData, null, 2))}</textarea>`;
  } else {
    container.innerHTML = buildDialogVisualHtml(currentDialogData);
  }
}

function renderVisitorsTableRows(visitorsObj) {
  const entries = Object.entries(visitorsObj || {});
  const countEl = document.getElementById("visitors-count-label");
  const tbodyEl = document.getElementById("visitors-tbody");
  if (!tbodyEl) return;

  if (countEl) {
    countEl.textContent = `(${entries.length} sesi • Auto-sync aktif)`;
  }

  if (entries.length === 0) {
    tbodyEl.innerHTML = `<tr><td colspan="7" class="muted">Belum ada pengunjung tercatat.</td></tr>`;
    return;
  }

  tbodyEl.innerHTML = entries.map(([sid, v]) => {
    const mapsLink = v.maps
      ? `<div><a href="${esc(v.maps)}" target="_blank" rel="noopener">Google Maps</a></div>`
      : "";
    const coordsText = v.coords ? `<div><small class="muted">Coords: ${esc(v.coords)}</small></div>` : "";

    return `
      <tr>
        <td style="white-space:nowrap;"><code>${esc(sid)}</code></td>
        <td><input type="text" class="compact visitor-edit-field" id="v-name-${esc(sid)}" value="${esc(v.name || "")}" placeholder="(Tamu)" /></td>
        <td style="white-space:nowrap;">${esc(v.timestamp || "-")}</td>
        <td>
          <div><strong>${esc(v.location || "Unknown")}</strong></div>
          <small class="muted">IP: ${esc(v.ip || "-")}</small>
          ${coordsText}
          ${mapsLink}
        </td>
        <td>
          <div><strong>${esc(v.browser || "Unknown")}</strong></div>
          <small class="muted">OS: ${esc(v.os || "Unknown")} • ${esc(v.device || "desktop")}</small>
        </td>
        <td><input type="checkbox" id="v-seen-${esc(sid)}" ${v.seenIntro ? "checked" : ""} /></td>
        <td>
          <div class="actions">
            <button class="btn primary sm" onclick="updateVisitor('${esc(sid)}')">Simpan</button>
            <button class="btn danger sm" onclick="deleteVisitor('${esc(sid)}')">Hapus</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

async function refreshVisitorsRealtime(force = false) {
  if (currentTab !== "repp") return;

  const activeEl = document.activeElement;
  if (!force && activeEl && activeEl.classList.contains("visitor-edit-field")) {
    return;
  }

  const visRes = await adminApi("/api/admin/repp/visitors");
  if (!visRes?.ok) return;

  const sig = JSON.stringify(visRes.data || {});
  if (!force && sig === lastVisitorsSignature) return;

  lastVisitorsSignature = sig;
  renderVisitorsTableRows(visRes.data || {});
}

// ============================================================
// TAB 1: REPP.MY.ID (DIALOG TEKS LANGSUNG & PENCATATAN PENGUNJUNG)
// ============================================================
async function renderReppTab() {
  const dialogFiles = [
    "dialog.json",
    "dialog_tentang.json",
    "dialog_proyek.json",
    "afk.json",
    "afkspecial.json",
    "quotes.json",
    "projects.json",
  ];

  const [visRes, singleDlgRes] = await Promise.all([
    adminApi("/api/admin/repp/visitors"),
    adminApi(`/api/admin/repp/dialogs?file=${encodeURIComponent(activeDialogFile)}`),
  ]);
  if (!visRes || !singleDlgRes) return;

  currentDialogData = singleDlgRes.data ?? {};
  lastVisitorsSignature = JSON.stringify(visRes.data || {});

  const dialogControlsHtml = `
    <label class="muted">File:</label>
    <select id="dialog-file-select" class="compact">
      ${dialogFiles.map((fn) => `<option value="${esc(fn)}" ${fn === activeDialogFile ? "selected" : ""}>${esc(fn)}</option>`).join("")}
    </select>
    <button type="button" id="toggle-dialog-mode-btn" class="btn sm">
      ${dialogEditMode === "visual" ? "Mode Raw JSON" : "Mode Editor Teks"}
    </button>
  `;

  const dialogBodyHtml = `
    <div id="dialog-editor-body"></div>
    <div class="actions" style="margin-top:10px;">
      <button id="save-dialogs-btn" class="btn primary">Simpan Perubahan (${esc(activeDialogFile)})</button>
    </div>
  `;

  const visitorsBodyHtml = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Session ID</th>
            <th>Nama Pengunjung</th>
            <th>Timestamp</th>
            <th>Lokasi, IP &amp; Maps</th>
            <th>Browser, OS &amp; Device</th>
            <th>seenIntro</th>
            <th>Aksi</th>
          </tr>
        </thead>
        <tbody id="visitors-tbody"></tbody>
      </table>
    </div>
  `;

  tabContent.innerHTML =
    collapsibleCard("repp_dialogs", "Kelola Dialog repp.my.id", dialogBodyHtml, {
      rightHtml: dialogControlsHtml,
    }) +
    collapsibleCard(
      "repp_visitors",
      `Catatan Pengunjung <span id="visitors-count-label" class="muted"></span>`,
      visitorsBodyHtml
    );

  renderDialogEditorArea();
  renderVisitorsTableRows(visRes.data || {});

  const fileSelect = document.getElementById("dialog-file-select");
  const modeBtn = document.getElementById("toggle-dialog-mode-btn");
  const saveBtn = document.getElementById("save-dialogs-btn");

  fileSelect.onchange = async () => {
    activeDialogFile = fileSelect.value;
    saveBtn.textContent = `Simpan Perubahan (${activeDialogFile})`;
    const res = await adminApi(`/api/admin/repp/dialogs?file=${encodeURIComponent(activeDialogFile)}`);
    if (res?.ok) {
      currentDialogData = res.data ?? {};
      renderDialogEditorArea();
    }
  };

  modeBtn.onclick = () => {
    try {
      currentDialogData = collectDialogFromEditor();
    } catch (e) {
      return alert("JSON saat ini tidak valid: " + e.message);
    }
    dialogEditMode = dialogEditMode === "visual" ? "raw" : "visual";
    modeBtn.textContent = dialogEditMode === "visual" ? "Mode Raw JSON" : "Mode Editor Teks";
    renderDialogEditorArea();
  };

  saveBtn.onclick = async () => {
    try {
      const updatedPayload = collectDialogFromEditor();
      const r = await adminApi(
        `/api/admin/repp/dialogs?file=${encodeURIComponent(activeDialogFile)}`,
        "PUT",
        { file: activeDialogFile, data: updatedPayload }
      );
      if (r?.ok) {
        currentDialogData = updatedPayload;
        showToast(`Perubahan ${activeDialogFile} tersimpan & langsung aktif.`);
      } else {
        alert(r?.error || "Gagal menyimpan dialog.");
      }
    } catch (e) {
      alert("Format data tidak valid: " + e.message);
    }
  };

  visitorsPollTimer = setInterval(() => {
    refreshVisitorsRealtime(false);
  }, 3000);
}

window.updateVisitor = async (sessionId) => {
  const name = document.getElementById(`v-name-${sessionId}`).value;
  const seenIntro = document.getElementById(`v-seen-${sessionId}`).checked;
  const r = await adminApi("/api/admin/repp/visitors", "PUT", { sessionId, name, seenIntro });
  if (r?.ok) {
    showToast("Data pengunjung diperbarui.");
    await refreshVisitorsRealtime(true);
  }
};

window.deleteVisitor = async (sessionId) => {
  if (!confirm("Hapus data pengunjung ini?")) return;
  const r = await adminApi(`/api/admin/repp/visitors?sessionId=${encodeURIComponent(sessionId)}`, "DELETE");
  if (r?.ok) {
    showToast("Pengunjung dihapus.");
    await refreshVisitorsRealtime(true);
  }
};

// ============================================================
// TAB 2: REQUEST LUPA PASSWORD & AKUN TERPADU
// ============================================================
async function renderResetTab() {
  const res = await adminApi("/api/admin/reset-requests");
  if (!res) return;
  const requests = res.data || [];

  const bodyHtml = `
    <p class="muted">
      Password user <strong>tidak berubah</strong> sampai kamu menekan tombol <strong>Reset ke 1234567890</strong>.
    </p>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>ID</th>
            <th>Username</th>
            <th>Catatan</th>
            <th>Status</th>
            <th>Waktu Request</th>
            <th>Aksi</th>
          </tr>
        </thead>
        <tbody>
          ${requests.map((r) => `
            <tr>
              <td>#${r.id}</td>
              <td><strong>${esc(r.username)}</strong></td>
              <td>${esc(r.note || "-")}</td>
              <td class="status-${esc(r.status)}">${esc(r.status)}</td>
              <td>${esc((r.requested_at || "").slice(0, 16).replace("T", " "))}</td>
              <td>
                <div class="actions">
                  ${r.status === "pending" ? `
                    <button class="btn warn sm" onclick="approveReset(${r.id}, '${esc(r.username)}')">Reset ke 1234567890</button>
                    <button class="btn sm" onclick="rejectReset(${r.id})">Tolak</button>
                  ` : `<span class="muted">Selesai</span>`}
                  <button class="btn danger sm" onclick="deleteResetReq(${r.id})">Hapus</button>
                </div>
              </td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;

  tabContent.innerHTML = collapsibleCard(
    "reset_requests",
    "Permintaan Lupa Password Pengguna",
    bodyHtml
  );
}

window.approveReset = async (requestId, username) => {
  if (!confirm(`Reset password akun "${username}" menjadi 1234567890?`)) return;
  const r = await adminApi("/api/admin/reset-requests/approve", "POST", { requestId });
  if (r?.ok) {
    showToast(`Password "${username}" telah di-reset menjadi 1234567890.`);
    renderResetTab();
  }
};

window.rejectReset = async (requestId) => {
  const r = await adminApi("/api/admin/reset-requests/reject", "POST", { requestId });
  if (r?.ok) {
    showToast("Permintaan ditolak (password lama tetap berlaku).");
    renderResetTab();
  }
};

window.deleteResetReq = async (requestId) => {
  const r = await adminApi(`/api/admin/reset-requests?id=${requestId}`, "DELETE");
  if (r?.ok) {
    showToast("Riwayat request dihapus.");
    renderResetTab();
  }
};

// ============================================================
// TAB 3: PROGRESS GAME FIGHTING (fight.repp.my.id)
// ============================================================
async function renderFightTab() {
  const res = await adminApi("/api/admin/fight/progress");
  if (!res) return;
  const rows = res.data || [];

  const bodyHtml = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Username</th>
            <th>Wins</th>
            <th>Losses</th>
            <th>Matches</th>
            <th>Total Damage</th>
            <th>Fav Char</th>
            <th>Aksi</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((f) => `
            <tr>
              <td><strong>${esc(f.username)}</strong> <span class="muted">(${esc(f.display_name || f.username)})</span></td>
              <td><input type="number" class="compact" id="fp-w-${f.user_id}" value="${f.wins ?? 0}" style="width:65px" /></td>
              <td><input type="number" class="compact" id="fp-l-${f.user_id}" value="${f.losses ?? 0}" style="width:65px" /></td>
              <td><input type="number" class="compact" id="fp-m-${f.user_id}" value="${f.matches_played ?? 0}" style="width:70px" /></td>
              <td><input type="number" class="compact" id="fp-d-${f.user_id}" value="${f.total_damage ?? 0}" style="width:90px" /></td>
              <td><input type="text" class="compact" id="fp-ch-${f.user_id}" value="${esc(f.favorite_character || "classic")}" style="width:95px" /></td>
              <td>
                <button class="btn primary sm" onclick="saveFightProgress(${f.user_id})">Simpan</button>
              </td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;

  tabContent.innerHTML = collapsibleCard(
    "fight_progress",
    "Progress Pemain fight.repp.my.id (Akun Terpadu)",
    bodyHtml
  );
}

window.saveFightProgress = async (userId) => {
  const body = {
    user_id: userId,
    wins: Number(document.getElementById(`fp-w-${userId}`).value),
    losses: Number(document.getElementById(`fp-l-${userId}`).value),
    matches_played: Number(document.getElementById(`fp-m-${userId}`).value),
    total_damage: Number(document.getElementById(`fp-d-${userId}`).value),
    favorite_character: document.getElementById(`fp-ch-${userId}`).value.trim() || "classic",
  };
  const r = await adminApi("/api/admin/fight/progress", "POST", body);
  if (r?.ok) {
    showToast("Progress fight berhasil disimpan.");
    renderFightTab();
  }
};

// ============================================================
// TAB 4: JAVA.REPP.MY.ID (AKUN REALTIME, ROLE & ATURAN, RINCIAN, FORUM & JAR)
// ============================================================
function renderJavaRoleRulesPanel() {
  const rules = getRoleRules();
  return `
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;">
      <div style="border:1px solid #2b3240;border-radius:8px;padding:12px;background:#12161f;">
        <div style="font-weight:700;margin-bottom:8px;">Role ADMIN</div>
        <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:13px;">
          <input type="checkbox" id="rule-admin-del-post" ${rules.admin.canDeletePost ? "checked" : ""} />
          <span>Bisa menghapus postingan orang lain di forum</span>
        </label>
        <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:13px;">
          <input type="checkbox" id="rule-admin-del-game" ${rules.admin.canDeleteGame ? "checked" : ""} />
          <span>Bisa menghapus game .JAR yang diupload</span>
        </label>
        <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:13px;">
          <input type="checkbox" id="rule-admin-hide-cmt" ${rules.admin.canHideComment ? "checked" : ""} />
          <span>Bisa menyembunyikan komentar (termasuk komentar moderator) menjadi <code>******</code> (disembunyikan oleh admin)</span>
        </label>
        <label style="display:flex;align-items:center;gap:8px;font-size:13px;">
          <input type="checkbox" id="rule-admin-del-cmt" ${rules.admin.canDeleteComment ? "checked" : ""} />
          <span>Bisa menghapus komentar (termasuk komentar moderator)</span>
        </label>
      </div>

      <div style="border:1px solid #2b3240;border-radius:8px;padding:12px;background:#12161f;">
        <div style="font-weight:700;margin-bottom:8px;">Role MODERATOR</div>
        <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:13px;">
          <input type="checkbox" id="rule-mod-hide-cmt" ${rules.moderator.canHideComment ? "checked" : ""} />
          <span>Hanya bisa menyembunyikan komentar di postingan/game lain</span>
        </label>
        <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:13px;">
          <input type="checkbox" id="rule-mod-del-cmt" ${rules.moderator.canDeleteComment ? "checked" : ""} />
          <span>Hanya bisa menghapus komentar di postingan/game lain</span>
        </label>
        <label style="display:flex;align-items:center;gap:8px;font-size:13px;">
          <input type="checkbox" id="rule-mod-protect-admin" ${rules.moderator.protectAdminComment !== false ? "checked" : ""} />
          <span>Lindungi komentar role ADMIN (moderator tidak bisa menyembunyikan atau menghapus komentar admin)</span>
        </label>
        <div class="muted" style="margin-top:8px;font-size:12px;">
          Moderator tidak dapat menghapus postingan orang lain atau menghapus game.
        </div>
      </div>
    </div>
    <div class="actions" style="margin-top:12px;">
      <button type="button" class="btn primary sm" onclick="saveJavaRoleRules()">Simpan &amp; Terapkan Aturan Role</button>
    </div>
  `;
}

window.saveJavaRoleRules = async () => {
  const nextRules = {
    admin: {
      canDeletePost: Boolean(document.getElementById("rule-admin-del-post")?.checked),
      canDeleteGame: Boolean(document.getElementById("rule-admin-del-game")?.checked),
      canHideGame: true,
      canHidePost: true,
      canHideComment: Boolean(document.getElementById("rule-admin-hide-cmt")?.checked),
      canDeleteComment: Boolean(document.getElementById("rule-admin-del-cmt")?.checked),
      canModerateModeratorComment: true,
    },
    moderator: {
      canDeletePost: false,
      canDeleteGame: false,
      canHideGame: false,
      canHidePost: false,
      canHideComment: Boolean(document.getElementById("rule-mod-hide-cmt")?.checked),
      canDeleteComment: Boolean(document.getElementById("rule-mod-del-cmt")?.checked),
      protectAdminComment: Boolean(document.getElementById("rule-mod-protect-admin")?.checked),
    },
  };

  localStorage.setItem("repp_java_role_rules", JSON.stringify(nextRules));

  try {
    await fetch("/api/role-rules", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-password": adminToken,
      },
      body: JSON.stringify({ rules: nextRules }),
    });
  } catch (_err) {}

  showToast("Aturan role ADMIN & MODERATOR disimpan dan diterapkan ke java.repp.my.id.");
};

window.updateJavaUserRole = async (userId, nextRole) => {
  const cleanRole = ["user", "moderator", "admin"].includes(String(nextRole || "").toLowerCase())
    ? String(nextRole).toLowerCase()
    : "user";
  const r = await adminApi("/api/admin/users", "PUT", {
    id: Number(userId),
    role: cleanRole,
  });
  if (r?.ok) {
    showToast(`Role akun diperbarui menjadi ${cleanRole.toUpperCase()}.`);
    await renderJavaTab(true);
  } else {
    alert(r?.error || "Gagal memperbarui role akun.");
  }
};

function renderJavaUsersRows(users) {
  const tbody = document.getElementById("java-users-tbody");
  const countLabel = document.getElementById("java-users-count");
  if (!tbody) return;

  if (countLabel) {
    countLabel.textContent = `(${users.length} akun • Live Sync)`;
  }

  if (!users.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="muted">Belum ada akun pengguna terdaftar.</td></tr>`;
    return;
  }

  tbody.innerHTML = users.map((u) => {
    const isRevealed = revealedPasswordUsers.has(Number(u.id));
    const pwdDisplay = u.peek_password
      ? (isRevealed ? esc(u.peek_password) : "••••••••••")
      : `<span class="muted">(belum tercatat)</span>`;
    const isSelected = Number(selectedJavaUserId) === Number(u.id);
    const currentRole = ["user", "moderator", "admin"].includes(String(u.role || "user").toLowerCase())
      ? String(u.role || "user").toLowerCase()
      : "user";

    return `
      <tr style="${isSelected ? "background:#1a2234;" : ""}">
        <td>
          <button
            type="button"
            onclick="selectJavaUser(${u.id})"
            style="background:none;border:none;color:#66b3ff;font:inherit;font-weight:700;padding:0;cursor:pointer;text-decoration:underline;text-align:left;"
          >
            ${esc(u.display_name || u.username)}
          </button>
          <div class="muted">@${esc(u.username)}</div>
        </td>
        <td>
          <select class="compact" onchange="updateJavaUserRole(${u.id}, this.value)">
            <option value="user" ${currentRole === "user" ? "selected" : ""}>USER</option>
            <option value="moderator" ${currentRole === "moderator" ? "selected" : ""}>MODERATOR</option>
            <option value="admin" ${currentRole === "admin" ? "selected" : ""}>ADMIN</option>
          </select>
        </td>
        <td style="white-space:nowrap;">${esc((u.created_at || "").slice(0, 19).replace("T", " "))}</td>
        <td style="white-space:nowrap;">
          <code id="peek-pwd-${u.id}">${pwdDisplay}</code>
          ${u.peek_password ? `
            <button type="button" class="btn sm" style="margin-left:6px;" onclick="togglePeekPassword(${u.id})">
              ${isRevealed ? "Sembunyikan" : "Intip"}
            </button>
          ` : ""}
        </td>
        <td style="white-space:nowrap;">
          Game: <strong>${u.games_count ?? 0}</strong> •
          Post: <strong>${u.posts_count ?? 0}</strong> •
          Komentar: <strong>${u.comments_count ?? 0}</strong>
        </td>
        <td>
          <div class="actions">
            <button type="button" class="btn sm" onclick="changeJavaUsername(${u.id}, '${esc(u.username)}')">Ganti Username</button>
            <button type="button" class="btn warn sm" onclick="resetJavaUserPasswordRandom(${u.id}, '${esc(u.username)}')">Reset Password</button>
            <button type="button" class="btn danger sm" onclick="deleteJavaUserConfirm(${u.id}, '${esc(u.username)}')">Hapus Akun</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

function renderSelectedJavaUserDetailPanel() {
  const container = document.getElementById("java-user-detail-container");
  if (!container) return;

  if (!selectedJavaUserId || !selectedJavaUserDetail) {
    container.innerHTML = `<p class="muted" style="margin:0;">Klik salah satu <strong>Nama Pengguna</strong> pada tabel di atas untuk melihat tab rincian ringkasan, daftar game yang diupload, postingan forum, dan komentarnya.</p>`;
    return;
  }

  const { user, summary, games = [], posts = [], comments = [] } = selectedJavaUserDetail;
  const sec = selectedJavaDetailSection;

  const tabsHtml = `
    <div class="actions" style="margin-bottom:12px;border-bottom:1px solid #2b3240;padding-bottom:10px;">
      <button type="button" class="btn sm ${sec === "summary" ? "primary" : ""}" onclick="setJavaDetailSection('summary')">Ringkasan</button>
      <button type="button" class="btn sm ${sec === "games" ? "primary" : ""}" onclick="setJavaDetailSection('games')">Game Diupload (${games.length})</button>
      <button type="button" class="btn sm ${sec === "posts" ? "primary" : ""}" onclick="setJavaDetailSection('posts')">Postingan Forum (${posts.length})</button>
      <button type="button" class="btn sm ${sec === "comments" ? "primary" : ""}" onclick="setJavaDetailSection('comments')">Komentar (${comments.length})</button>
      <button type="button" class="btn sm" style="margin-left:auto;" onclick="closeJavaUserDetail()">Tutup</button>
    </div>
  `;

  let contentHtml = "";

  if (sec === "summary") {
    contentHtml = `
      <div style="border:1px solid #2b3240;border-radius:8px;padding:12px;background:#12161f;">
        <div style="margin-bottom:6px;">
          Akun: <strong>${esc(user.display_name || user.username)}</strong> (<code>@${esc(user.username)}</code>) • Role: <code>${esc(user.role || "user")}</code>
        </div>
        <div class="muted" style="margin-bottom:10px;">Dibuat: ${esc((user.created_at || "").slice(0, 19).replace("T", " "))}</div>
        <div>
          Total Game Diupload: <strong>${summary.gamesCount}</strong> •
          Total Postingan Forum: <strong>${summary.postsCount}</strong> •
          Total Komentar: <strong>${summary.commentsCount}</strong>
        </div>
      </div>
    `;
  } else if (sec === "games") {
    contentHtml = games.length
      ? `
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>ID</th><th>Nama Game</th><th>Layar</th><th>Unduhan</th><th>Aksi</th></tr>
            </thead>
            <tbody>
              ${games.map((g) => `
                <tr>
                  <td><code>${esc(g.id)}</code></td>
                  <td><strong>${esc(g.name)}</strong></td>
                  <td>${esc(g.screen || "-")}</td>
                  <td>${g.downloads ?? 0}</td>
                  <td><button type="button" class="btn danger sm" onclick="deleteJavaGame('${esc(g.id)}')">Hapus</button></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `
      : `<p class="muted">Akun ini belum mengupload game .JAR.</p>`;
  } else if (sec === "posts") {
    contentHtml = posts.length
      ? `
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>ID</th><th>Judul</th><th>Tipe</th><th>Isi Postingan</th><th>Aksi</th></tr>
            </thead>
            <tbody>
              ${posts.map((p) => `
                <tr>
                  <td>#${p.id}</td>
                  <td><strong>${esc(p.title)}</strong></td>
                  <td>${esc(p.post_type || "release")}</td>
                  <td>${esc(p.body || "")}</td>
                  <td><button type="button" class="btn danger sm" onclick="deleteJavaPost(${p.id})">Hapus</button></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `
      : `<p class="muted">Akun ini belum membuat postingan forum.</p>`;
  } else if (sec === "comments") {
    contentHtml = comments.length
      ? `
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>ID</th><th>Lokasi Komentar</th><th>Isi Komentar</th><th>Waktu</th><th>Aksi</th></tr>
            </thead>
            <tbody>
              ${comments.map((c) => `
                <tr>
                  <td>#${c.id}</td>
                  <td>
                    <span class="muted">[${esc(c.target_type === "game" ? "Game" : "Forum")}]</span>
                    <strong>${esc(c.target_title || c.target_id)}</strong>
                  </td>
                  <td>${esc(c.body || "")}</td>
                  <td style="white-space:nowrap;">${esc((c.created_at || "").slice(0, 16).replace("T", " "))}</td>
                  <td><button type="button" class="btn danger sm" onclick="deleteJavaComment(${c.id})">Hapus</button></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `
      : `<p class="muted">Akun ini belum menulis komentar apa pun.</p>`;
  }

  container.innerHTML = tabsHtml + contentHtml;
}

window.selectJavaUser = async (userId) => {
  selectedJavaUserId = Number(userId);
  selectedJavaDetailSection = "summary";
  const res = await adminApi(`/api/admin/java/user-detail/${selectedJavaUserId}`);
  if (res?.ok) {
    selectedJavaUserDetail = res;
    renderSelectedJavaUserDetailPanel();
  }
};

window.setJavaDetailSection = (sectionName) => {
  selectedJavaDetailSection = sectionName;
  renderSelectedJavaUserDetailPanel();
};

window.closeJavaUserDetail = () => {
  selectedJavaUserId = null;
  selectedJavaUserDetail = null;
  renderSelectedJavaUserDetailPanel();
};

window.togglePeekPassword = (userId) => {
  const uid = Number(userId);
  if (revealedPasswordUsers.has(uid)) {
    revealedPasswordUsers.delete(uid);
  } else {
    revealedPasswordUsers.add(uid);
  }
  renderJavaTab(true);
};

window.changeJavaUsername = async (userId, currentUsername) => {
  const nextUsername = prompt(`Ganti username untuk akun "${currentUsername}" (huruf kecil, angka, underscore, 3-24 karakter):`, currentUsername);
  if (nextUsername === null) return;
  const clean = nextUsername.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(clean)) {
    return alert("Format username tidak valid. Gunakan 3-24 karakter (a-z, 0-9, _).");
  }
  const r = await adminApi("/api/admin/users", "PUT", { id: Number(userId), username: clean });
  if (r?.ok) {
    showToast(`Username berhasil diubah menjadi @${clean}.`);
    await renderJavaTab(true);
  } else {
    alert(r?.error || "Gagal mengganti username.");
  }
};

window.resetJavaUserPasswordRandom = async (userId, username) => {
  if (!confirm(`Reset password akun "@${username}" menjadi password acak baru? Password baru dapat diintip di kolom Informasi Password.`)) return;
  const r = await adminApi("/api/admin/reset-requests/approve", "POST", { userId: Number(userId) });
  if (r?.ok) {
    const newPwd = r.data?.reset_to || "";
    revealedPasswordUsers.add(Number(userId));
    showToast(`Password @${username} di-reset menjadi: ${newPwd}`);
    await renderJavaTab(true);
  } else {
    alert(r?.error || "Gagal mereset password.");
  }
};

window.deleteJavaUserConfirm = async (userId, username) => {
  const yakin = confirm(
    `PERINGATAN! Yakin mau menghapus akun "@${username}"?\n\n` +
    `Jika dihapus, SELURUH data akun (game .JAR, postingan forum, komentar) dan progress di fight.repp.my.id akan dihapus permanen!`
  );
  if (!yakin) return;

  const r = await adminApi(`/api/admin/users?id=${Number(userId)}`, "DELETE");
  if (r?.ok) {
    if (Number(selectedJavaUserId) === Number(userId)) {
      selectedJavaUserId = null;
      selectedJavaUserDetail = null;
    }
    revealedPasswordUsers.delete(Number(userId));
    showToast(`Akun @${username} beserta seluruh data & progress fight telah dihapus.`);
    await renderJavaTab(true);
  } else {
    alert(r?.error || "Gagal menghapus akun.");
  }
};

window.deleteJavaComment = async (commentId) => {
  if (!confirm("Hapus komentar ini secara permanen?")) return;
  const r = await adminApi(`/api/admin/java/comments?id=${Number(commentId)}`, "DELETE");
  if (r?.ok) {
    showToast("Komentar dihapus.");
    await renderJavaTab(true);
  }
};

async function renderJavaTab(forceRefresh = false) {
  const res = await adminApi("/api/admin/java/summary");
  if (!res) return;

  const { stats, users = [], posts = [], games = [] } = res;
  const nextUsersSig = JSON.stringify(users);

  if (selectedJavaUserId) {
    const detailRes = await adminApi(`/api/admin/java/user-detail/${selectedJavaUserId}`);
    if (detailRes?.ok) {
      selectedJavaUserDetail = detailRes;
    } else {
      selectedJavaUserId = null;
      selectedJavaUserDetail = null;
    }
  }

  if (!forceRefresh && nextUsersSig === lastJavaUsersSignature && document.getElementById("java-users-tbody")) {
    renderJavaUsersRows(users);
    renderSelectedJavaUserDetailPanel();
    return;
  }

  lastJavaUsersSignature = nextUsersSig;

  const statsHtml = `
    <p class="muted" style="margin:0;">
      Total Akun: <strong>${stats.usersCount ?? users.length}</strong> •
      Total Game: <strong>${stats.gamesCount}</strong> •
      Total Post Forum: <strong>${stats.postsCount}</strong> •
      Total Komentar: <strong>${stats.commentsCount}</strong>
    </p>
  `;

  const usersBodyHtml = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Nama Pengguna (Klik untuk Rincian)</th>
            <th>Role</th>
            <th>Timestamp Pembuatan Akun</th>
            <th>Informasi Password</th>
            <th>Ringkasan Cepat</th>
            <th>Aksi</th>
          </tr>
        </thead>
        <tbody id="java-users-tbody"></tbody>
      </table>
    </div>
  `;

  const detailBodyHtml = `<div id="java-user-detail-container"></div>`;

  const postsHtml = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>ID</th><th>User</th><th>Judul</th><th>Tipe</th><th>Aksi</th></tr>
        </thead>
        <tbody>
          ${posts.map((p) => `
            <tr>
              <td>#${p.id}</td>
              <td>${esc(p.username || "-")}</td>
              <td>${esc(p.title)}</td>
              <td>${esc(p.post_type)}</td>
              <td><button class="btn danger sm" onclick="deleteJavaPost(${p.id})">Hapus</button></td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;

  const gamesHtml = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>ID</th><th>Nama</th><th>Layar</th><th>Unduhan</th><th>Aksi</th></tr>
        </thead>
        <tbody>
          ${games.map((g) => `
            <tr>
              <td><code>${esc(g.id)}</code></td>
              <td>${esc(g.name)}</td>
              <td>${esc(g.screen || "-")}</td>
              <td>${g.downloads || 0}</td>
              <td><button class="btn danger sm" onclick="deleteJavaGame('${esc(g.id)}')">Hapus</button></td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;

  tabContent.innerHTML =
    collapsibleCard("java_stats", "Ringkasan java.repp.my.id", statsHtml) +
    collapsibleCard("java_role_rules", "Aturan Role (ADMIN & MODERATOR)", renderJavaRoleRulesPanel()) +
    collapsibleCard(
      "java_users",
      `Daftar Pengguna Terdaftar <span id="java-users-count" class="muted"></span>`,
      usersBodyHtml
    ) +
    collapsibleCard(
      "java_user_detail",
      "Tab Rincian Akun Terpilih (Ringkasan, Game, Postingan Forum & Komentar)",
      detailBodyHtml
    ) +
    collapsibleCard("java_posts", "Postingan Forum Terbaru", postsHtml) +
    collapsibleCard("java_games", "Katalog Game .JAR", gamesHtml);

  renderJavaUsersRows(users);
  renderSelectedJavaUserDetailPanel();

  stopJavaPolling();
  javaRealtimeTimer = setInterval(async () => {
    if (currentTab !== "java") return;
    const latest = await adminApi("/api/admin/java/summary");
    if (!latest?.ok) return;
    const latestSig = JSON.stringify(latest.users || []);
    if (latestSig !== lastJavaUsersSignature) {
      lastJavaUsersSignature = latestSig;
      renderJavaUsersRows(latest.users || []);
      const countEl = document.getElementById("java-users-count");
      if (countEl) {
        countEl.textContent = `(${(latest.users || []).length} akun • Live Sync)`;
      }
      if (selectedJavaUserId) {
        const d = await adminApi(`/api/admin/java/user-detail/${selectedJavaUserId}`);
        if (d?.ok) {
          selectedJavaUserDetail = d;
          renderSelectedJavaUserDetailPanel();
        }
      }
    }
  }, 3000);
}

window.deleteJavaPost = async (id) => {
  if (!confirm("Hapus postingan forum beserta komentarnya?")) return;
  const r = await adminApi(`/api/admin/java/posts?id=${id}`, "DELETE");
  if (r?.ok) {
    showToast("Postingan forum dihapus.");
    renderJavaTab(true);
  }
};

window.deleteJavaGame = async (id) => {
  if (!confirm(`Hapus game "${id}" dari database beserta komentarnya?`)) return;
  const r = await adminApi(`/api/admin/java/games?id=${encodeURIComponent(id)}`, "DELETE");
  if (r?.ok) {
    showToast("Game dihapus dari database.");
    renderJavaTab(true);
  }
};

// Event Listener Utama
document.getElementById("login-btn").onclick = login;
passInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") login();
});
document.getElementById("logout-btn").onclick = logout;
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.onclick = () => loadTab(btn.dataset.tab);
});

if (adminToken) {
  enterDashboard();
}