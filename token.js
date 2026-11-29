// POST /api/token  { code } -> { access_token }
// Swaps the one-time code from Discord for an access token. The client secret stays here on the server.
export async function onRequestPost({ request, env }) {
  let code;
  try { ({ code } = await request.json()); } catch { /* bad body */ }
  if (!code) return Response.json({ error: "missing code" }, { status: 400 });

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
  if (!r.ok || !data.access_token) return Response.json({ error: "token exchange failed" }, { status: 401 });
  return Response.json({ access_token: data.access_token });
}
