// Build Lab cloud saves, one row per item, private to each Discord user.
//   GET    /api/docs       -> [{ id, data }, ...]
//   PUT    /api/docs/:id   -> save one item
//   DELETE /api/docs/:id   -> delete one item
// Needs a D1 database bound as DB. Optional ALLOWED_USERS = comma-separated Discord user IDs.

const who = new Map(); // access token -> { id, until }, so we don't ask Discord on every save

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

let tableReady = false;
async function ensureTable(db) {
  if (tableReady) return;
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS docs (user_id TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (user_id, id))"
  ).run();
  tableReady = true;
}

export async function onRequest({ request, env, params }) {
  if (!env.DB) return Response.json({ error: "database not connected" }, { status: 500 });
  const uid = await userId(request);
  if (!uid) return Response.json({ error: "not signed in" }, { status: 401 });
  const allowed = (env.ALLOWED_USERS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (allowed.length && !allowed.includes(uid)) return Response.json({ error: "not allowed" }, { status: 403 });

  await ensureTable(env.DB);
  const id = Array.isArray(params.id) ? params.id.join("/") : params.id;

  if (request.method === "GET" && !id) {
    const { results } = await env.DB.prepare("SELECT id, body FROM docs WHERE user_id = ?").bind(uid).all();
    return Response.json(results.map((r) => ({ id: r.id, data: JSON.parse(r.body) })));
  }
  if (request.method === "PUT" && id) {
    const body = await request.text();
    if (body.length > 1_000_000) return Response.json({ error: "too large" }, { status: 413 });
    try { JSON.parse(body); } catch { return Response.json({ error: "bad json" }, { status: 400 }); }
    await env.DB.prepare(
      "INSERT INTO docs (user_id, id, body, updated) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET body = excluded.body, updated = excluded.updated"
    ).bind(uid, id, body, Date.now()).run();
    return new Response(null, { status: 204 });
  }
  if (request.method === "DELETE" && id) {
    await env.DB.prepare("DELETE FROM docs WHERE user_id = ? AND id = ?").bind(uid, id).run();
    return new Response(null, { status: 204 });
  }
  return Response.json({ error: "not found" }, { status: 404 });
}
