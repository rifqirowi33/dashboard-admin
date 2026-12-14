import path from "path";

const PORT = Number(process.env.ADMIN_PORT || 4001);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "superadmin123";
const COURIER_URL = process.env.COURIER_URL || "http://127.0.0.1:4100";
const COURIER_KEY = process.env.COURIER_KEY || "ganti_kunci_kurir_lokal";

const PUBLIC_DIR = path.join(import.meta.dir, "public");

function isAdminAuthorized(req) {
  const auth = req.headers.get("Authorization") || "";
  return auth === `Bearer ${ADMIN_PASSWORD}`;
}

async function callCourier(courierPath, method = "GET", body = null) {
  const res = await fetch(`${COURIER_URL}${courierPath}`, {
    method,
    headers: {
      "x-courier-key": COURIER_KEY,
      ...(body !== null ? { "Content-Type": "application/json" } : {}),
    },
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json();
  return { status: res.status, data };
}

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const pathname = url.pathname;

    if (pathname === "/" || pathname === "/index.html") {
      return new Response(Bun.file(path.join(PUBLIC_DIR, "index.html")), {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    if (pathname === "/style.css") {
      return new Response(Bun.file(path.join(PUBLIC_DIR, "style.css")), {
        headers: { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    if (pathname === "/app.js") {
      return new Response(Bun.file(path.join(PUBLIC_DIR, "app.js")), {
        headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    if (pathname === "/api/admin/verify" && req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      if (body.password === ADMIN_PASSWORD) {
        return Response.json({ ok: true });
      }
      return Response.json({ ok: false, error: "Password super admin salah" }, { status: 401 });
    }

    if (pathname.startsWith("/api/admin/")) {
      if (!isAdminAuthorized(req)) {
        return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
      }

      const targetMap = {
        "/api/admin/repp/visitors": "/crud/repp/visitors",
        "/api/admin/repp/dialogs": "/crud/repp/dialogs",
        "/api/admin/reset-requests": "/crud/reset-requests",
        "/api/admin/reset-requests/approve": "/crud/reset-requests/approve",
        "/api/admin/reset-requests/reject": "/crud/reset-requests/reject",
        "/api/admin/users": "/crud/users",
        "/api/admin/fight/progress": "/crud/fight/progress",
        "/api/admin/java/summary": "/crud/java/summary",
        "/api/admin/java/posts": "/crud/java/posts",
        "/api/admin/java/games": "/crud/java/games",
        "/api/admin/java/comments": "/crud/java/comments",
      };

      let courierPath = targetMap[pathname];

      // Dukungan rute rincian per user: /api/admin/java/user-detail/:id
      if (!courierPath && pathname.startsWith("/api/admin/java/user-detail/")) {
        const uid = pathname.replace("/api/admin/java/user-detail/", "");
        courierPath = `/crud/java/user-detail/${uid}`;
      }

      if (!courierPath) {
        return Response.json({ ok: false, error: "Endpoint admin tidak dikenal" }, { status: 404 });
      }

      const query = url.search ? url.search : "";
      const payload =
        req.method === "POST" || req.method === "PUT"
          ? await req.json().catch(() => ({}))
          : null;

      const { status, data } = await callCourier(`${courierPath}${query}`, req.method, payload);
      return Response.json(data, { status });
    }

    return new Response("Not Found", { status: 404 });
  },
});

console.log(`🖥️ Dashboard Super Admin aktif di http://localhost:${PORT}`);