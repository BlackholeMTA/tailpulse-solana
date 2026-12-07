/* TailPulse Solana — Live CoinGecko Onchain API + Solana RPC + HD Media Card Studio */
(() => {
  "use strict";

  const CACHE_TTL_MS = 60_000;
  const SOL_MINT = "So11111111111111111111111111111111111111112";
  const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
  const SPL_TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
  const PUBLIC_FALLBACK_RPCS = [
    "https://api.mainnet-beta.solana.com",
    "https://solana-rpc.publicnode.com"
  ];

  const state = {
    feed: "trending_pools",
    pools: [],
    filteredPools: [],
    selectedPool: null,
    selectedOhlcv: [],
    selectedTimeframe: "minute:15",
    solPriceUsd: null,
    solChange24h: null,
    connectedWallet: null,
    walletReport: null,
    mediaMode: "pool", // "pool" | "wallet"
    proxyStatus: "unknown", // "unknown" | "available" | "unavailable"
    telemetry: [],
    cache: new Map(),
    config: loadConfig()
  };

  function loadConfig() {
    try {
      const raw = sessionStorage.getItem("tailpulse_cg_cfg");
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          tier: parsed.tier || "auto",
          apiKey: parsed.apiKey || "",
          solRpc: parsed.solRpc || "https://api.mainnet-beta.solana.com"
        };
      }
    } catch (_) {}
    return { tier: "auto", apiKey: "", solRpc: "https://api.mainnet-beta.solana.com" };
  }

  function saveConfig(cfg) {
    state.config = cfg;
    try {
      sessionStorage.setItem("tailpulse_cg_cfg", JSON.stringify(cfg));
    } catch (_) {}
    state.proxyStatus = "unknown";
    updateApiModeBadge();
  }

  /* ================= Utilities ================= */
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function showToast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), 3000);
  }

  function num(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  function fmtUsd(v, compact = true) {
    const n = num(v);
    if (n === 0) return "$0";
    if (compact) {
      if (Math.abs(n) >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
      if (Math.abs(n) >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
      if (Math.abs(n) >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
    }
    if (Math.abs(n) >= 1) return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (Math.abs(n) >= 0.01) return "$" + n.toFixed(4);
    if (Math.abs(n) >= 0.0001) return "$" + n.toFixed(6);
    return "$" + n.toExponential(2);
  }

  function fmtPrice(v) {
    const n = num(v);
    if (n <= 0) return "$0.00";
    if (n >= 100) return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (n >= 1) return "$" + n.toFixed(4);
    if (n >= 0.01) return "$" + n.toFixed(5);
    if (n >= 0.00001) return "$" + n.toFixed(7);
    return "$" + n.toExponential(3);
  }

  function fmtPct(v, signed = true) {
    const n = num(v);
    const prefix = signed && n > 0 ? "+" : "";
    return prefix + n.toFixed(2) + "%";
  }

  function shortAddr(addr) {
    if (!addr || addr.length < 12) return addr || "—";
    return addr.slice(0, 6) + "..." + addr.slice(-4);
  }

  function ageLabel(iso) {
    if (!iso) return "Unknown";
    const diffMs = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(diffMs) || diffMs < 0) return "<1h";
    const hrs = diffMs / 3_600_000;
    if (hrs < 24) return Math.max(1, Math.round(hrs)) + "h";
    const days = hrs / 24;
    if (days < 60) return Math.round(days) + "d";
    return (days / 30).toFixed(1) + "mo";
  }

  function ageHours(iso) {
    if (!iso) return 720;
    const diffMs = Date.now() - new Date(iso).getTime();
    return Number.isFinite(diffMs) && diffMs > 0 ? diffMs / 3_600_000 : 1;
  }

  function escapeHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* ================= Telemetry & CoinGecko API Client ================= */
  function logTelemetry(source, path, status, ms, cached) {
    state.telemetry.unshift({
      ts: new Date().toISOString().slice(11, 19) + "Z",
      source,
      path,
      status,
      ms: Math.round(ms),
      cached
    });
    if (state.telemetry.length > 35) state.telemetry.pop();
    renderTelemetry();
  }

  function renderTelemetry() {
    const box = $("#telemetryList");
    if (!box) return;
    if (!state.telemetry.length) {
      box.innerHTML = `<div class="muted-xs">No API requests logged yet.</div>`;
      return;
    }
    box.innerHTML = state.telemetry.map((t) => {
      const ok = t.status >= 200 && t.status < 300;
      return `
        <div class="tel-item">
          <div class="tel-top">
            <span class="${ok ? "pos" : "neg"}">${escapeHtml(t.source)} &bull; HTTP ${t.status}</span>
            <span class="muted-xs">${t.cached ? "CACHE 60s" : t.ms + " ms"} &bull; ${t.ts}</span>
          </div>
          <div class="tel-path">${escapeHtml(t.path)}</div>
        </div>`;
    }).join("");
  }

  function updateApiModeBadge() {
    const label = $("#apiModeLabel");
    const dot = $("#apiModeDot");
    if (!label || !dot) return;
    if (state.config.tier === "pro" && state.config.apiKey) {
      label.textContent = "CoinGecko Pro Key";
      dot.style.background = "#8dc647";
    } else if (state.config.tier === "demo" && state.config.apiKey) {
      label.textContent = "CoinGecko Demo Key";
      dot.style.background = "#38bdf8";
    } else if (state.proxyStatus === "available") {
      label.textContent = "Edge Pro Proxy";
      dot.style.background = "#14f195";
    } else {
      label.textContent = "CoinGecko Onchain";
      dot.style.background = "#8dc647";
    }
  }

  async function cachedJson(cacheKey, fetcher, sourceLabel, displayPath) {
    const hit = state.cache.get(cacheKey);
    if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
      logTelemetry(sourceLabel, displayPath, 200, 0, true);
      return hit.data;
    }
    const t0 = performance.now();
    const res = await fetcher();
    const ms = performance.now() - t0;
    logTelemetry(sourceLabel, displayPath, res.status, ms, false);
    if (!res.ok) {
      throw new Error(`${sourceLabel} HTTP ${res.status}`);
    }
    const data = await res.json();
    state.cache.set(cacheKey, { ts: Date.now(), data });
    return data;
  }

  /**
   * Fetch CoinGecko Onchain endpoint (e.g. "/networks/solana/trending_pools?include=base_token,quote_token,dex").
   * Priority:
   * 1. Direct Pro API key if user configured in local session
   * 2. Cloudflare Pages / local Python proxy at /api/cg/onchain/... (uses server secret COINGECKO_PRO_API_KEY)
   * 3. CoinGecko's public Onchain DEX API (api.geckoterminal.com/api/v2/...) — exact identical JSON:API schema
   */
  async function cgOnchainFetch(subPath) {
    const clean = subPath.startsWith("/") ? subPath : "/" + subPath;
    const cacheKey = `onchain:${state.config.tier}:${clean}`;

    // 1. User-supplied CoinGecko Pro/Analyst API key in local sessionStorage
    if (state.config.tier === "pro" && state.config.apiKey) {
      const url = `https://pro-api.coingecko.com/api/v3/onchain${clean}`;
      return cachedJson(
        cacheKey,
        () => fetch(url, { headers: { "x-cg-pro-api-key": state.config.apiKey, Accept: "application/json" } }),
        "CoinGecko Pro API",
        `/api/v3/onchain${clean}`
      );
    }

    // 2. Server-side Cloudflare Pages Function / dev_server.py proxy
    if (state.config.tier === "auto" && state.proxyStatus !== "unavailable") {
      try {
        const proxyUrl = `/api/cg/onchain${clean}`;
        const data = await cachedJson(
          `proxy:${clean}`,
          async () => {
            const r = await fetch(proxyUrl, { headers: { Accept: "application/json" } });
            const ct = r.headers.get("content-type") || "";
            if (!r.ok || !ct.includes("application/json")) {
              state.proxyStatus = "unavailable";
              throw new Error("Proxy unavailable");
            }
            state.proxyStatus = "available";
            updateApiModeBadge();
            return r;
          },
          "CoinGecko Edge Proxy",
          `/api/cg/onchain${clean}`
        );
        return data;
      } catch (_) {
        state.proxyStatus = "unavailable";
        updateApiModeBadge();
      }
    }

    // 3. Public CoinGecko Onchain (GeckoTerminal v2) fallback with exact same JSON:API schema
    const publicUrl = `https://api.geckoterminal.com/api/v2${clean}`;
    return cachedJson(
      `pub:${clean}`,
      () => fetch(publicUrl, { headers: { Accept: "application/json" } }),
      "CoinGecko Onchain API",
      `/onchain${clean}`
    );
  }

  async function fetchSolSpotPrice() {
    try {
      const cacheKey = "sol:spot";
      let data;
      if (state.config.tier === "pro" && state.config.apiKey) {
        data = await cachedJson(
          cacheKey,
          () => fetch("https://pro-api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true", {
            headers: { "x-cg-pro-api-key": state.config.apiKey }
          }),
          "CoinGecko Pro API",
          "/api/v3/simple/price?ids=solana"
        );
      } else if (state.proxyStatus === "available") {
        data = await cachedJson(
          cacheKey,
          () => fetch("/api/cg/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true"),
          "CoinGecko Edge Proxy",
          "/api/cg/simple/price?ids=solana"
        );
      } else {
        const headers = state.config.tier === "demo" && state.config.apiKey
          ? { "x-cg-demo-api-key": state.config.apiKey }
          : {};
        data = await cachedJson(
          cacheKey,
          () => fetch("https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true", { headers }),
          "CoinGecko Market API",
          "/api/v3/simple/price?ids=solana"
        );
      }
      if (data && data.solana) {
        state.solPriceUsd = num(data.solana.usd);
        state.solChange24h = num(data.solana.usd_24h_change);
        $("#kpiSolPrice").textContent = fmtPrice(state.solPriceUsd);
        const ch = $("#kpiSolChange");
        ch.textContent = `24h: ${fmtPct(state.solChange24h)} • Live CoinGecko Spot`;
        ch.className = "kpi-meta " + (state.solChange24h >= 0 ? "pos" : "neg");
        return;
      }
    } catch (_) {
      // Fallback: derive SOL price via onchain Wrapped SOL token endpoint
      try {
        const wsol = await cgOnchainFetch(`/networks/solana/tokens/${SOL_MINT}`);
        const p = num(wsol?.data?.attributes?.price_usd);
        if (p > 0) {
          state.solPriceUsd = p;
          $("#kpiSolPrice").textContent = fmtPrice(p);
          $("#kpiSolChange").textContent = "Derived from CoinGecko Solana Onchain";
        }
      } catch (_) {}
    }
  }

  /* ================= Pool Normalization & Forensics Scoring ================= */
  function normalizePools(payload) {
    const includedMap = new Map();
    for (const inc of payload?.included || []) {
      includedMap.set(`${inc.type}:${inc.id}`, inc.attributes || {});
    }

    return (payload?.data || []).map((item) => {
      const a = item.attributes || {};
      const rel = item.relationships || {};
      const baseId = rel.base_token?.data?.id || "";
      const dexId = rel.dex?.data?.id || "solana-dex";
      const baseMeta = includedMap.get(`token:${baseId}`) || {};
      const dexMeta = includedMap.get(`dex:${dexId}`) || {};

      const baseMint = baseMeta.address || (baseId.startsWith("solana_") ? baseId.slice(7) : "");
      const reserveUsd = num(a.reserve_in_usd);
      const fdvUsd = num(a.fdv_usd) || num(a.market_cap_usd);
      const vol24 = num(a.volume_usd?.h24);
      const vol1h = num(a.volume_usd?.h1);
      const ch5m = num(a.price_change_percentage?.m5);
      const ch1h = num(a.price_change_percentage?.h1);
      const ch24 = num(a.price_change_percentage?.h24);

      const tx24 = a.transactions?.h24 || {};
      const buys24 = num(tx24.buys);
      const sells24 = num(tx24.sells);
      const totalTx24 = buys24 + sells24;
      const buyers24 = num(tx24.buyers);
      const sellers24 = num(tx24.sellers);
      const uniqueTraders24 = num(tx24.unique_traders) || Math.max(buyers24, sellers24, 1);

      const liqFdvPct = fdvUsd > 0 ? (reserveUsd / fdvUsd) * 100 : 0;
      const txPerTrader = uniqueTraders24 > 0 ? totalTx24 / uniqueTraders24 : 0;
      const buyerPressurePct = (buyers24 + sellers24) > 0 ? (buyers24 / (buyers24 + sellers24)) * 100 : 50;
      const volToLiq = reserveUsd > 0 ? vol24 / reserveUsd : 0;
      const hrs = ageHours(a.pool_created_at);

      const forensics = computeTailPulseScore({
        reserveUsd, fdvUsd, liqFdvPct, txPerTrader, buyerPressurePct, uniqueTraders24, hrs
      });

      return {
        id: item.id,
        poolAddress: a.address || "",
        name: a.name || baseMeta.symbol || "Unknown Pool",
        symbol: baseMeta.symbol || (a.name ? a.name.split("/")[0].trim() : "TOKEN"),
        tokenName: baseMeta.name || a.name || "Solana Token",
        imageUrl: baseMeta.image_url || "",
        coingeckoId: baseMeta.coingecko_coin_id || null,
        baseMint,
        dexId,
        dexName: dexMeta.name || dexId,
        priceUsd: num(a.base_token_price_usd),
        reserveUsd,
        fdvUsd,
        vol24,
        vol1h,
        ch5m,
        ch1h,
        ch24,
        buys24,
        sells24,
        totalTx24,
        buyers24,
        sellers24,
        uniqueTraders24,
        liqFdvPct,
        txPerTrader,
        buyerPressurePct,
        volToLiq,
        createdAt: a.pool_created_at,
        ageStr: ageLabel(a.pool_created_at),
        ageHrs: hrs,
        score: forensics.total,
        verdict: forensics.verdict,
        verdictNote: forensics.note,
        factors: forensics.factors
      };
    });
  }

  function computeTailPulseScore(m) {
    // 1. Liquidity / FDV Depth (30 pts): 10%+ = 30 pts, 5% = 22 pts, 1% = 8 pts
    const fDepth = Math.min(30, Math.round(Math.min(m.liqFdvPct, 15) * 2.0 + (m.liqFdvPct >= 5 ? 6 : 0)));

    // 2. Organic Trader Breadth / Low Bot Churn (25 pts)
    // Healthy organic tokens show 1.5 - 4.5 txns per unique trader; >15 indicates heavy bot/wash churn
    let fOrganic = 12;
    if (m.uniqueTraders24 < 25) {
      fOrganic = 6;
    } else if (m.txPerTrader <= 4.0) {
      fOrganic = 25;
    } else if (m.txPerTrader <= 8.0) {
      fOrganic = 20;
    } else if (m.txPerTrader <= 15.0) {
      fOrganic = 13;
    } else {
      fOrganic = 6;
    }

    // 3. Buyer / Seller Participation Balance (20 pts)
    // Extreme imbalance (<30% buyers = exit dump; 45-62% = healthy two-way demand)
    let fBalance = 12;
    if (m.buyerPressurePct >= 46 && m.buyerPressurePct <= 64) fBalance = 20;
    else if (m.buyerPressurePct >= 38 && m.buyerPressurePct <= 72) fBalance = 14;
    else fBalance = 7;

    // 4. Absolute Liquidity Scale (15 pts)
    let fScale = 3;
    if (m.reserveUsd >= 1_000_000) fScale = 15;
    else if (m.reserveUsd >= 250_000) fScale = 13;
    else if (m.reserveUsd >= 100_000) fScale = 10;
    else if (m.reserveUsd >= 35_000) fScale = 7;

    // 5. Pool Maturity / Age (10 pts)
    let fAge = 2;
    if (m.hrs >= 24 * 30) fAge = 10;
    else if (m.hrs >= 24 * 7) fAge = 8;
    else if (m.hrs >= 24) fAge = 5;

    const total = Math.max(5, Math.min(99, fDepth + fOrganic + fBalance + fScale + fAge));
    let verdict = "Thin-Book Caution";
    let note = "Low liquidity relative to FDV or concentrated bot churn — size cautiously.";
    if (total >= 75) {
      verdict = "Institutional-Grade Depth";
      note = "Strong liquidity-to-FDV ratio backed by broad organic Solana trader participation.";
    } else if (total >= 55) {
      verdict = "Healthy Active Long-Tail";
      note = "Solid active pool with workable execution depth; check slippage on larger entries.";
    } else if (total >= 40) {
      verdict = "Speculative / Watchlist";
      note = "Elevated volatility or young pool lifecycle — monitor liquidity depth and churn.";
    }

    return {
      total,
      verdict,
      note,
      factors: [
        {
          name: "Liquidity / FDV Depth",
          pts: fDepth, max: 30,
          detail: `${m.liqFdvPct.toFixed(2)}% of FDV backed by live pool reserve (${fmtUsd(m.reserveUsd)} / ${fmtUsd(m.fdvUsd)})`
        },
        {
          name: "Organic Crowd vs Bot Churn",
          pts: fOrganic, max: 25,
          detail: `${m.txPerTrader.toFixed(1)} txns/unique trader across ${m.uniqueTraders24.toLocaleString()} traders (24h)`
        },
        {
          name: "Buyer Conviction Balance",
          pts: fBalance, max: 20,
          detail: `${m.buyerPressurePct.toFixed(1)}% unique buyers vs ${(100 - m.buyerPressurePct).toFixed(1)}% sellers`
        },
        {
          name: "Absolute Pool Reserve",
          pts: fScale, max: 15,
          detail: `Live pool reserve: ${fmtUsd(m.reserveUsd)} (est. $2.5k impact: ${estimateSlippagePct(2500, m.reserveUsd).toFixed(2)}%)`
        },
        {
          name: "Pool Age & Maturity",
          pts: fAge, max: 10,
          detail: `Pool live for ${ageLabel(new Date(Date.now() - m.hrs * 3600000).toISOString())}`
        }
      ]
    };
  }

  function estimateSlippagePct(tradeUsd, reserveUsd) {
    if (reserveUsd <= 0) return 99.9;
    // Constant-product single-pool approximation: half of reserve is quote side
    const quoteReserve = reserveUsd / 2;
    return (tradeUsd / (quoteReserve + tradeUsd)) * 100;
  }

  /* ================= Tab 1: Radar ================= */
  async function loadRadar(feed = state.feed) {
    state.feed = feed;
    const status = $("#radarStatus");
    const tbody = $("#radarTableBody");
    status.classList.add("hidden");
    tbody.innerHTML = `<tr><td colspan="9" class="loading-cell">Fetching live Solana pools from CoinGecko API...</td></tr>`;

    try {
      const payload = await cgOnchainFetch(`/networks/solana/${feed}?include=base_token,quote_token,dex`);
      state.pools = normalizePools(payload);
      populateDexFilter(state.pools);
      applyRadarFilters();
      updateHeroKpis(state.pools);

      if (!state.selectedPool && state.pools.length) {
        selectPool(state.pools[0], false);
      }
    } catch (err) {
      status.textContent = `Could not reach CoinGecko Onchain API (${err.message}). If rate-limited, wait 15s and click Refresh or add your CoinGecko Analyst API key under API Mode.`;
      status.className = "status-banner warn";
      status.classList.remove("hidden");
      tbody.innerHTML = `<tr><td colspan="9" class="loading-cell">Live feed temporarily unavailable. Click Refresh to retry.</td></tr>`;
    }
  }

  function populateDexFilter(pools) {
    const sel = $("#filterDex");
    const current = sel.value;
    const dexes = Array.from(new Set(pools.map((p) => p.dexName))).sort();
    sel.innerHTML = `<option value="all">All Solana DEXes (${dexes.length})</option>` +
      dexes.map((d) => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join("");
    if (dexes.includes(current)) sel.value = current;
  }

  function applyRadarFilters() {
    const dex = $("#filterDex").value;
    const sortBy = $("#filterSort").value;
    let list = [...state.pools];
    if (dex !== "all") list = list.filter((p) => p.dexName === dex);

    list.sort((a, b) => {
      if (sortBy === "volume") return b.vol24 - a.vol24;
      if (sortBy === "liquidity") return b.reserveUsd - a.reserveUsd;
      if (sortBy === "change") return b.ch24 - a.ch24;
      if (sortBy === "buyers") return b.buyerPressurePct - a.buyerPressurePct;
      return b.score - a.score;
    });

    state.filteredPools = list;
    renderRadarTable(list);
  }

  function updateHeroKpis(pools) {
    $("#kpiPoolCount").textContent = String(pools.length);
    const totalVol = pools.reduce((s, p) => s + p.vol24, 0);
    $("#kpiTotalVol").textContent = `${fmtUsd(totalVol)} 24h DEX volume across feed`;

    const liqs = pools.map((p) => p.liqFdvPct).filter((v) => v > 0).sort((a, b) => a - b);
    const medLiq = liqs.length ? liqs[Math.floor(liqs.length / 2)] : 0;
    $("#kpiMedLiqFdv").textContent = medLiq.toFixed(2) + "%";

    const churns = pools.map((p) => p.txPerTrader).filter((v) => v > 0).sort((a, b) => a - b);
    const medChurn = churns.length ? churns[Math.floor(churns.length / 2)] : 0;
    $("#kpiOrganicSignal").textContent = medChurn.toFixed(1) + "x";
  }

  function scoreBadgeClass(score) {
    if (score >= 70) return "badge-hi";
    if (score >= 48) return "badge-mid";
    return "badge-low";
  }

  function renderRadarTable(list) {
    const tbody = $("#radarTableBody");
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="9" class="loading-cell">No pools match this filter.</td></tr>`;
      return;
    }

    tbody.innerHTML = list.map((p) => {
      const churnClass = p.txPerTrader <= 5 ? "pos" : p.txPerTrader <= 12 ? "warn-txt" : "neg";
      const churnTag = p.txPerTrader <= 5 ? "Organic" : p.txPerTrader <= 12 ? "Active" : "Bot Churn";
      const avatar = p.imageUrl
        ? `<img class="pool-icon" src="${escapeHtml(p.imageUrl)}" alt="" loading="lazy" onerror="this.style.display='none'" />`
        : `<span class="pool-icon">${escapeHtml(p.symbol.slice(0, 2).toUpperCase())}</span>`;

      return `
        <tr data-pool-id="${escapeHtml(p.id)}">
          <td>
            <div class="pool-cell">
              ${avatar}
              <div>
                <div class="pool-name">${escapeHtml(p.name)}</div>
                <div class="pool-sub">${escapeHtml(p.dexName)} &bull; Age ${escapeHtml(p.ageStr)}</div>
              </div>
            </div>
          </td>
          <td class="right num">${fmtPrice(p.priceUsd)}</td>
          <td class="right num ${p.ch24 >= 0 ? "pos" : "neg"}">${fmtPct(p.ch24)}</td>
          <td class="right num">
            <div>${fmtUsd(p.reserveUsd)}</div>
            <div class="pool-sub">${p.liqFdvPct.toFixed(1)}% of ${fmtUsd(p.fdvUsd)}</div>
          </td>
          <td class="right num">${fmtUsd(p.vol24)}</td>
          <td class="right num">
            <div class="${churnClass}">${p.txPerTrader.toFixed(1)}x</div>
            <div class="pool-sub">${churnTag} (${p.uniqueTraders24.toLocaleString()})</div>
          </td>
          <td class="right num">
            <div class="${p.buyerPressurePct >= 50 ? "pos" : "neg"}">${p.buyerPressurePct.toFixed(1)}%</div>
            <div class="pool-sub">${p.buyers24.toLocaleString()}B / ${p.sellers24.toLocaleString()}S</div>
          </td>
          <td class="center"><span class="badge ${scoreBadgeClass(p.score)} num">${p.score}/100</span></td>
          <td class="right">
            <button class="btn-inline btn-inspect-row" data-pool-id="${escapeHtml(p.id)}" type="button">Forensics</button>
          </td>
        </tr>`;
    }).join("");
  }

  /* ================= Global Search (Symbol or SPL Mint) ================= */
  async function searchSolanaToken(query) {
    const q = (query || "").trim();
    if (!q) return;
    showToast(`Searching Solana onchain pools for "${q}"...`);
    try {
      const payload = await cgOnchainFetch(`/search/pools?query=${encodeURIComponent(q)}&network=solana&include=base_token,quote_token,dex`);
      const pools = normalizePools(payload);
      if (!pools.length) {
        showToast("No active Solana pools found for that query.");
        return;
      }
      // Pick the deepest / highest-volume matching pool
      pools.sort((a, b) => b.reserveUsd - a.reserveUsd);
      selectPool(pools[0], true);
    } catch (err) {
      showToast("Search error: " + err.message);
    }
  }

  /* ================= Tab 2: Forensics & OHLCV ================= */
  async function selectPool(pool, switchTab = true) {
    state.selectedPool = pool;
    state.mediaMode = "pool";
    $("#forensicsEmpty").classList.add("hidden");
    $("#forensicsContent").classList.remove("hidden");

    const av = $("#fAvatar");
    av.innerHTML = pool.imageUrl
      ? `<img src="${escapeHtml(pool.imageUrl)}" alt="${escapeHtml(pool.symbol)}" onerror="this.remove()" />`
      : escapeHtml(pool.symbol.slice(0, 3).toUpperCase());

    $("#fName").textContent = pool.name;
    $("#fDex").textContent = pool.dexName;
    $("#fAge").textContent = `Pool Age: ${pool.ageStr}`;
    $("#fMintShort").textContent = `Mint: ${shortAddr(pool.baseMint || pool.poolAddress)}`;
    $("#linkSolscan").href = pool.baseMint
      ? `https://solscan.io/token/${pool.baseMint}`
      : `https://solscan.io/account/${pool.poolAddress}`;
    $("#linkJupiter").href = pool.baseMint
      ? `https://jup.ag/swap/USDC-${pool.baseMint}`
      : `https://jup.ag/`;
    $("#linkGecko").href = `https://www.geckoterminal.com/solana/pools/${pool.poolAddress}`;

    $("#fPrice").textContent = fmtPrice(pool.priceUsd);
    $("#fChanges").innerHTML =
      `5m: <span class="${pool.ch5m >= 0 ? "pos" : "neg"}">${fmtPct(pool.ch5m)}</span> &bull; ` +
      `1h: <span class="${pool.ch1h >= 0 ? "pos" : "neg"}">${fmtPct(pool.ch1h)}</span> &bull; ` +
      `24h: <span class="${pool.ch24 >= 0 ? "pos" : "neg"}">${fmtPct(pool.ch24)}</span>`;

    // Score panel
    $("#fVerdict").textContent = pool.verdict;
    $("#fVerdictNote").textContent = pool.verdictNote;
    $("#fScoreNum").textContent = String(pool.score);
    const ring = $("#fScoreRing");
    ring.style.borderColor = pool.score >= 70 ? "#14f195" : pool.score >= 48 ? "#f59e0b" : "#ef4444";

    $("#fFactorList").innerHTML = pool.factors.map((f) => {
      const pct = Math.round((f.pts / f.max) * 100);
      return `
        <div class="factor-row">
          <div class="factor-head">
            <span>${escapeHtml(f.name)}</span>
            <span class="num">${f.pts}/${f.max}</span>
          </div>
          <div class="factor-bar"><div class="factor-fill" style="width:${pct}%"></div></div>
          <div class="factor-sub">${escapeHtml(f.detail)}</div>
        </div>`;
    }).join("");

    // Orderflow KV grid
    $("#fOrderflowGrid").innerHTML = [
      ["Pool Reserve (Liquidity)", fmtUsd(pool.reserveUsd)],
      ["Fully Diluted Valuation", fmtUsd(pool.fdvUsd)],
      ["24h Volume / Reserve", pool.volToLiq.toFixed(2) + "x turnover"],
      ["Unique Traders (24h)", pool.uniqueTraders24.toLocaleString()],
      ["24h Buys / Sells", `${pool.buys24.toLocaleString()} / ${pool.sells24.toLocaleString()}`],
      ["Txns per Unique Trader", pool.txPerTrader.toFixed(2) + "x"]
    ].map(([k, v]) => `<div class="kv-box"><small>${k}</small><strong>${v}</strong></div>`).join("");

    updateSlippageCards();
    if (switchTab) activateTab("forensics");

    await loadPoolOhlcv(pool, state.selectedTimeframe);
    renderMediaCard();
  }

  function updateSlippageCards() {
    const pool = state.selectedPool;
    if (!pool) return;
    const amt = Math.max(10, num($("#slippageAmountInput").value) || 2500);
    const impact = estimateSlippagePct(amt, pool.reserveUsd);
    const execPrice = pool.priceUsd * (1 + impact / 100);
    const costUsd = amt * (impact / 100);
    const severity = impact < 1 ? "pos" : impact < 3.5 ? "warn-txt" : "neg";

    $("#slippageResults").innerHTML = `
      <div class="slip-box">
        <small>Est. Price Impact (${fmtUsd(amt, false)})</small>
        <strong class="${severity} num">${impact.toFixed(2)}%</strong>
      </div>
      <div class="slip-box">
        <small>Effective Execution Price</small>
        <strong class="num">${fmtPrice(execPrice)}</strong>
      </div>
      <div class="slip-box">
        <small>Implied Slippage Drag</small>
        <strong class="${severity} num">-${fmtUsd(costUsd, false)}</strong>
      </div>`;
  }

  async function loadPoolOhlcv(pool, tfKey = "minute:15") {
    state.selectedTimeframe = tfKey;
    const [unit, agg] = tfKey.split(":");
    const limit = unit === "day" ? 14 : 24;
    $("#chartSubtitle").textContent = `Loading live ${agg}${unit[0]} candles from CoinGecko Onchain OHLCV API...`;

    try {
      const payload = await cgOnchainFetch(
        `/networks/solana/pools/${pool.poolAddress}/ohlcv/${unit}?aggregate=${agg}&limit=${limit}`
      );
      const raw = payload?.data?.attributes?.ohlcv_list || [];
      // Sort ascending by timestamp
      state.selectedOhlcv = [...raw].sort((a, b) => a[0] - b[0]);
      $("#chartSubtitle").textContent = `${state.selectedOhlcv.length} live candles • CoinGecko Onchain OHLCV API`;
      drawOhlcvChart(state.selectedOhlcv);
    } catch (err) {
      state.selectedOhlcv = [];
      $("#chartSubtitle").textContent = `OHLCV unavailable for this pool (${err.message})`;
      drawOhlcvChart([]);
    }
  }

  function drawOhlcvChart(candles) {
    const canvas = $("#ohlcvCanvas");
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#070b12";
    ctx.fillRect(0, 0, W, H);

    if (!candles.length) {
      ctx.fillStyle = "#64748b";
      ctx.font = "600 15px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("No OHLCV candle data returned for this pool.", W / 2, H / 2);
      return;
    }

    const padL = 16, padR = 88, padT = 18, padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const priceH = plotH * 0.76;
    const volTop = padT + priceH + 10;
    const volH = plotH - priceH - 10;

    let minP = Infinity, maxP = -Infinity, maxV = 0;
    for (const c of candles) {
      if (c[3] < minP) minP = c[3];
      if (c[2] > maxP) maxP = c[2];
      if (c[5] > maxV) maxV = c[5];
    }
    if (maxP <= minP) { maxP = minP * 1.02 || 1; minP = minP * 0.98; }
    const yOf = (p) => padT + (1 - (p - minP) / (maxP - minP)) * priceH;

    // Gridlines + right price axis
    ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
    ctx.lineWidth = 1;
    ctx.fillStyle = "#94a3b8";
    ctx.font = "600 11px Consolas, monospace";
    ctx.textAlign = "left";
    for (let i = 0; i <= 4; i++) {
      const y = padT + (priceH / 4) * i;
      const pVal = maxP - ((maxP - minP) / 4) * i;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(W - padR, y);
      ctx.stroke();
      ctx.fillText(fmtPrice(pVal), W - padR + 8, y + 4);
    }

    const step = plotW / candles.length;
    const bodyW = Math.max(4, Math.min(18, step * 0.62));

    candles.forEach((c, idx) => {
      const [, o, h, l, cl, v] = c;
      const cx = padL + idx * step + step / 2;
      const up = cl >= o;
      const color = up ? "#14f195" : "#f87171";

      // Volume bar
      if (maxV > 0) {
        const vh = Math.max(2, (v / maxV) * volH);
        ctx.fillStyle = up ? "rgba(20, 241, 149, 0.24)" : "rgba(248, 113, 113, 0.24)";
        ctx.fillRect(cx - bodyW / 2, volTop + (volH - vh), bodyW, vh);
      }

      // Wick
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx, yOf(h));
      ctx.lineTo(cx, yOf(l));
      ctx.stroke();

      // Body
      const yO = yOf(o);
      const yC = yOf(cl);
      ctx.fillStyle = color;
      ctx.fillRect(cx - bodyW / 2, Math.min(yO, yC), bodyW, Math.max(2, Math.abs(yC - yO)));
    });

    // Bottom time labels
    ctx.fillStyle = "#64748b";
    ctx.font = "600 11px Segoe UI, sans-serif";
    ctx.textAlign = "center";
    [0, Math.floor(candles.length / 2), candles.length - 1].forEach((i) => {
      if (!candles[i]) return;
      const dt = new Date(candles[i][0] * 1000);
      const lbl = `${String(dt.getUTCHours()).padStart(2, "0")}:${String(dt.getUTCMinutes()).padStart(2, "0")} UTC`;
      ctx.fillText(lbl, padL + i * step + step / 2, H - 10);
    });
  }

  /* ================= Tab 3: Solana Wallet Connect & Mainnet RPC X-Ray ================= */
  async function connectSolanaWallet() {
    const provider = window.phantom?.solana || window.solana || window.solflare;
    if (!provider) {
      showToast("No Phantom or Solflare extension detected — paste any public Solana address in Wallet X-Ray!");
      activateTab("wallet");
      return;
    }
    try {
      const resp = await provider.connect();
      const pubkey = (resp?.publicKey || provider.publicKey)?.toString();
      if (!pubkey) throw new Error("No public key returned");
      state.connectedWallet = pubkey;
      $("#btnConnectWallet").textContent = `Connected: ${shortAddr(pubkey)}`;
      $("#walletAddressInput").value = pubkey;
      showToast(`Connected read-only: ${shortAddr(pubkey)}`);
      activateTab("wallet");
      await scanSolanaWallet(pubkey);
    } catch (err) {
      showToast("Wallet connection cancelled: " + (err?.message || "user rejected"));
    }
  }

  async function solanaRpcCall(method, params) {
    // Try our same-origin read-only /api/sol-rpc proxy first (bypasses browser Origin 403 on public RPCs)
    const endpoints = Array.from(new Set(["/api/sol-rpc", state.config.solRpc, ...PUBLIC_FALLBACK_RPCS].filter(Boolean)));
    let lastErr = null;
    for (const rpc of endpoints) {
      const t0 = performance.now();
      const label = rpc.startsWith("/") ? "same-origin proxy" : new URL(rpc).hostname;
      try {
        const res = await fetch(rpc, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
        });
        logTelemetry("Solana Mainnet RPC", `${method} (${label})`, res.status, performance.now() - t0, false);
        const ct = res.headers.get("content-type") || "";
        if (!res.ok || !ct.includes("application/json")) {
          lastErr = new Error(`RPC HTTP ${res.status}`);
          continue;
        }
        const json = await res.json();
        if (json.error) {
          lastErr = new Error(json.error.message || "RPC error");
          continue;
        }
        return json.result;
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error("All Solana RPC endpoints failed");
  }

  async function fetchSolanaOnchainBalances(addr) {
    // 1. If user explicitly configured a custom private Solana RPC (e.g. Helius/QuickNode), use JSON-RPC directly
    const isCustomRpc = state.config.solRpc && state.config.solRpc !== "https://api.mainnet-beta.solana.com";
    if (isCustomRpc) {
      const [balRes, spl1, spl2] = await Promise.all([
        solanaRpcCall("getBalance", [addr]),
        solanaRpcCall("getTokenAccountsByOwner", [addr, { programId: SPL_TOKEN_PROGRAM }, { encoding: "jsonParsed" }]),
        solanaRpcCall("getTokenAccountsByOwner", [addr, { programId: SPL_TOKEN_2022_PROGRAM }, { encoding: "jsonParsed" }]).catch(() => ({ value: [] }))
      ]);
      const mintMap = new Map();
      for (const acc of [...(spl1?.value || []), ...(spl2?.value || [])]) {
        const info = acc?.account?.data?.parsed?.info;
        const amt = num(info?.tokenAmount?.uiAmount);
        if (info?.mint && amt > 0) mintMap.set(info.mint, (mintMap.get(info.mint) || 0) + amt);
      }
      return { solBal: num(balRes?.value) / 1e9, mintMap, slot: balRes?.context?.slot || null };
    }

    // 2. Primary production path: Solana Onchain Balances via same-origin Worker proxy -> direct Jupiter Ultra fallback
    const balanceUrls = [
      { url: `/api/sol-balances/${addr}`, label: "Solana Balances Edge" },
      { url: `https://lite-api.jup.ag/ultra/v1/balances/${addr}`, label: "Jupiter Solana Balances" }
    ];
    let lastErr = null;
    for (const src of balanceUrls) {
      const t0 = performance.now();
      try {
        const res = await fetch(src.url, { headers: { Accept: "application/json" } });
        logTelemetry(src.label, `/balances/${shortAddr(addr)}`, res.status, performance.now() - t0, false);
        const ct = res.headers.get("content-type") || "";
        if (!res.ok || !ct.includes("application/json")) {
          lastErr = new Error(`HTTP ${res.status}`);
          continue;
        }
        const data = await res.json();
        const solBal = num(data?.SOL?.uiAmount);
        const slot = data?.SOL?.slot || null;
        const mintMap = new Map();
        for (const [k, v] of Object.entries(data || {})) {
          if (k === "SOL" || !v) continue;
          const amt = num(v.uiAmount);
          if (amt > 0) mintMap.set(k, amt);
        }
        return { solBal, mintMap, slot };
      } catch (e) {
        lastErr = e;
      }
    }

    // 3. Last-resort fallback: Solana JSON-RPC
    const [balRes, spl1] = await Promise.all([
      solanaRpcCall("getBalance", [addr]),
      solanaRpcCall("getTokenAccountsByOwner", [addr, { programId: SPL_TOKEN_PROGRAM }, { encoding: "jsonParsed" }])
    ]);
    const mintMap = new Map();
    for (const acc of spl1?.value || []) {
      const info = acc?.account?.data?.parsed?.info;
      const amt = num(info?.tokenAmount?.uiAmount);
      if (info?.mint && amt > 0) mintMap.set(info.mint, (mintMap.get(info.mint) || 0) + amt);
    }
    return { solBal: num(balRes?.value) / 1e9, mintMap, slot: balRes?.context?.slot || null };
  }

  async function scanSolanaWallet(address) {
    const addr = (address || "").trim();
    const status = $("#walletStatus");
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr)) {
      status.textContent = "Please enter a valid Base58 Solana wallet address (32–44 characters).";
      status.className = "status-banner err";
      status.classList.remove("hidden");
      return;
    }

    status.textContent = `Scanning Solana Mainnet holdings for ${shortAddr(addr)} and valuing SPL tokens via CoinGecko Onchain API...`;
    status.className = "status-banner";
    status.classList.remove("hidden");

    try {
      if (!state.solPriceUsd) await fetchSolSpotPrice();
      const { solBal, mintMap, slot } = await fetchSolanaOnchainBalances(addr);
      const solUsd = solBal * (state.solPriceUsd || 0);

      const mints = Array.from(mintMap.keys()).slice(0, 30);
      let tokenDetails = new Map();
      if (mints.length) {
        try {
          const cgTokens = await cgOnchainFetch(`/networks/solana/tokens/multi/${mints.join(",")}`);
          for (const t of cgTokens?.data || []) {
            const a = t.attributes || {};
            if (a.address) tokenDetails.set(a.address, a);
          }
        } catch (_) {}
      }

      const holdings = mints.map((mint) => {
        const amount = mintMap.get(mint);
        const meta = tokenDetails.get(mint) || {};
        const priceUsd = num(meta.price_usd);
        const valueUsd = amount * priceUsd;
        const fdvUsd = num(meta.fdv_usd);
        const reserveUsd = num(meta.total_reserve_in_usd);
        const vol24 = num(meta.volume_usd?.h24);
        const isBluechip = ["USDC", "USDT", "WSOL", "SOL", "JUP", "MSOL", "JITOSOL", "BONK"].includes((meta.symbol || "").toUpperCase());
        const thinRisk = !isBluechip && (reserveUsd < 50_000 || (fdvUsd > 0 && reserveUsd / fdvUsd < 0.02));
        return {
          mint,
          symbol: meta.symbol || shortAddr(mint),
          name: meta.name || "Unindexed SPL Token",
          imageUrl: meta.image_url || "",
          amount,
          priceUsd,
          valueUsd,
          fdvUsd,
          reserveUsd,
          vol24,
          isBluechip,
          thinRisk
        };
      }).sort((a, b) => b.valueUsd - a.valueUsd);

      const splTotalUsd = holdings.reduce((s, h) => s + h.valueUsd, 0);
      const longTailUsd = holdings.filter((h) => !h.isBluechip).reduce((s, h) => s + h.valueUsd, 0);
      const totalUsd = solUsd + splTotalUsd;
      const longTailPct = totalUsd > 0 ? (longTailUsd / totalUsd) * 100 : 0;
      const riskFlags = holdings.filter((h) => h.thinRisk).length;

      state.walletReport = {
        address: addr,
        solBal,
        solUsd,
        totalUsd,
        longTailPct,
        riskFlags,
        holdings
      };

      $("#wTotalUsd").textContent = fmtUsd(totalUsd, false);
      $("#wAddrDisplay").textContent = shortAddr(addr) + (slot ? ` • Mainnet Slot #${slot.toLocaleString()}` : " (Solana Mainnet)");
      $("#wSolBal").textContent = solBal.toFixed(4) + " SOL";
      $("#wSolUsd").textContent = fmtUsd(solUsd, false);
      $("#wTokenCount").textContent = String(holdings.length);
      $("#wLongTailPct").textContent = `${longTailPct.toFixed(1)}% non-bluechip long-tail share`;
      $("#wRiskFlags").textContent = String(riskFlags);

      const tbody = $("#walletTableBody");
      if (!holdings.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="loading-cell">This wallet currently holds native SOL (${solBal.toFixed(4)} SOL) with zero non-zero SPL token accounts.</td></tr>`;
      } else {
        tbody.innerHTML = holdings.map((h) => {
          const tier = h.isBluechip
            ? `<span class="badge badge-hi">Core / Major</span>`
            : h.thinRisk
              ? `<span class="badge badge-low">Thin Liquidity</span>`
              : `<span class="badge badge-mid">Active Long-Tail</span>`;
          return `
            <tr>
              <td>
                <div class="pool-cell">
                  <span class="pool-icon">${escapeHtml(h.symbol.slice(0, 2).toUpperCase())}</span>
                  <div>
                    <div class="pool-name">${escapeHtml(h.symbol)}</div>
                    <div class="pool-sub">${escapeHtml(h.name)} &bull; ${shortAddr(h.mint)}</div>
                  </div>
                </div>
              </td>
              <td class="right num">${h.amount.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
              <td class="right num">${h.priceUsd > 0 ? fmtPrice(h.priceUsd) : "Unpriced"}</td>
              <td class="right num"><strong>${fmtUsd(h.valueUsd, false)}</strong></td>
              <td class="right num">
                <div>FDV: ${fmtUsd(h.fdvUsd)}</div>
                <div class="pool-sub">24h Vol: ${fmtUsd(h.vol24)}</div>
              </td>
              <td class="center">${tier}</td>
              <td class="right">
                <button class="btn-inline btn-inspect-mint" data-mint="${escapeHtml(h.mint)}" type="button">Deep-Dive</button>
              </td>
            </tr>`;
        }).join("");
      }

      $("#walletResults").classList.remove("hidden");
      status.textContent = `Scanned ${shortAddr(addr)} live via Solana Mainnet RPC + CoinGecko Multi-Token API (${holdings.length} SPL accounts priced).`;
      status.className = "status-banner";
    } catch (err) {
      status.textContent = `Wallet scan error: ${err.message}. Public Solana RPC may be temporarily rate-limiting — retry in a few seconds or set a custom Solana RPC in API Mode.`;
      status.className = "status-banner err";
    }
  }

  /* ================= Tab 4: 1200x675 HD Media Card Generator ================= */
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function renderMediaCard() {
    const canvas = $("#mediaCardCanvas");
    const ctx = canvas.getContext("2d");
    const W = 1200, H = 675;

    // Background gradient
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#070b12");
    bg.addColorStop(0.55, "#0d1526");
    bg.addColorStop(1, "#0a1f24");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle glow accents
    const g1 = ctx.createRadialGradient(180, 120, 20, 180, 120, 380);
    g1.addColorStop(0, "rgba(153, 69, 255, 0.22)");
    g1.addColorStop(1, "rgba(153, 69, 255, 0)");
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, W, H);

    const g2 = ctx.createRadialGradient(1020, 560, 20, 1020, 560, 420);
    g2.addColorStop(0, "rgba(20, 241, 149, 0.16)");
    g2.addColorStop(1, "rgba(20, 241, 149, 0)");
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, W, H);

    // Subtle grid
    ctx.strokeStyle = "rgba(255,255,255,0.03)";
    ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y < H; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

    // Top Header
    roundRect(ctx, 52, 42, 42, 42, 11);
    const lg = ctx.createLinearGradient(52, 42, 94, 84);
    lg.addColorStop(0, "#9945ff"); lg.addColorStop(1, "#14f195");
    ctx.fillStyle = lg;
    ctx.fill();
    ctx.fillStyle = "#070b12";
    ctx.font = "900 18px Segoe UI, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("TP", 73, 69);

    ctx.textAlign = "left";
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 22px Segoe UI, sans-serif";
    ctx.fillText("TailPulse Solana", 108, 63);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "600 13px Segoe UI, sans-serif";
    ctx.fillText("LONG-TAIL LIQUIDITY FORENSICS & MEDIA CARD", 108, 82);

    // Top-right badge
    roundRect(ctx, 886, 44, 262, 36, 18);
    ctx.fillStyle = "rgba(141, 198, 71, 0.14)";
    ctx.fill();
    ctx.strokeStyle = "rgba(141, 198, 71, 0.5)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = "#d9f99d";
    ctx.font = "800 13px Segoe UI, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("●  POWERED BY COINGECKO API", 1017, 67);

    if (state.mediaMode === "wallet" && state.walletReport) {
      drawWalletMediaBody(ctx, state.walletReport);
    } else if (state.selectedPool) {
      drawPoolMediaBody(ctx, state.selectedPool, state.selectedOhlcv);
    } else {
      ctx.fillStyle = "#94a3b8";
      ctx.font = "700 22px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Select any Solana pool to generate a live Media Card.", W / 2, H / 2);
    }

    // Footer bar (Mandatory CoinGecko API Attribution)
    ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(52, 608);
    ctx.lineTo(1148, 608);
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.fillStyle = "#94a3b8";
    ctx.font = "600 14px Segoe UI, sans-serif";
    const utcNow = new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC";
    ctx.fillText(`Snapshot: ${utcNow}  •  Informational Solana onchain forensics (not financial advice)`, 52, 641);

    ctx.textAlign = "right";
    ctx.fillStyle = "#8dc647";
    ctx.font = "800 14px Segoe UI, sans-serif";
    ctx.fillText("Data powered by CoinGecko API  •  coingecko.com/en/api", 1148, 641);
  }

  function drawPoolMediaBody(ctx, p, candles) {
    // Pool Title & Price
    ctx.textAlign = "left";
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 42px Segoe UI, sans-serif";
    ctx.fillText(p.name.slice(0, 26), 52, 152);

    ctx.fillStyle = "#94a3b8";
    ctx.font = "700 17px Segoe UI, sans-serif";
    ctx.fillText(`Solana DEX: ${p.dexName}   •   Pool Age: ${p.ageStr}   •   Mint: ${shortAddr(p.baseMint || p.poolAddress)}`, 52, 184);

    // Big Price + 24h change
    ctx.fillStyle = "#14f195";
    ctx.font = "900 44px Consolas, monospace";
    ctx.fillText(fmtPrice(p.priceUsd), 52, 248);

    const chTxt = `24h ${fmtPct(p.ch24)}`;
    ctx.fillStyle = p.ch24 >= 0 ? "#34d399" : "#f87171";
    ctx.font = "800 22px Segoe UI, sans-serif";
    ctx.fillText(chTxt, 395, 246);

    // Sparkline Panel (Left-Bottom)
    roundRect(ctx, 52, 276, 680, 174, 18);
    ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
    ctx.fill();
    ctx.strokeStyle = "#23324d";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#94a3b8";
    ctx.font = "700 13px Segoe UI, sans-serif";
    ctx.fillText("LIVE ONCHAIN PRICE SPARKLINE (COINGECKO OHLCV)", 74, 304);

    if (candles && candles.length >= 2) {
      const closes = candles.map((c) => c[4]);
      const minC = Math.min(...closes);
      const maxC = Math.max(...closes);
      const span = maxC - minC || 1;
      const sx = 74, sy = 320, sw = 636, sh = 110;

      ctx.beginPath();
      closes.forEach((v, i) => {
        const x = sx + (i / (closes.length - 1)) * sw;
        const y = sy + (1 - (v - minC) / span) * sh;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      const lineColor = closes[closes.length - 1] >= closes[0] ? "#14f195" : "#f87171";
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.lineTo(sx + sw, sy + sh);
      ctx.lineTo(sx, sy + sh);
      ctx.closePath();
      const fillG = ctx.createLinearGradient(0, sy, 0, sy + sh);
      fillG.addColorStop(0, closes[closes.length - 1] >= closes[0] ? "rgba(20,241,149,0.28)" : "rgba(248,113,113,0.26)");
      fillG.addColorStop(1, "rgba(7,11,18,0)");
      ctx.fillStyle = fillG;
      ctx.fill();
    }

    // TailPulse Score Card (Right Top)
    roundRect(ctx, 760, 118, 388, 332, 22);
    ctx.fillStyle = "rgba(17, 27, 46, 0.94)";
    ctx.fill();
    const scoreColor = p.score >= 70 ? "#14f195" : p.score >= 48 ? "#f59e0b" : "#ef4444";
    ctx.strokeStyle = scoreColor;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = "#94a3b8";
    ctx.font = "800 14px Segoe UI, sans-serif";
    ctx.fillText("TAILPULSE COMPOSITE SCORE", 954, 156);

    // Score circle
    ctx.beginPath();
    ctx.arc(954, 248, 66, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.1)";
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(954, 248, 66, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * p.score) / 100);
    ctx.strokeStyle = scoreColor;
    ctx.lineWidth = 10;
    ctx.lineCap = "round";
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.font = "900 46px Consolas, monospace";
    ctx.fillText(String(p.score), 954, 260);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "700 14px Segoe UI, sans-serif";
    ctx.fillText("/ 100", 954, 282);

    ctx.fillStyle = scoreColor;
    ctx.font = "900 21px Segoe UI, sans-serif";
    ctx.fillText(p.verdict, 954, 355);

    ctx.fillStyle = "#cbd5e1";
    ctx.font = "600 14px Segoe UI, sans-serif";
    const slip25 = estimateSlippagePct(2500, p.reserveUsd);
    ctx.fillText(`Est. $2.5k Slippage: ${slip25.toFixed(2)}%`, 954, 390);
    ctx.fillText(`24h Traders: ${p.uniqueTraders24.toLocaleString()} unique`, 954, 416);

    // 4 Bottom Stat Cards
    const stats = [
      ["LIQUIDITY / FDV DEPTH", `${p.liqFdvPct.toFixed(2)}%`, `${fmtUsd(p.reserveUsd)} / ${fmtUsd(p.fdvUsd)}`],
      ["24H DEX VOLUME", fmtUsd(p.vol24), `${p.volToLiq.toFixed(1)}x reserve turnover`],
      ["ORGANIC CHURN SIGNAL", `${p.txPerTrader.toFixed(1)}x tx/trader`, p.txPerTrader <= 5 ? "Organic Crowd" : p.txPerTrader <= 12 ? "Active Flow" : "Bot Churn Alert"],
      ["BUYER CONVICTION", `${p.buyerPressurePct.toFixed(1)}% buyers`, `${p.buyers24.toLocaleString()}B vs ${p.sellers24.toLocaleString()}S`]
    ];

    stats.forEach(([lbl, val, sub], idx) => {
      const x = 52 + idx * 278;
      roundRect(ctx, x, 474, 262, 110, 16);
      ctx.fillStyle = "rgba(17, 27, 46, 0.92)";
      ctx.fill();
      ctx.strokeStyle = "#23324d";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.textAlign = "left";
      ctx.fillStyle = "#94a3b8";
      ctx.font = "800 12px Segoe UI, sans-serif";
      ctx.fillText(lbl, x + 18, 502);

      ctx.fillStyle = "#ffffff";
      ctx.font = "900 24px Consolas, monospace";
      ctx.fillText(val, x + 18, 538);

      ctx.fillStyle = "#14f195";
      ctx.font = "600 13px Segoe UI, sans-serif";
      ctx.fillText(sub, x + 18, 566);
    });

    // Update auto X caption
    $("#mediaCaptionText").value =
      `Solana Long-Tail Forensics: ${p.name} (${p.dexName})\n\n` +
      `• TailPulse Score: ${p.score}/100 (${p.verdict})\n` +
      `• Liquidity / FDV: ${fmtUsd(p.reserveUsd)} / ${fmtUsd(p.fdvUsd)} (${p.liqFdvPct.toFixed(2)}%)\n` +
      `• Organic Signal: ${p.txPerTrader.toFixed(1)} txns/unique trader (${p.uniqueTraders24.toLocaleString()} traders 24h)\n` +
      `• Buyer Conviction: ${p.buyerPressurePct.toFixed(1)}% | Est. $2.5k Slippage: ${slip25.toFixed(2)}%\n\n` +
      `Data powered by @coingecko_api • Built for @superteam Long Tail Solana Hackathon #Solana #CoinGeckoAPI`;
  }

  function drawWalletMediaBody(ctx, w) {
    ctx.textAlign = "left";
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 38px Segoe UI, sans-serif";
    ctx.fillText(`Solana Wallet X-Ray: ${shortAddr(w.address)}`, 52, 152);

    ctx.fillStyle = "#94a3b8";
    ctx.font = "700 17px Segoe UI, sans-serif";
    ctx.fillText("Live Solana Mainnet RPC SPL Scan + CoinGecko Multi-Token Valuation", 52, 184);

    const kpis = [
      ["TOTAL VALUED PORTFOLIO", fmtUsd(w.totalUsd, false), "#14f195"],
      ["NATIVE SOL BALANCE", `${w.solBal.toFixed(3)} SOL`, "#b87dff"],
      ["LONG-TAIL SHARE", `${w.longTailPct.toFixed(1)}%`, "#38bdf8"],
      ["THIN-LIQUIDITY FLAGS", String(w.riskFlags), w.riskFlags > 0 ? "#f59e0b" : "#34d399"]
    ];
    kpis.forEach(([lbl, val, col], idx) => {
      const x = 52 + idx * 278;
      roundRect(ctx, x, 214, 262, 112, 16);
      ctx.fillStyle = "rgba(17, 27, 46, 0.94)";
      ctx.fill();
      ctx.strokeStyle = "#23324d";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = "#94a3b8";
      ctx.font = "800 12px Segoe UI, sans-serif";
      ctx.fillText(lbl, x + 18, 246);
      ctx.fillStyle = col;
      ctx.font = "900 28px Consolas, monospace";
      ctx.fillText(val, x + 18, 294);
    });

    // Top holdings list
    roundRect(ctx, 52, 352, 1096, 232, 18);
    ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
    ctx.fill();
    ctx.strokeStyle = "#23324d";
    ctx.stroke();

    ctx.fillStyle = "#94a3b8";
    ctx.font = "800 13px Segoe UI, sans-serif";
    ctx.fillText("TOP VALUED SPL POSITIONS (SOLANA MAINNET)", 76, 384);

    const top = w.holdings.slice(0, 5);
    if (!top.length) {
      ctx.fillStyle = "#cbd5e1";
      ctx.font = "700 18px Segoe UI, sans-serif";
      ctx.fillText(`Native SOL holding: ${w.solBal.toFixed(4)} SOL (${fmtUsd(w.solUsd, false)})`, 76, 444);
    } else {
      top.forEach((h, i) => {
        const y = 424 + i * 33;
        ctx.fillStyle = "#ffffff";
        ctx.font = "800 16px Segoe UI, sans-serif";
        ctx.fillText(`${i + 1}. ${h.symbol} (${shortAddr(h.mint)})`, 76, y);
        ctx.fillStyle = "#14f195";
        ctx.font = "800 16px Consolas, monospace";
        ctx.fillText(fmtUsd(h.valueUsd, false), 560, y);
        ctx.fillStyle = h.thinRisk ? "#f87171" : "#94a3b8";
        ctx.font = "700 14px Segoe UI, sans-serif";
        ctx.fillText(h.isBluechip ? "Core Asset" : h.thinRisk ? "Thin Liquidity Flag" : "Active Long-Tail", 840, y);
      });
    }

    $("#mediaCaptionText").value =
      `Solana Wallet Long-Tail X-Ray (${shortAddr(w.address)})\n\n` +
      `• Valued Portfolio: ${fmtUsd(w.totalUsd, false)} (${w.solBal.toFixed(3)} SOL + ${w.holdings.length} SPL tokens)\n` +
      `• Long-Tail Allocation: ${w.longTailPct.toFixed(1)}% | Thin-Liquidity Flags: ${w.riskFlags}\n\n` +
      `Scanned via Solana Mainnet RPC + valued live by @coingecko_api • Built for @superteam Long Tail Hackathon`;
  }

  /* ================= Navigation & Event Wiring ================= */
  function activateTab(tabId) {
    $$(".tab-btn").forEach((b) => {
      const on = b.dataset.tab === tabId;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
    });
    $$(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tabId}`));
    if (tabId === "media") renderMediaCard();
  }

  function wireEvents() {
    $$(".tab-btn").forEach((btn) => btn.addEventListener("click", () => activateTab(btn.dataset.tab)));

    // Feed selector
    $$("#tab-radar .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        $$("#tab-radar .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        loadRadar(btn.dataset.feed);
      });
    });

    $("#filterDex").addEventListener("change", applyRadarFilters);
    $("#filterSort").addEventListener("change", applyRadarFilters);
    $("#btnRefreshRadar").addEventListener("click", () => {
      state.cache.clear();
      fetchSolSpotPrice();
      loadRadar(state.feed);
      showToast("Refreshing live Solana feeds...");
    });

    // Table click delegation
    $("#radarTableBody").addEventListener("click", (e) => {
      const row = e.target.closest("tr[data-pool-id]");
      if (!row) return;
      const pool = state.pools.find((p) => p.id === row.dataset.poolId);
      if (pool) selectPool(pool, true);
    });

    // Global search
    $("#btnGlobalSearch").addEventListener("click", () => searchSolanaToken($("#globalSearchInput").value));
    $("#globalSearchInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") searchSolanaToken($("#globalSearchInput").value);
    });
    $$("[data-quick-search]").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("#globalSearchInput").value = btn.dataset.quickSearch;
        searchSolanaToken(btn.dataset.quickSearch);
      });
    });

    // Forensics controls
    $("#btnCopyMint").addEventListener("click", () => {
      const m = state.selectedPool?.baseMint || state.selectedPool?.poolAddress;
      if (!m) return;
      navigator.clipboard?.writeText(m);
      showToast("Copied Solana mint address!");
    });
    $("#btnOpenMediaCard").addEventListener("click", () => {
      state.mediaMode = "pool";
      activateTab("media");
      renderMediaCard();
    });
    $$("#tab-forensics .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        $$("#tab-forensics .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        if (state.selectedPool) loadPoolOhlcv(state.selectedPool, btn.dataset.tf);
      });
    });
    $("#slippageAmountInput").addEventListener("input", updateSlippageCards);
    $$(".slip-preset").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("#slippageAmountInput").value = btn.dataset.usd;
        updateSlippageCards();
      });
    });

    // Wallet controls
    $("#btnConnectWallet").addEventListener("click", connectSolanaWallet);
    $("#btnConnectWalletTab").addEventListener("click", connectSolanaWallet);
    $("#btnScanWallet").addEventListener("click", () => scanSolanaWallet($("#walletAddressInput").value));
    $("#walletAddressInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") scanSolanaWallet($("#walletAddressInput").value);
    });
    $$(".wallet-sample").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("#walletAddressInput").value = btn.dataset.wallet;
        scanSolanaWallet(btn.dataset.wallet);
      });
    });
    $("#walletTableBody").addEventListener("click", (e) => {
      const btn = e.target.closest(".btn-inspect-mint");
      if (btn) searchSolanaToken(btn.dataset.mint);
    });
    $("#btnExportWalletCard").addEventListener("click", () => {
      state.mediaMode = "wallet";
      activateTab("media");
      renderMediaCard();
    });

    // Media Studio controls
    $("#btnDownloadPng").addEventListener("click", () => {
      renderMediaCard();
      const canvas = $("#mediaCardCanvas");
      const slug = state.mediaMode === "wallet" && state.walletReport
        ? `wallet-${shortAddr(state.walletReport.address).replace(/\./g, "")}`
        : (state.selectedPool?.symbol || "solana").replace(/[^a-zA-Z0-9_-]/g, "");
      const link = document.createElement("a");
      link.download = `tailpulse-${slug}-1200x675.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
      showToast("Downloaded 1200x675 HD Media Card PNG!");
    });
    $("#btnCopyCaption").addEventListener("click", () => {
      navigator.clipboard?.writeText($("#mediaCaptionText").value);
      showToast("Copied X research caption with CoinGecko attribution!");
    });
    $("#btnClearCache").addEventListener("click", () => {
      state.cache.clear();
      showToast("Cleared 60s API cache.");
    });

    // API Settings modal
    const modal = $("#apiModal");
    $("#btnApiSettings").addEventListener("click", () => {
      $("#inputCgTier").value = state.config.tier;
      $("#inputCgKey").value = state.config.apiKey;
      $("#inputSolRpc").value = state.config.solRpc;
      modal.classList.remove("hidden");
    });
    $$("[data-close-modal]").forEach((el) => el.addEventListener("click", () => modal.classList.add("hidden")));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !modal.classList.contains("hidden")) modal.classList.add("hidden");
    });
    $("#btnSaveApiConfig").addEventListener("click", () => {
      saveConfig({
        tier: $("#inputCgTier").value,
        apiKey: $("#inputCgKey").value.trim(),
        solRpc: $("#inputSolRpc").value.trim() || "https://api.mainnet-beta.solana.com"
      });
      modal.classList.add("hidden");
      state.cache.clear();
      fetchSolSpotPrice();
      loadRadar(state.feed);
      showToast("Saved API configuration (session only) & refreshed feeds!");
    });
    $("#btnResetApiConfig").addEventListener("click", () => {
      saveConfig({ tier: "auto", apiKey: "", solRpc: "https://api.mainnet-beta.solana.com" });
      modal.classList.add("hidden");
      state.cache.clear();
      fetchSolSpotPrice();
      loadRadar(state.feed);
      showToast("Reset to Auto mode.");
    });
  }

  /* ================= Boot ================= */
  async function init() {
    updateApiModeBadge();
    wireEvents();
    await Promise.all([fetchSolSpotPrice(), loadRadar("trending_pools")]);
    const h = (location.hash || "").replace("#", "").toLowerCase();
    if (["radar", "forensics", "wallet", "media"].includes(h)) {
      activateTab(h);
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
