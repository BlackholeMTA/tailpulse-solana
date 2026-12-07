#!/usr/bin/env python3
"""
Zero-dependency local development server for TailPulse Solana.
Serves static files AND proxies /api/cg/* using COINGECKO_PRO_API_KEY (or COINGECKO_DEMO_API_KEY)
loaded from a local .env file (never committed to Git).

Usage:
  cp .env.example .env   # add your CoinGecko Analyst/Pro or Demo key (optional)
  python dev_server.py   # opens on http://127.0.0.1:8080
"""
import http.server
import json
import os
import socketserver
import urllib.error
import urllib.request

PORT = int(os.environ.get("PORT", "8080"))
ROOT = os.path.dirname(os.path.abspath(__file__))
ALLOWED_PREFIXES = (
    "onchain/networks/solana/",
    "onchain/search/pools",
    "simple/price",
)
ALLOWED_SOL_RPC_METHODS = {"getBalance", "getTokenAccountsByOwner"}


def load_dotenv():
    env_path = os.path.join(ROOT, ".env")
    if not os.path.exists(env_path):
        return
    with open(env_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and k not in os.environ:
                os.environ[k] = v


class TailPulseHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def do_GET(self):
        if self.path.startswith("/api/cg/"):
            return self.handle_cg_proxy()
        if self.path.startswith("/api/sol-balances/"):
            return self.handle_sol_balances_proxy()
        return super().do_GET()

    def handle_sol_balances_proxy(self):
        addr = self.path[len("/api/sol-balances/"):].split("?", 1)[0].strip()
        if not addr or len(addr) < 32 or len(addr) > 44:
            return self.send_json(400, {"error": "Invalid Solana Base58 address."})
        req = urllib.request.Request(
            f"https://lite-api.jup.ag/ultra/v1/balances/{addr}",
            headers={"Accept": "application/json", "User-Agent": "TailPulse-Solana/1.0"},
        )
        try:
            with urllib.request.urlopen(req, timeout=12) as resp:
                data = resp.read()
                self.send_response(resp.status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Cache-Control", "public, max-age=15")
                self.end_headers()
                self.wfile.write(data)
        except urllib.error.HTTPError as e:
            self.send_json(e.code, {"error": e.read().decode("utf-8", errors="replace")})
        except Exception as exc:
            self.send_json(502, {"error": str(exc)})

    def do_POST(self):
        if self.path.split("?", 1)[0] == "/api/sol-rpc":
            return self.handle_sol_rpc_proxy()
        return self.send_json(404, {"error": "Not found"})

    def handle_sol_rpc_proxy(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(min(length, 65536))
            payload = json.loads(raw.decode("utf-8"))
        except Exception:
            return self.send_json(400, {"error": "Invalid JSON body"})

        method = payload.get("method")
        if method not in ALLOWED_SOL_RPC_METHODS:
            return self.send_json(403, {"error": "RPC method not permitted (read-only proxy)."})

        rpc_url = os.environ.get("SOLANA_RPC_URL", "https://api.mainnet-beta.solana.com").strip() or "https://api.mainnet-beta.solana.com"
        body = json.dumps({
            "jsonrpc": "2.0",
            "id": payload.get("id", 1),
            "method": method,
            "params": payload.get("params", []),
        }).encode("utf-8")
        req = urllib.request.Request(
            rpc_url,
            data=body,
            headers={"Content-Type": "application/json", "User-Agent": "TailPulse-Solana/1.0"},
        )
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = resp.read()
                self.send_response(resp.status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.end_headers()
                self.wfile.write(data)
        except urllib.error.HTTPError as e:
            self.send_json(e.code, {"error": e.read().decode("utf-8", errors="replace")})
        except Exception as exc:
            self.send_json(502, {"error": str(exc)})

    def handle_cg_proxy(self):
        rest = self.path[len("/api/cg/"):]
        sub_path = rest.split("?", 1)[0].lstrip("/")
        if not any(sub_path.startswith(p) for p in ALLOWED_PREFIXES):
            return self.send_json(403, {"error": "Endpoint not permitted by TailPulse proxy."})

        pro_key = os.environ.get("COINGECKO_PRO_API_KEY", "").strip()
        demo_key = os.environ.get("COINGECKO_DEMO_API_KEY", "").strip()
        if not pro_key and not demo_key:
            return self.send_json(503, {"error": "No local COINGECKO_PRO_API_KEY configured; frontend uses public fallback."})

        base = "https://pro-api.coingecko.com/api/v3/" if pro_key else "https://api.coingecko.com/api/v3/"
        upstream_url = base + rest
        headers = {"Accept": "application/json", "User-Agent": "TailPulse-Solana/1.0"}
        if pro_key:
            headers["x-cg-pro-api-key"] = pro_key
        else:
            headers["x-cg-demo-api-key"] = demo_key

        req = urllib.request.Request(upstream_url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = resp.read()
                self.send_response(resp.status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Cache-Control", "public, max-age=60")
                self.end_headers()
                self.wfile.write(data)
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", errors="replace")
            self.send_response(e.code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            self.wfile.write(body.encode("utf-8"))
        except Exception as exc:
            self.send_json(502, {"error": str(exc)})

    def send_json(self, status, payload):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


if __name__ == "__main__":
    load_dotenv()
    mode = "CoinGecko Pro Proxy" if os.environ.get("COINGECKO_PRO_API_KEY") else (
        "CoinGecko Demo Proxy" if os.environ.get("COINGECKO_DEMO_API_KEY") else "Public Onchain Fallback"
    )
    print(f"TailPulse Solana running at http://127.0.0.1:{PORT}  [{mode}]")
    with socketserver.TCPServer(("127.0.0.1", PORT), TailPulseHandler) as httpd:
        httpd.serve_forever()
