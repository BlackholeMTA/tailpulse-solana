/**
 * Cloudflare Pages Function — Read-Only Solana Mainnet JSON-RPC Proxy
 * Route: POST /api/sol-rpc
 *
 * Avoids browser Origin 403 blocks on public Solana Foundation RPC while strictly
 * allowing ONLY read-only wallet inspection methods (getBalance, getTokenAccountsByOwner).
 */
const ALLOWED_METHODS = new Set(["getBalance", "getTokenAccountsByOwner"]);

export async function onRequestPost(context) {
  const { request, env } = context;
  let body;
  try {
    body = await request.json();
  } catch (_) {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" }
    });
  }

  if (!body || !ALLOWED_METHODS.has(body.method)) {
    return new Response(JSON.stringify({ error: "RPC method not permitted (read-only proxy)." }), {
      status: 403,
      headers: { "Content-Type": "application/json" }
    });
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
