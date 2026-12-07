/**
 * Cloudflare Pages Function — Secure CoinGecko API Edge Proxy
 * Route: /api/cg/*
 *
 * Reads COINGECKO_PRO_API_KEY (or COINGECKO_DEMO_API_KEY) from Cloudflare Pages
 * Environment Variables (never exposed to browser clients or committed to Git).
 * Restricts proxy strictly to TailPulse's Solana read-only endpoints + 60s caching.
 */
const ALLOWED_PREFIXES = [
  "onchain/networks/solana/",
  "onchain/search/pools",
  "simple/price"
];

export async function onRequestGet(context) {
  const { request, env, params } = context;
  const segments = Array.isArray(params.path) ? params.path : [params.path || ""];
  const subPath = segments.join("/").replace(/^\/+/, "");

  const isAllowed = ALLOWED_PREFIXES.some((prefix) => subPath.startsWith(prefix));
  if (!isAllowed) {
    return new Response(JSON.stringify({ error: "Endpoint not permitted by TailPulse proxy." }), {
      status: 403,
      headers: { "Content-Type": "application/json" }
    });
  }

  const proKey = env.COINGECKO_PRO_API_KEY || "";
  const demoKey = env.COINGECKO_DEMO_API_KEY || "";
  if (!proKey && !demoKey) {
    return new Response(JSON.stringify({ error: "No server CoinGecko API key configured." }), {
      status: 503,
      headers: { "Content-Type": "application/json" }
    });
  }

  const incomingUrl = new URL(request.url);
  const baseUrl = proKey
    ? "https://pro-api.coingecko.com/api/v3/"
    : "https://api.coingecko.com/api/v3/";
  const upstreamUrl = `${baseUrl}${subPath}${incomingUrl.search}`;

  const headers = { Accept: "application/json", "User-Agent": "TailPulse-Solana/1.0" };
  if (proKey) headers["x-cg-pro-api-key"] = proKey;
  else headers["x-cg-demo-api-key"] = demoKey;

  const upstreamRes = await fetch(upstreamUrl, {
    headers,
    cf: { cacheTtl: 60, cacheEverything: true }
  });

  const body = await upstreamRes.text();
  return new Response(body, {
    status: upstreamRes.status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": upstreamRes.ok ? "public, max-age=60" : "no-store",
      "X-TailPulse-Upstream": proKey ? "coingecko-pro" : "coingecko-demo"
    }
  });
}
