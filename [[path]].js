// Serves the Discord SDK from your own site. Discord blocks outside websites inside an
// Activity, so /npm/... is fetched from the jsDelivr CDN here on the server instead.
export async function onRequestGet({ request }) {
  const { pathname } = new URL(request.url);
  const upstream = await fetch("https://cdn.jsdelivr.net" + pathname, { cf: { cacheTtl: 86400, cacheEverything: true } });
  const headers = new Headers();
  headers.set("Content-Type", upstream.headers.get("Content-Type") || "application/javascript; charset=utf-8");
  headers.set("Cache-Control", "public, max-age=86400");
  return new Response(upstream.body, { status: upstream.status, headers });
}
