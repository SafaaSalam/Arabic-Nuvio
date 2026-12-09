/**
 * Arabic Nuvio — Dynamic Stremio/Nuvio Addon Cloudflare Worker
 *
 * Features:
 *  - Serves live /manifest.json with Search catalogs enabled
 *  - Live Arabic + English Search across all synced catalogs from the `data` branch
 *  - Edge-cached /catalog and /meta proxying from `SafaaSalam/Arabic-Nuvio@data`
 *  - Live on-demand /stream resolution (fresh HLS/MP4 links with Referer + Origin headers)
 *    with automatic fallback to non-expired static streams from `data` branch
 *
 * Deploy free on Cloudflare Workers:
 *   npx wrangler deploy
 */

const DEFAULT_DATA_BASE = "https://raw.githubusercontent.com/SafaaSalam/Arabic-Nuvio/data";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

function jsonResponse(data, status = 200, cacheSeconds = 300) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheSeconds > 0 ? `public, max-age=${cacheSeconds}` : "no-store",
    },
  });
}

function normalizeSearch(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, " ")
    .trim();
}

function encodeHeaderUrl(url) {
  const s = String(url || "");
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) <= 0x7f) {
      out += s[i];
      continue;
    }
    let run = "";
    while (i < s.length && s.charCodeAt(i) > 0x7f) {
      run += s[i];
      i++;
    }
    i--;
    out += encodeURIComponent(run).toUpperCase();
  }
  return out;
}

function isJunkMediaUrl(u) {
  const s = String(u || "").toLowerCase();
  if (!s.startsWith("http")) return true;
  if (/media-imdb\.com|imdb\.com|youtube\.com|youtu\.be|doubleclick|googlesyndication/i.test(s)) return true;
  if (/\/(?:ads?|vast|preroll|trailer|teaser|promo|sample)\b/i.test(s)) return true;
  if (/\.(?:jpg|jpeg|png|webp|svg|gif|vtt|srt|css|js)(?:\?|$)/i.test(s)) return true;
  try {
    const p = new URL(u).pathname.toLowerCase();
    if (p === "/" || /\.(?:html?|php|aspx?)$/.test(p)) return true;
  } catch (_) {
    return true;
  }
  return false;
}

function detectQuality(url, ctx = "") {
  const s = `${ctx} ${url}`;
  if (/2160p|\b4k\b|uhd/i.test(s)) return "2160p";
  if (/1080p|fhd/i.test(s)) return "1080p";
  if (/720p|\bhd\b/i.test(s)) return "720p";
  if (/480p|\bsd\b/i.test(s)) return "480p";
  if (/360p/i.test(s)) return "360p";
  if (/240p/i.test(s)) return "240p";
  return "720p";
}

function qualityRank(q) {
  const s = String(q || "").toLowerCase();
  if (s.includes("2160") || s.includes("4k")) return 2160;
  if (s.includes("1080")) return 1080;
  if (s.includes("720")) return 720;
  if (s.includes("480")) return 480;
  if (s.includes("360")) return 360;
  if (s.includes("240")) return 240;
  return 0;
}

function unpackDeanEdwards(source) {
  const m = String(source || "").match(/}\s*\(\s*'((?:[^'\\]|\\.)*)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*'((?:[^'\\]|\\.)*)'\.split\('\|'\)/);
  if (!m) return "";
  let p = m[1].replace(/\\'/g, "'").replace(/\\\\/g, "\\");
  const a = parseInt(m[2], 10);
  const c = parseInt(m[3], 10);
  const k = m[4].split("|");
  const enc = (n) => (n < a ? "" : enc(Math.floor(n / a))) + ((n = n % a) > 35 ? String.fromCharCode(n + 29) : n.toString(36));
  const dict = {};
  for (let i = c - 1; i >= 0; i--) dict[enc(i)] = k[i] || enc(i);
  return p.replace(/\b\w+\b/g, (w) => (Object.prototype.hasOwnProperty.call(dict, w) ? dict[w] : w));
}

function absUrl(href, base) {
  try {
    return new URL(String(href || "").replace(/&amp;/g, "&"), base).toString();
  } catch (_) {
    return null;
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonSafe(url, timeoutMs = 6000) {
  try {
    const res = await fetchWithTimeout(url, { headers: { "User-Agent": UA, Accept: "application/json" } }, timeoutMs);
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

async function fetchTextSafe(url, referer, timeoutMs = 6000) {
  try {
    const headers = { "User-Agent": UA, Accept: "text/html,*/*", "Accept-Language": "ar,en-US;q=0.9,en;q=0.8" };
    if (referer) headers.Referer = encodeHeaderUrl(referer);
    const res = await fetchWithTimeout(url, { headers, redirect: "follow" }, timeoutMs);
    if (!res.ok) return null;
    return { text: await res.text(), url: res.url || url };
  } catch (_) {
    return null;
  }
}

function extractMediaUrls(html, pageUrl) {
  const out = [];
  if (!html) return out;
  const clean = html.replace(/\\\//g, "/");
  const push = (url, ctx, label) => {
    const u = absUrl(url, pageUrl);
    if (!u || isJunkMediaUrl(u) || out.some((x) => x.url === u)) return;
    out.push({ url: u, quality: detectQuality(u, ctx), referer: pageUrl, label });
  };

  // 1. Direct <source> / <video> tags
  for (const m of clean.matchAll(/<(?:source|video)[^>]*src=["']([^"']+)["'][^>]*>/gi)) {
    if (/\.(?:m3u8|mp4)/i.test(m[1])) push(m[1], m[0], "Direct");
  }
  // 2. Dean Edwards packed JS
  for (const m of clean.matchAll(/eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,\s*[dr]\s*\)[\s\S]*?\.split\('\|'\)[^)]*\)\)/gi)) {
    const unp = unpackDeanEdwards(m[0]);
    for (const u of unp.match(/https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)[^\s"'<>\\]*/gi) || []) {
      push(u, unp, "Packed");
    }
  }
  // 3. Plain media URLs in scripts
  for (const u of clean.match(/https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)[^\s"'<>\\]*/gi) || []) {
    push(u, "", "Stream");
  }
  return out;
}

async function resolveLiveStreamsFromPage(pageUrl, labelPrefix) {
  const page = await fetchTextSafe(pageUrl, null, 7000);
  if (!page || !page.text) return [];
  const found = extractMediaUrls(page.text, page.url);

  // Follow up to 5 embed iframes / data-embed / data-watch attributes in parallel
  const embeds = [];
  const pushEmbed = (raw) => {
    const u = absUrl(raw, page.url);
    if (!u || !u.startsWith("http") || embeds.includes(u)) return;
    if (/youtube|youtu\.be|facebook\.com|google\.com|googletagmanager|disqus|imdb\.com/i.test(u)) return;
    if (/\.(?:jpg|jpeg|png|webp|svg|gif)(?:\?|$)/i.test(u)) return;
    embeds.push(u);
  };
  for (const m of page.text.matchAll(/(?:<iframe[^>]+(?:data-src|src)|data-(?:embed|watch|server|url|iframe))=["']([^"']+)["']/gi)) {
    pushEmbed(m[1]);
  }
  const embedResults = await Promise.all(
    embeds.slice(0, 5).map(async (emb, idx) => {
      const ePage = await fetchTextSafe(emb, page.url, 5000);
      if (!ePage || !ePage.text) return [];
      return extractMediaUrls(ePage.text, ePage.url).map((x) => ({
        ...x,
        label: `Server ${idx + 1}`,
      }));
    })
  );
  for (const list of embedResults) {
    for (const item of list) {
      if (!found.some((x) => x.url === item.url)) found.push(item);
    }
  }

  found.sort((a, b) => qualityRank(b.quality) - qualityRank(a.quality));
  return found.slice(0, 8).map((item) => {
    const isHls = item.url.toLowerCase().includes(".m3u8");
    const ref = encodeHeaderUrl(item.referer || pageUrl);
    let origin = "";
    try {
      origin = new URL(ref).origin;
    } catch (_) {}
    const reqHeaders = { "User-Agent": UA, Referer: ref };
    if (origin) reqHeaders.Origin = origin;
    return {
      name: `${labelPrefix} - ${item.quality}`,
      title: `${labelPrefix} • ${item.label} (${isHls ? "HLS" : "MP4"} Live)`,
      url: item.url,
      behaviorHints: {
        notWebReady: true,
        bingeGroup: `arabic-nuvio-live-${labelPrefix.toLowerCase()}`,
        proxyHeaders: { request: reqHeaders },
      },
    };
  });
}

async function handleManifest(dataBase) {
  const base = await fetchJsonSafe(`${dataBase}/addon/manifest.json`, 7000);
  if (!base) return jsonResponse({ error: "Upstream manifest unavailable" }, 502, 0);

  const searchCatalogs = [
    {
      type: "movie",
      id: "arabic_search_movies",
      name: "Arabic Nuvio — Search Movies",
      extra: [{ name: "search", isRequired: true }],
    },
    {
      type: "series",
      id: "arabic_search_series",
      name: "Arabic Nuvio — Search Series",
      extra: [{ name: "search", isRequired: true }],
    },
  ];

  const catalogs = [...searchCatalogs, ...(base.catalogs || [])].map((cat) => {
    if (cat.id === "arabic_latest_movies" || cat.id === "arabic_latest_series") {
      const extra = Array.isArray(cat.extra) ? cat.extra.slice() : [];
      if (!extra.some((e) => e && e.name === "search")) extra.push({ name: "search", isRequired: false });
      return { ...cat, extra };
    }
    return cat;
  });

  const resources = Array.isArray(base.resources)
    ? base.resources.filter((r) => (typeof r === "string" ? r !== "stream" : !(r && r.name === "stream")))
    : ["catalog", "meta"];

  return jsonResponse({
    ...base,
    name: `${base.name || "Arabic Nuvio"} (Live)`,
    resources,
    catalogs,
  }, 200, 300);
}

const SEARCH_CATALOG_POOL = {
  movie: [
    "arabic_latest_additions",
    "arabic_latest_movies",
    "src_akwam_movies",
    "src_3isk_movies",
    "src_myseed_movies",
    "src_egybet_movies",
    "src_aflaam_movies",
    "src_shahidwbas_movies",
    "src_flixmomo_movies",
    "src_ramoflix_movies",
    "src_cineby_movies",
    "src_cinemana_movies",
    "src_tuktukcima_movies",
    "src_bollyflix_movies",
    "src_moviesmod_movies",
    "src_moviesdrive_movies",
  ],
  series: [
    "arabic_latest_series",
    "arabic_new_episodes_today",
    "src_akwam_series",
    "src_3isk_series",
    "src_alooytv_series",
    "src_aia2tv_series",
    "src_myseed_series",
    "src_egybet_series",
    "src_qdrama_series",
    "src_flixmomo_series",
    "src_ramoflix_series",
    "src_cineby_series",
    "src_cinemana_series",
    "src_anime4up_series",
    "src_anim3rb_series",
    "src_krmzy_series",
    "src_lodynet_series",
  ],
};

async function handleSearch(type, query, dataBase) {
  const normQ = normalizeSearch(query);
  if (!normQ) return jsonResponse({ metas: [] }, 200, 60);
  const tokens = normQ.split(/\s+/).filter((t) => t.length >= 2);
  const pool = SEARCH_CATALOG_POOL[type] || SEARCH_CATALOG_POOL.movie;

  const pages = await Promise.all(
    pool.map((catId) => fetchJsonSafe(`${dataBase}/addon/catalog/${type}/${catId}.json`, 5000))
  );

  const seen = new Set();
  const scored = [];
  for (const page of pages) {
    for (const m of (page && page.metas) || []) {
      if (!m || !m.id || seen.has(m.id)) continue;
      const hay = normalizeSearch(`${m.name || ""} ${m.description || ""}`);
      if (!hay) continue;
      let score = 0;
      if (hay === normQ) score = 1000;
      else if (hay.includes(normQ)) score = 500;
      else if (tokens.length > 0 && tokens.every((t) => hay.includes(t))) score = 200 + tokens.length * 10;
      if (score > 0) {
        seen.add(m.id);
        scored.push({ score, meta: m });
      }
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return jsonResponse({ metas: scored.slice(0, 50).map((x) => x.meta) }, 200, 120);
}

async function isStreamPlayable(stream) {
  if (!stream || !stream.url) return Boolean(stream && stream.externalUrl);
  if (isJunkMediaUrl(stream.url)) return false;
  const reqHeaders = (stream.behaviorHints && stream.behaviorHints.proxyHeaders && stream.behaviorHints.proxyHeaders.request) || { "User-Agent": UA };
  try {
    let res = await fetchWithTimeout(stream.url, { method: "HEAD", headers: reqHeaders, redirect: "follow" }, 2500);
    if (res.status === 405 || res.status === 501) {
      res = await fetchWithTimeout(stream.url, { method: "GET", headers: { ...reqHeaders, Range: "bytes=0-511" }, redirect: "follow" }, 2500);
    }
    if (!res.ok) return false;
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("text/html") || ct.includes("application/xhtml") || ct.includes("application/json")) return false;
    return true;
  } catch (_) {
    return false;
  }
}

async function filterPlayableStreams(streams) {
  if (!Array.isArray(streams) || streams.length === 0) return [];
  const checks = await Promise.all(streams.slice(0, 8).map(async (s) => ((await isStreamPlayable(s)) ? s : null)));
  return checks.filter(Boolean);
}

async function handleStream(type, rawId, dataBase) {
  const id = decodeURIComponent(rawId);
  const parts = id.split(":");
  const baseId = parts[0];
  const season = parts.length >= 3 ? parseInt(parts[1], 10) : null;
  const episode = parts.length >= 3 ? parseInt(parts[2], 10) : null;

  // 1. Try live resolution using the episode/movie URL from addon/meta
  let targetUrl = null;
  const metaJson = await fetchJsonSafe(`${dataBase}/addon/meta/${type}/${encodeURIComponent(baseId)}.json`, 5000);
  const meta = metaJson && metaJson.meta;
  if (meta) {
    if (type === "series" && episode != null && Array.isArray(meta.videos)) {
      const v = meta.videos.find((x) => Number(x.episode) === episode && (Number(x.season) || 1) === (season || 1));
      if (v && v.episodeUrl) targetUrl = v.episodeUrl;
    }
    if (!targetUrl && meta.website) targetUrl = meta.website;
  }

  const providerLabel = baseId.includes("_") ? baseId.split("_")[0].toUpperCase() : "Arabic Nuvio";
  if (targetUrl) {
    const liveStreams = await filterPlayableStreams(await resolveLiveStreamsFromPage(targetUrl, providerLabel));
    if (liveStreams.length > 0) {
      return jsonResponse({ streams: liveStreams }, 200, 0);
    }
  }

  // 2. Fallback to static addon/stream from `data` branch (filtering out expired / HTML error links)
  const staticJson = await fetchJsonSafe(`${dataBase}/addon/stream/${type}/${encodeURIComponent(id)}.json`, 5000);
  const validStatic = await filterPlayableStreams((staticJson && staticJson.streams) || []);
  return jsonResponse({ streams: validStatic }, 200, 60);
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const dataBase = ((env && env.DATA_RAW_BASE) || DEFAULT_DATA_BASE).replace(/\/+$/, "");
    const url = new URL(request.url);
    const pathname = url.pathname;

    if (pathname === "/" || pathname === "/manifest.json") {
      return handleManifest(dataBase);
    }

    // /catalog/:type/:id.json or /catalog/:type/:id/:extra.json
    const catMatch = pathname.match(/^\/catalog\/(movie|series)\/([^/]+?)(?:\/([^/]+))?\.json$/);
    if (catMatch) {
      const [, type, catId, extraStr] = catMatch;
      const params = new URLSearchParams(extraStr ? decodeURIComponent(extraStr) : "");
      const searchQ = params.get("search");
      if (searchQ) {
        return handleSearch(type, searchQ, dataBase);
      }
      const skip = params.get("skip");
      const upstream = skip && Number(skip) > 0
        ? `${dataBase}/addon/catalog/${type}/${catId}/skip=${Number(skip)}.json`
        : `${dataBase}/addon/catalog/${type}/${catId}.json`;
      const data = await fetchJsonSafe(upstream, 6000);
      return jsonResponse(data || { metas: [] }, 200, 300);
    }

    // /meta/:type/:id.json
    const metaMatch = pathname.match(/^\/meta\/(movie|series)\/(.+)\.json$/);
    if (metaMatch) {
      const [, type, rawId] = metaMatch;
      const data = await fetchJsonSafe(`${dataBase}/addon/meta/${type}/${encodeURIComponent(decodeURIComponent(rawId))}.json`, 6000);
      if (data && data.meta && Array.isArray(data.meta.videos) && data.meta.videos.length > 0) {
        let scrapedHome = false;
        if (data.meta.episodesScraped && data.meta.website) {
          try {
            scrapedHome = /^\/(?:main|home|index\.(?:php|html?))?\/?$/i.test(new URL(data.meta.website).pathname);
          } catch (_) {}
        }
        if (scrapedHome) {
          data.meta.videos = [];
        } else {
          const byKey = new Map();
          for (const v of data.meta.videos) {
            if (!v) continue;
            const rawS = Number(v.season);
            const rawE = Number(v.episode);
            const season = Number.isFinite(rawS) && rawS >= 0 ? rawS : 1;
            const episode = Number.isFinite(rawE) && rawE >= 0 ? rawE : 1;
            const key = `${season}:${episode}`;
            const prev = byKey.get(key);
            const norm = { ...v, season, episode };
            if (!prev || (!prev.episodeUrl && norm.episodeUrl) || (!prev.streams && norm.streams)) {
              byKey.set(key, norm);
            }
          }
          data.meta.videos = [...byKey.values()].sort((a, b) => (a.season - b.season) || (a.episode - b.episode));
        }
      }
      return jsonResponse(data || { meta: null }, data ? 200 : 404, 300);
    }

    // /stream/:type/:id.json
    const streamMatch = pathname.match(/^\/stream\/(movie|series)\/(.+)\.json$/);
    if (streamMatch) {
      const [, type, rawId] = streamMatch;
      return handleStream(type, rawId, dataBase);
    }

    return jsonResponse({ error: "Not Found", path: pathname }, 404, 0);
  },
};
