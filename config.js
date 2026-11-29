// GET /api/config -> the public Discord Application ID, so it isn't hard-coded in index.html
export async function onRequestGet({ env }) {
  return Response.json({ client_id: env.DISCORD_CLIENT_ID || "" });
}
