# TailPulse Solana — Long-Tail Liquidity Forensics, Wallet X-Ray & Media Card Studio

> Built from scratch during **Long Tail: A Solana Hackathon** (Dec 1–15, 2026) for the **Analytics, Data & Media with CoinGecko Data** track.

**TailPulse Solana** helps Solana traders, researchers, and crypto media creators separate genuine long-tail token demand from thin-book FDV traps — combining live **CoinGecko Onchain Solana API** forensics, direct **Solana Mainnet RPC** wallet scanning (Phantom / Solflare read-only), and a **1-click `1200×675` HD PNG Media Card Studio** for instant publishing on X, Substack, and Telegram.

* **Live Demo:** `https://tailpulse-solana.pages.dev/` *(update with your deployed Cloudflare Pages URL)*
* **Demo Video (≤ 3 min):** `https://youtu.be/...` *(update with your public YouTube/Loom/X demo URL)*

---

## Screenshots

| Live Solana Long-Tail Radar | Token Forensics & Live OHLCV | 1-Click 1200×675 Media Card Studio |
| :---: | :---: | :---: |
| ![Long-Tail Radar](screenshots/01_radar.png) | ![Token Forensics](screenshots/02_forensics.png) | ![Media Card Studio](screenshots/03_media_card.png) |

---

## What Makes TailPulse Solana Useful & Original

1. **5-Factor TailPulse Composite Score (0–100):** Goes far beyond basic price tickers by quantifying:
   - **Liquidity / FDV Depth (30 pts):** Exposes inflated FDVs backed by paper-thin DEX reserves.
   - **Organic Crowd vs. Bot Churn (25 pts):** Computes `24h Txns / Unique Traders` to distinguish broad community interest (`1.5–4.5x`) from repetitive wash-volume loops (`15x+`).
   - **Buyer Conviction Balance (20 pts):** Tracks `Unique Buyers / (Buyers + Sellers)` over 24h.
   - **Absolute Pool Reserve Scale (15 pts)** + **Pool Age Maturity (10 pts)**.
2. **Constant-Product Slippage Reality Check:** Simulates single-pool execution impact for `$500`, `$2,500`, `$10,000`, or any custom USD order against live DEX reserves.
3. **Solana Wallet Long-Tail X-Ray:** Connects **Phantom** or **Solflare** (read-only — never requests signatures) or scans any Base58 Solana wallet via Mainnet RPC (`SPL Token` + `Token-2022`), then batch-prices every holding with CoinGecko to reveal **Long-Tail Exposure %** and **Thin-Liquidity Risk Flags**.
4. **Publication-Ready `1200×675` Media Card Studio:** Converts any inspected Solana pool or scanned Solana wallet into a downloadable HD PNG infographic (complete with live OHLCV sparkline, score gauge, forensic metrics, UTC timestamp, and mandatory CoinGecko API attribution) plus an auto-formatted X research caption.

---

## How CoinGecko API Is Used

TailPulse Solana uses CoinGecko data as the core analytical engine across **6 live endpoints** (with **60-second response caching** on both the Cloudflare Edge proxy and browser client):

| Feature | CoinGecko API Endpoint | Purpose |
| :--- | :--- | :--- |
| **SOL Spot Benchmark** | `GET /api/v3/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true` | Live SOL USD spot price & 24h change for hero KPI & wallet SOL valuation |
| **Long-Tail Radar** | `GET /api/v3/onchain/networks/solana/trending_pools?include=base_token,quote_token,dex` | Live trending Solana long-tail pools, reserves, FDV, volume, and trader counts |
| **New Launches Feed** | `GET /api/v3/onchain/networks/solana/new_pools?include=base_token,quote_token,dex` | Newly launched Solana DEX pools across Raydium, PumpSwap, Meteora, and Orca |
| **Top Pools Feed** | `GET /api/v3/onchain/networks/solana/pools?include=base_token,quote_token,dex` | Deepest active Solana DEX liquidity pools |
| **Token / Mint Search** | `GET /api/v3/onchain/search/pools?query={q}&network=solana&include=base_token,quote_token,dex` | Direct lookup by token symbol or SPL mint address |
| **Live Candlestick Chart** | `GET /api/v3/onchain/networks/solana/pools/{address}/ohlcv/{timeframe}` | Real-time `15m`, `1h`, and `1d` OHLCV candles for chart + Media Card sparkline |
| **Wallet Batch Valuation** | `GET /api/v3/onchain/networks/solana/tokens/multi/{mints}` | Batch-valuing up to 30 SPL / Token-2022 mints discovered from Solana Mainnet RPC |

### Security & Attribution
* **Zero Leaked Keys:** Production deployments route `/api/cg/*` through the included **Cloudflare Pages Function** (`functions/api/cg/[[path]].js`), which reads `COINGECKO_PRO_API_KEY` securely from server environment variables and enforces an endpoint allowlist.
* **Out-of-the-Box Testing:** Judges running locally without an `.env` file can either enter a key in **API Mode** (`sessionStorage` only) or run immediately via automatic public CoinGecko Onchain API fallback.
* **CoinGecko Attribution:** Every screen, footer, exported `1200×675` PNG Media Card, and generated social caption displays clear attribution linking to [https://www.coingecko.com/en/api](https://www.coingecko.com/en/api).

---

## How Solana Is Used

1. **Direct Phantom & Solflare Wallet Connection:** Native browser provider integration (`window.phantom.solana`, `window.solana`, `window.solflare`) in strict read-only mode to inspect your live Solana holdings.
2. **Direct Solana Mainnet JSON-RPC Scanning:** Calls `getBalance` and `getTokenAccountsByOwner` (`encoding: "jsonParsed"`) for **both** standard SPL Token (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`) and Token-2022 (`TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`) accounts on any public Base58 Solana address via the read-only `/api/sol-rpc` Edge Function proxy.
3. **Solana-Native Long-Tail DEX Analytics:** Dedicated forensics across Solana DEX venues (Raydium, PumpSwap, Orca, Meteora, LaunchLab) with 1-click verification links to **Solscan** (`solscan.io/token/<mint>`) and **Jupiter** (`jup.ag/swap/USDC-<mint>`).

---

## Local Setup & Running Instructions

Zero Node/npm build step required — runs with standard Python 3 (or any static web server):

```bash
# 1. Clone the repository
git clone https://github.com/<your-username>/tailpulse-solana.git
cd tailpulse-solana

# 2. (Optional) Configure your CoinGecko Analyst/Pro or Demo API key
cp .env.example .env
# Edit .env and set COINGECKO_PRO_API_KEY=CG-your-key-here

# 3. Start the local dev server + /api/cg proxy
python dev_server.py

# 4. Open in browser
# http://127.0.0.1:8080
```

### Deploying to Cloudflare Pages (Free Tier)
1. Push this repository to GitHub (`.gitignore` excludes `.env`).
2. Create a new **Cloudflare Pages** project connected to your repo (Build command: *leave blank*, Build output directory: `/`).
3. Add `COINGECKO_PRO_API_KEY` under **Settings → Environment Variables** (Secret) — Cloudflare automatically activates `functions/api/cg/[[path]].js`!

---

## Built During Long Tail Hackathon
All code, forensic scoring logic, canvas OHLCV renderer, Solana RPC SPL/Token-2022 scanner, Cloudflare Pages proxy, and `1200×675` HD Media Card generator were written fresh starting **December 3, 2026** for the Long Tail Solana Hackathon.

---

*Data powered by [CoinGecko API](https://www.coingecko.com/en/api). Informational analytics only; not financial advice.*
