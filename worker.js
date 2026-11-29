// Build Lab Worker: serves the app from /public and runs the Discord sign-in + cloud saves.
//   GET  /api/config        -> public Discord Application ID
//   POST /api/token         -> swaps Discord's one-time code for an access token
//   GET/PUT/DELETE /api/docs[/id] -> your saved items (private per Discord user)
//   GET  /npm/...           -> Discord SDK fetched from jsDelivr (Discord blocks outside sites)

const who = new Map(); // access token -> { id, until }
let tableReady = false;

const json = (data, status = 200) => Response.json(data, { status });

async function userId(request) {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return null;
  const hit = who.get(token);
  if (hit && hit.until > Date.now()) return hit.id;
  const r = await fetch("https://discord.com/api/v10/users/@me", { headers: { Authorization: "Bearer " + token } });
  if (!r.ok) return null;
  const u = await r.json();
  if (who.size > 500) who.clear();
  who.set(token, { id: u.id, until: Date.now() + 10 * 60 * 1000 });
  return u.id;
}

async function ensureTable(db) {
  if (tableReady) return;
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS docs (user_id TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (user_id, id))"
  ).run();
  tableReady = true;
}

async function token(request, env) {
  let code;
  try { ({ code } = await request.json()); } catch {}
  if (!code) return json({ error: "missing code" }, 400);
  const r = await fetch("https://discord.com/api/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID,
      client_secret: env.DISCORD_CLIENT_SECRET,
      grant_type: "authorization_code",
      code,
    }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token) return json({ error: "token exchange failed" }, 401);
  return json({ access_token: data.access_token });
}

async function docs(request, env, id) {
  if (!env.DB) return json({ error: "database not connected" }, 500);
  const uid = await userId(request);
  if (!uid) return json({ error: "not signed in" }, 401);
  const allowed = (env.ALLOWED_USERS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (allowed.length && !allowed.includes(uid)) return json({ error: "not allowed" }, 403);
  await ensureTable(env.DB);

  if (request.method === "GET" && !id) {
    const { results } = await env.DB.prepare("SELECT id, body FROM docs WHERE user_id = ?").bind(uid).all();
    return json(results.map((r) => ({ id: r.id, data: JSON.parse(r.body) })));
  }
  if (request.method === "PUT" && id) {
    const body = await request.text();
    if (body.length > 1_000_000) return json({ error: "too large" }, 413);
    try { JSON.parse(body); } catch { return json({ error: "bad json" }, 400); }
    await env.DB.prepare(
      "INSERT INTO docs (user_id, id, body, updated) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET body = excluded.body, updated = excluded.updated"
    ).bind(uid, id, body, Date.now()).run();
    return new Response(null, { status: 204 });
  }
  if (request.method === "DELETE" && id) {
    await env.DB.prepare("DELETE FROM docs WHERE user_id = ? AND id = ?").bind(uid, id).run();
    return new Response(null, { status: 204 });
  }
  return json({ error: "not found" }, 404);
}

async function npm(pathname) {
  const upstream = await fetch("https://cdn.jsdelivr.net" + pathname, { cf: { cacheTtl: 86400, cacheEverything: true } });
  const headers = new Headers();
  headers.set("Content-Type", upstream.headers.get("Content-Type") || "application/javascript; charset=utf-8");
  headers.set("Cache-Control", "public, max-age=86400");
  return new Response(upstream.body, { status: upstream.status, headers });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/config") return json({ client_id: env.DISCORD_CLIENT_ID || "" });
    if (pathname === "/api/token" && request.method === "POST") return token(request, env);
    if (pathname === "/api/docs" || pathname.startsWith("/api/docs/")) {
      const id = decodeURIComponent(pathname.slice("/api/docs/".length) || "");
      return docs(request, env, pathname === "/api/docs" ? "" : id);
    }
    if (pathname.startsWith("/npm/") && request.method === "GET") return npm(pathname);
    if (pathname.startsWith("/api/")) return json({ error: "not found" }, 404);
    return env.ASSETS.fetch(request); // everything else: the Build Lab app
  },
};
