/**
 * TailPulse Solana — Cloudflare Worker (Static Assets + Secure CoinGecko & Solana RPC Proxies)
 * - GET  /api/cg/*    : Proxies allowed Solana read-only endpoints to CoinGecko API using secret COINGECKO_PRO_API_KEY
 * - POST /api/sol-rpc : Read-only Solana Mainnet JSON-RPC proxy (getBalance, getTokenAccountsByOwner)
 * - *                 : Serves static frontend assets (index.html, styles.css, app.js) via env.ASSETS
 */
const ALLOWED_CG_PREFIXES = [
  "onchain/networks/solana/",
  "onchain/search/pools",
  "simple/price"
];
const ALLOWED_SOL_RPC_METHODS = new Set(["getBalance", "getTokenAccountsByOwner"]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 1. CoinGecko API Proxy (/api/cg/*)
    if (url.pathname.startsWith("/api/cg/") && request.method === "GET") {
      const subPath = url.pathname.slice("/api/cg/".length).replace(/^\/+/, "");
      if (!ALLOWED_CG_PREFIXES.some((p) => subPath.startsWith(p))) {
        return jsonResponse({ error: "Endpoint not permitted by TailPulse proxy." }, 403);
      }

      const proKey = env.COINGECKO_PRO_API_KEY || "";
      const demoKey = env.COINGECKO_DEMO_API_KEY || "";
      if (!proKey && !demoKey) {
        return jsonResponse({ error: "No server CoinGecko API key configured." }, 503);
      }

      const base = proKey
        ? "https://pro-api.coingecko.com/api/v3/"
        : "https://api.coingecko.com/api/v3/";
      const headers = { Accept: "application/json", "User-Agent": "TailPulse-Solana/1.0" };
      if (proKey) headers["x-cg-pro-api-key"] = proKey;
      else headers["x-cg-demo-api-key"] = demoKey;

      const upstreamRes = await fetch(`${base}${subPath}${url.search}`, {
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

    // 2. Solana Mainnet Onchain Balances Proxy (/api/sol-balances/<address>)
    if (url.pathname.startsWith("/api/sol-balances/") && request.method === "GET") {
      const addr = url.pathname.slice("/api/sol-balances/".length).trim();
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr)) {
        return jsonResponse({ error: "Invalid Solana Base58 address." }, 400);
      }
      const upstreamRes = await fetch(`https://lite-api.jup.ag/ultra/v1/balances/${addr}`, {
        headers: { Accept: "application/json", "User-Agent": "TailPulse-Solana/1.0" },
        cf: { cacheTtl: 15, cacheEverything: true }
      });
      const text = await upstreamRes.text();
      return new Response(text, {
        status: upstreamRes.status,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": upstreamRes.ok ? "public, max-age=15" : "no-store"
        }
      });
    }

    // 3. Read-only Solana Mainnet JSON-RPC Proxy (/api/sol-rpc) — supports custom SOLANA_RPC_URL secret
    if (url.pathname === "/api/sol-rpc" && request.method === "POST") {
      let body;
      try {
        body = await request.json();
      } catch (_) {
        return jsonResponse({ error: "Invalid JSON body" }, 400);
      }
      if (!body || !ALLOWED_SOL_RPC_METHODS.has(body.method)) {
        return jsonResponse({ error: "RPC method not permitted (read-only proxy)." }, 403);
      }
      const upstreamRpc = env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
      const upstreamRes = await fetch(upstreamRpc, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "TailPulse-Solana/1.0" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: body.id || 1,
          method: body.method,
          params: body.params || []
        })
      });
      const text = await upstreamRes.text();
      return new Response(text, {
        status: upstreamRes.status,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
      });
    }

    // 3. Static Frontend Assets
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not Found", { status: 404 });
  }
};

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}
