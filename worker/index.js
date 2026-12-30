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
// AlooyTv serves dead eg-tube.com links to desktop UAs and live vid*.zxhjuhgth1.xyz MP4s to mobile UAs.
const MOBILE_UA = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const ALOOY_SEC_CH_UA = '"Google Chrome";v="159", "Not/A)Brand";v="8", "Chromium";v="159"';
function isAlooyHost(u) {
  return /(?:a|i)looy|fitnur\.com\/alooy/i.test(String(u || ""));
}

function parseBristegeEpisodes(html, baseOrigin) {
  const out = [];
  const seen = new Set();
  const blocks = String(html || "").split(/(?=<section[^>]*class=["'][^"']*pds-season[^"']*["'])/i);
  const seasonBlocks = blocks.length > 1 ? blocks.filter((b) => /^<section[^>]*pds-season/i.test(b)) : [String(html || "")];
  for (let bi = 0; bi < seasonBlocks.length; bi++) {
    const block = seasonBlocks[bi];
    let sNum = bi + 1;
    if (blocks.length > 1) {
      const hM = block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
      const idM = block.match(/pds-season-(\d+)/i);
      const hTxt = hM ? hM[1].replace(/<[^>]+>/g, " ").trim() : "";
      const nM = hTxt.match(/(\d+)/);
      sNum = nM ? parseInt(nM[1], 10) : (idM ? parseInt(idM[1], 10) : (bi + 1));
    }
    for (const em of block.matchAll(/<article[^>]*class=["'][^"']*pds-episode[^"']*["'][^>]*>([\s\S]*?)<\/article>/gi)) {
      const art = em[1];
      const aM = art.match(/<a[^>]*href=["']([^"']*\/episode\/[^"']+)["'][^>]*>/i);
      if (!aM || !aM[1]) continue;
      const url = absUrl(aM[1], baseOrigin);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const h4M = art.match(/<h4[^>]*>([\s\S]*?)<\/h4>/i);
      const tAttr = (h4M ? h4M[1] : art).match(/title=["']([^"']+)["']/i);
      const rawTitle = (tAttr ? tAttr[1] : (h4M ? h4M[1] : "")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      const numM = rawTitle.match(/(?:الحلقة|حلقة|Episode)\s*:?\s*(\d+)/i) || rawTitle.match(/(\d+)/);
      const epNum = numM ? parseInt(numM[1], 10) : (out.length + 1);
      const imgM = art.match(/<img[^>]*src=["']([^"']+)["']/i);
      const thumb = imgM && imgM[1] && !/^data:/i.test(imgM[1]) ? absUrl(imgM[1], baseOrigin) : undefined;
      out.push({
        season: sNum,
        episode: epNum,
        title: `الحلقة ${epNum} | Episode ${epNum}`,
        url,
        thumbnail: thumb,
      });
    }
  }
  if (out.length === 0) {
    const panels = String(html || "").split(/(?=<div[^>]*class=["'][^"']*pwr-season-panel[^"']*["'])/i);
    const panelBlocks = panels.length > 1 ? panels.filter((b) => /^<div[^>]*pwr-season-panel/i.test(b)) : [];
    for (let pi = 0; pi < panelBlocks.length; pi++) {
      const pBlock = panelBlocks[pi];
      const hM = pBlock.match(/<h3[^>]*class=["'][^"']*pwr-season-fallback[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i);
      const hTxt = hM ? hM[1].replace(/<[^>]+>/g, " ").trim() : "";
      const sNumM = hTxt.match(/(\d+)/);
      const sNum = sNumM ? parseInt(sNumM[1], 10) : (pi + 1);
      for (const am of pBlock.matchAll(/<a[^>]*href=["']([^"']*\/episode\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
        const url = absUrl(am[1], baseOrigin);
        if (!url || seen.has(url)) continue;
        seen.add(url);
        const tAttr = am[0].match(/title=["']([^"']+)["']/i);
        const rawTitle = (tAttr ? tAttr[1] : am[2]).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        const strongM = am[2].match(/<strong[^>]*>(\d+)<\/strong>/i);
        const numM = strongM || rawTitle.match(/(?:الحلقة|حلقة|Episode)\s*:?\s*(\d+)/i) || rawTitle.match(/(\d+)/);
        const epNum = numM ? parseInt(numM[1], 10) : (out.length + 1);
        out.push({
          season: sNum,
          episode: epNum,
          title: `الحلقة ${epNum} | Episode ${epNum}`,
          url,
        });
      }
    }
  }
  return out.sort((a, b) => (a.season - b.season) || (a.episode - b.episode));
}

import episodesLib from "../scripts/lib/episodes.js";
import titleMatchLib from "../scripts/lib/title-match.js";
const { extractEpisodes, nextEpisodesPage, hasIncompleteEpisodes, findParentSeriesUrl } = episodesLib;
const {
  normalizeTitle,
  cleanTitleVariant,
  extractYear,
  scoreTitleMatch,
  collectUniqueTitles,
  matchCandidateTitle,
  parseExternalId,
} = titleMatchLib;

// Parser version written by the sync; metas scraped with an older parser (or never scraped) get their
// episode list rebuilt live from the source page so every season and episode shows up in order.
const EP_PARSER_VERSION = 6;
const LIVE_EPISODES_TTL_MS = 20 * 60 * 1000;
const liveEpisodesCache = new Map();

function isHomepageUrl(u) {
  try {
    return /^\/(?:main|home|index\.(?:php|html?))?\/?$/i.test(new URL(String(u)).pathname);
  } catch (_) {
    return true;
  }
}

function needsLiveEpisodes(meta, id) {
  if (!meta) return false;
  if (/^tt\d+$/i.test(String(id || "")) || /^(?:cine|cee|cinebymom|egybeest|egyseed|shooflive)_/i.test(String(id || ""))) return false;
  const vids = Array.isArray(meta.videos) ? meta.videos : [];
  if (hasIncompleteEpisodes(vids)) return true;
  if (!vids.some((v) => v && v.episodeUrl)) return true;
  if (meta.website && isHomepageUrl(meta.website)) return true;
  return !meta.episodesScraped || !(Number(meta.epParserV) >= EP_PARSER_VERSION);
}

async function resolveSeriesPageUrl(meta, id) {
  if (meta && meta.website && /^https?:\/\//i.test(meta.website) && !isHomepageUrl(meta.website)) {
    return meta.website;
  }
  if (meta && Array.isArray(meta.videos)) {
    const withUrl = meta.videos.filter((v) => v && v.episodeUrl && /^https?:\/\//i.test(v.episodeUrl) && !isHomepageUrl(v.episodeUrl));
    if (withUrl.length > 0) {
      return withUrl[withUrl.length - 1].episodeUrl;
    }
  }
  const sId = String(id || "");
  if (sId.startsWith("qdrama_")) {
    const slugTitle = decodeIdSlug(sId.slice(7)).replace(/[-_]+/g, " ").trim();
    const qTitles = (meta && meta.name) ? [meta.name, slugTitle] : [slugTitle];
    return await resolveQdramaPageUrl(qTitles, null);
  }
  return reconstructTargetUrl(sId);
}

function mergeEpisodeLists(primary, secondary) {
  const byKey = new Map();
  for (const list of [secondary || [], primary || []]) {
    for (const e of list) {
      if (!e || !e.url) continue;
      const key = `${Number(e.season) || 1}:${Number(e.episode) || 1}`;
      byKey.set(key, e);
    }
  }
  return [...byKey.values()].sort((a, b) => (a.season - b.season) || (a.episode - b.episode));
}

async function scrapePaginatedEpisodes(firstPage, seriesTitle, maxPages = 6) {
  if (!firstPage || !firstPage.text || isHomepageUrl(firstPage.url)) return [];
  const origin = new URL(firstPage.url).origin;
  const opts = { selfUrl: firstPage.url, seriesTitle };
  let allHtml = firstPage.text;
  let eps = extractEpisodes(allHtml, origin, opts);
  let next = nextEpisodesPage(firstPage.text, origin);
  const visited = new Set([firstPage.url]);
  for (let guard = 0; next && guard < maxPages; guard++) {
    if (visited.has(next)) break;
    visited.add(next);
    const more = await fetchTextSafe(next, firstPage.url, 4500);
    if (!more || !more.text) break;
    allHtml += "\n" + more.text;
    const updated = extractEpisodes(allHtml, origin, opts);
    if (updated.length <= eps.length) break;
    eps = updated;
    next = nextEpisodesPage(more.text, origin);
  }
  return eps;
}

function parseEgySeedEpisodes(html) {
  const s = String(html || "");
  if (!s) return [];
  const gridIdx = s.indexOf('class="episodes-grid"');
  const scope = gridIdx !== -1
    ? s.slice(gridIdx, s.indexOf("</section>", gridIdx) !== -1 ? s.indexOf("</section>", gridIdx) : gridIdx + 40000)
    : s;
  const byKey = new Map();
  const re = /<a\b([^>]*href=["'](https?:\/\/egyseed\.org\/egyepisode-[^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(scope)) !== null) {
    const attrs = m[1] || "";
    const url = m[2];
    const inner = m[3] || "";
    let decodedUrl = url;
    try { decodedUrl = decodeURIComponent(url); } catch (_) {}
    const numSpanM = inner.match(/<span[^>]*class=["'][^"']*episode-number[^"']*["'][^>]*>\s*(\d+)\s*<\/span>/i);
    const ariaM = attrs.match(/aria-label=["'][^"']*?(?:الحلقة|حلقة|ep(?:isode)?)\s*(\d+)/i);
    const urlEpM = decodedUrl.match(/-e(\d+)\/?$/i);
    const epNum = numSpanM ? parseInt(numSpanM[1], 10)
      : (ariaM ? parseInt(ariaM[1], 10)
        : (urlEpM ? parseInt(urlEpM[1], 10) : NaN));
    if (!Number.isFinite(epNum) || epNum <= 0) continue;
    const sLabelM = (attrs + " " + inner.replace(/<[^>]+>/g, " ")).match(/(?:الموسم|season)\s*(\d+)/i);
    const sUrlM = decodedUrl.match(/-s(\d+)-e\d+\/?$/i);
    const sNum = sLabelM ? parseInt(sLabelM[1], 10) : (sUrlM ? parseInt(sUrlM[1], 10) : 1);
    const k = `${sNum}:${epNum}`;
    if (!byKey.has(k)) {
      byKey.set(k, {
        season: sNum,
        episode: epNum,
        title: `Episode ${epNum}`,
        url,
      });
    }
  }
  return [...byKey.values()].sort((a, b) => (a.season - b.season) || (a.episode - b.episode));
}

async function scrapeLiveEpisodes(pageUrl, seriesTitle) {
  if (!pageUrl || isHomepageUrl(pageUrl)) return [];
  const hit = liveEpisodesCache.get(pageUrl);
  if (hit && Date.now() - hit.t < LIVE_EPISODES_TTL_MS) return hit.eps;
  let eps = [];
  const page = await fetchTextSafe(pageUrl, null, 6000);
  if (page && page.text && !isHomepageUrl(page.url)) {
    if (/egyseed\.org/i.test(page.url || pageUrl)) {
      eps = parseEgySeedEpisodes(page.text);
    } else {
      eps = await scrapePaginatedEpisodes(page, seriesTitle, 6);
    }
    // If we landed on an episode page that only lists 1-2 nearby episodes, follow the parent series link
    if (hasIncompleteEpisodes(eps)) {
      const parentUrl = findParentSeriesUrl(page.text, page.url, seriesTitle);
      if (parentUrl && parentUrl !== page.url) {
        const parentPage = await fetchTextSafe(parentUrl, page.url, 5500);
        if (parentPage && parentPage.text && !isHomepageUrl(parentPage.url)) {
          const parentEps = await scrapePaginatedEpisodes(parentPage, seriesTitle, 6);
          if (parentEps.length > 0) eps = mergeEpisodeLists(parentEps, eps);
        }
      }
    }
  }
  liveEpisodesCache.set(pageUrl, { t: Date.now(), eps });
  if (liveEpisodesCache.size > 300) liveEpisodesCache.delete(liveEpisodesCache.keys().next().value);
  return eps;
}

// Rebuilds meta.videos from the live source page when the stored list is missing, partial or unordered.
async function enrichMetaEpisodes(meta, id) {
  if (!needsLiveEpisodes(meta, id)) return meta;
  const pageUrl = await resolveSeriesPageUrl(meta, id);
  if (!pageUrl) return meta;
  const eps = await scrapeLiveEpisodes(pageUrl, meta.name);
  const current = Array.isArray(meta.videos) ? meta.videos.filter((v) => v && v.episodeUrl) : [];
  if (eps.length === 0) return meta;
  const thumb = meta.poster;
  const byKey = new Map();
  for (const v of current) {
    const s = Number.isFinite(Number(v.season)) ? Number(v.season) : 1;
    const e = Number.isFinite(Number(v.episode)) ? Number(v.episode) : 1;
    byKey.set(`${s}:${e}`, { ...v, season: s, episode: e });
  }
  for (const e of eps) {
    const k = `${e.season}:${e.episode}`;
    byKey.set(k, {
      id: `${id}:${e.season}:${e.episode}`,
      title: e.title,
      season: e.season,
      episode: e.episode,
      thumbnail: thumb,
      episodeUrl: e.url,
    });
  }
  meta.website = pageUrl;
  meta.videos = [...byKey.values()].sort((a, b) => (a.season - b.season) || (a.episode - b.episode));
  meta.episodesScraped = true;
  meta.epParserV = EP_PARSER_VERSION;
  return meta;
}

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
  return normalizeTitle(s);
}

function encodeHeaderUrl(url) {
  const s = String(url || "");
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) continue;
    if (code <= 0x7e) {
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

function sanitizeHeaderMap(headers) {
  if (!headers || typeof headers !== "object") return headers;
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    if (v == null) continue;
    out[k] = typeof v === "string" ? encodeHeaderUrl(v) : v;
  }
  return out;
}

function isJunkMediaUrl(u) {
  const s = String(u || "").toLowerCase();
  if (!s.startsWith("http")) return true;
  if (/media-imdb\.com|imdb\.com|youtube\.com|youtu\.be|doubleclick|googlesyndication/i.test(s)) return true;
  if (/\/(?:ads?|vast|preroll|trailer|teaser|promo|sample)\b|\/uploads\/v\.mp4/i.test(s)) return true;
  if (/#intent;|package=com\.mxtech/i.test(s)) return true;
  if (/^https?:\/\/[^/?#]+\.(?:mp4|m3u8)(?:[/?#]|$)/i.test(s)) return true;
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
  if (/2160p|\b4k\b|uhd|3840x\d{3,4}/i.test(s)) return "2160p";
  if (/1440p|\b2k\b|2560x\d{3,4}/i.test(s)) return "1440p";
  if (/1080p|(?:^|[^0-9])1080(?=$|[^0-9])|fhd|full[\s._-]*hd|1920x\d{3,4}/i.test(s)) return "1080p";
  if (/720p|\bhd\b/i.test(s)) return "720p";
  if (/480p|\bsd\b/i.test(s)) return "480p";
  if (/360p/i.test(s)) return "360p";
  if (/320p/i.test(s)) return "320p";
  if (/240p/i.test(s)) return "240p";
  return "720p";
}

function qualityRank(q) {
  const s = String(q || "").toLowerCase();
  if (s.includes("2160") || s.includes("4k")) return 2160;
  if (s.includes("1440") || s.includes("2k")) return 1440;
  if (s.includes("1080")) return 1080;
  if (s.includes("720")) return 720;
  if (s.includes("480")) return 480;
  if (s.includes("360")) return 360;
  if (s.includes("320")) return 320;
  if (s.includes("240")) return 240;
  if (s.includes("auto")) return 50;
  return 0;
}

const QESEN_SERVERS = {
  "arab hd": "https://arabhd.onl/embed-{id}.html",
  "estream": "https://arabveturk.com/embed-{id}.html",
  "box": "https://youdboox.com/embed-{id}.html",
  "now": "https://extreamnow.org/embed-{id}.html",
  "red hd": "https://iplayerhls.com/e/{id}",
  "pro hd": "https://w.larhu.website/play.php?id={id}",
  "ok": "https://ok.ru/videoembed/{id}",
};

function decodeB64(str) {
  try {
    const clean = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
    return atob(clean);
  } catch (_) {
    return "";
  }
}

function isNonEmbedAsset(u) {
  return /\.(?:webp|jpg|jpeg|png|gif|svg|ico|css|js|woff2?|ttf)(?:[?#]|$)|\/wp-content\/(?:uploads|themes|plugins)\/|(?:a-ads\.com|cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|iconscout\.com|googletagmanager|googlesyndication|doubleclick|facebook\.com|google\.com|youtube\.com|youtu\.be|imdb\.com)/i.test(String(u || ""));
}

function unpackDeanEdwards(source) {
  const m = String(source || "").match(/}\s*\(\s*(['"])((?:\\\1|(?!\1)[\s\S])*)\1\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])((?:\\\5|(?!\5)[\s\S])*)\5\.split\(['"]\|['"]\)/);
  if (!m) return "";
  let p = m[2].replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  const a = parseInt(m[3], 10);
  const c = parseInt(m[4], 10);
  const k = m[6].split("|");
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

const PROXY_POSTER_HOST_RE = /(?:^|\.)egybeest\.(?:com|cam|net|org|tv)$/i;
const BETTER_POSTERS_BASE = "https://btttr.cc";
const BETTER_POSTERS_ROUTE = "poster-q"; // ratings + genre (bottom) + trend tags + quality tags (4K, DV, Atmos)

function extractImdbId(meta) {
  if (!meta || typeof meta !== "object") return null;
  for (const val of [meta.imdb_id, meta.id]) {
    if (!val) continue;
    const s = String(val).trim();
    const m = s.match(/^(?:imdb:)?(tt\d{5,})(?:$|:)/i);
    if (m) return m[1].toLowerCase();
  }
  return null;
}

function extractTmdbPosterId(meta) {
  if (!meta || typeof meta !== "object") return null;
  const media = meta.type === "movie" ? "movie" : "series";
  for (const val of [meta.tmdb_id, meta.id]) {
    if (!val) continue;
    const s = String(val).trim();
    const m = s.match(/^(?:tmdb:|cinebymom_)(\d+)(?:$|:)/i);
    if (m) return `tmdb:${media}-${m[1]}`;
  }
  return null;
}

function buildBetterPosterUrl(posterId) {
  const s = String(posterId || "").trim().toLowerCase();
  const tm = s.match(/^tmdb:(movie|series)-(\d+)$/);
  if (tm) {
    return `${BETTER_POSTERS_BASE}/${BETTER_POSTERS_ROUTE}/tmdb/poster-default/${tm[1]}-${tm[2]}.jpg`;
  }
  return `${BETTER_POSTERS_BASE}/${BETTER_POSTERS_ROUTE}/imdb/poster-default/${s}.jpg`;
}

function rewritePosterUrl(rawUrl, workerOrigin) {
  if (!rawUrl || !workerOrigin) return rawUrl;
  try {
    const u = new URL(String(rawUrl));
    if (PROXY_POSTER_HOST_RE.test(u.hostname)) {
      return `${workerOrigin}/img?u=${encodeURIComponent(u.toString())}`;
    }
  } catch (_) {}
  return rawUrl;
}

function rewriteMetaPosters(meta, workerOrigin) {
  if (!meta || typeof meta !== "object" || !workerOrigin) return meta;
  let changed = false;
  const out = { ...meta };
  for (const field of ["poster", "background", "logo"]) {
    if (out[field]) {
      const next = rewritePosterUrl(out[field], workerOrigin);
      if (next !== out[field]) { out[field] = next; changed = true; }
    }
  }
  const bpId = extractImdbId(out) || extractTmdbPosterId(out);
  if (bpId) {
    const currentPoster = out.poster ? String(out.poster) : "";
    const isAlreadyBp = currentPoster.startsWith(`${workerOrigin}/poster?`) || currentPoster.startsWith(`${BETTER_POSTERS_BASE}/`);
    if (!isAlreadyBp) {
      const fbParam = currentPoster ? `&fb=${encodeURIComponent(currentPoster)}` : "";
      const nextPoster = `${workerOrigin}/poster?id=${encodeURIComponent(bpId)}${fbParam}`;
      if (nextPoster !== out.poster) { out.poster = nextPoster; changed = true; }
    }
  }
  if (Array.isArray(out.videos) && out.videos.length > 0) {
    let vChanged = false;
    const nextVideos = out.videos.map((v) => {
      if (v && v.thumbnail) {
        const nextThumb = rewritePosterUrl(v.thumbnail, workerOrigin);
        if (nextThumb !== v.thumbnail) { vChanged = true; return { ...v, thumbnail: nextThumb }; }
      }
      return v;
    });
    if (vChanged) { out.videos = nextVideos; changed = true; }
  }
  return changed ? out : meta;
}

function rewritePayloadPosters(payload, workerOrigin) {
  if (!payload || typeof payload !== "object" || !workerOrigin) return payload;
  if (Array.isArray(payload.metas)) {
    return { ...payload, metas: payload.metas.map((m) => rewriteMetaPosters(m, workerOrigin)) };
  }
  if (payload.meta) {
    return { ...payload, meta: rewriteMetaPosters(payload.meta, workerOrigin) };
  }
  return payload;
}

async function handleBetterPoster(request, posterIdParam, fallbackParam, ctx) {
  const posterId = String(posterIdParam || "").trim().toLowerCase();
  const isImdb = /^tt\d{5,}$/.test(posterId);
  const isTmdb = /^tmdb:(movie|series)-\d+$/.test(posterId);
  if (!isImdb && !isTmdb) {
    return new Response("Invalid poster id", { status: 400, headers: CORS_HEADERS });
  }

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheUrl = new URL(request.url);
  const bpCacheKey = new Request(`${cacheUrl.origin}/poster?id=${encodeURIComponent(posterId)}`, { method: "GET" });
  if (cache) {
    const cached = await cache.match(bpCacheKey);
    if (cached) return cached;
  }

  const bpUrl = buildBetterPosterUrl(posterId);
  try {
    const r = await fetchWithTimeout(bpUrl, {
      headers: {
        "User-Agent": UA,
        Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      },
      redirect: "follow",
    }, 4000);
    if (r && r.ok) {
      const ct = (r.headers.get("content-type") || "").toLowerCase();
      if (ct.startsWith("image/")) {
        const buf = await r.arrayBuffer();
        if (buf && buf.byteLength >= 200) {
          const resp = new Response(buf, {
            status: 200,
            headers: {
              ...CORS_HEADERS,
              "Content-Type": ct || "image/webp",
              "Cache-Control": "public, max-age=86400",
            },
          });
          if (cache && ctx && typeof ctx.waitUntil === "function") {
            ctx.waitUntil(cache.put(bpCacheKey, resp.clone()));
          }
          return resp;
        }
      }
    }
  } catch (_) {}

  let fbUrl = null;
  if (fallbackParam) {
    try {
      const parsed = new URL(String(fallbackParam));
      if (/^https?:$/i.test(parsed.protocol) && !(parsed.origin === cacheUrl.origin && parsed.pathname === "/poster")) {
        fbUrl = parsed.toString();
      }
    } catch (_) {}
  }
  if (!fbUrl && isImdb) {
    fbUrl = `https://images.metahub.space/poster/medium/${posterId}/img`;
  }
  if (!fbUrl) {
    return new Response("Poster unavailable", { status: 404, headers: CORS_HEADERS });
  }
  return new Response(null, {
    status: 302,
    headers: {
      ...CORS_HEADERS,
      Location: fbUrl,
      "Cache-Control": "public, max-age=3600",
    },
  });
}

async function handleImageProxy(request, targetUrl, ctx) {
  if (!targetUrl) return new Response("Missing url", { status: 400, headers: CORS_HEADERS });
  let parsed;
  try { parsed = new URL(targetUrl); } catch (_) {
    return new Response("Invalid url", { status: 400, headers: CORS_HEADERS });
  }
  if (!/^https?:$/i.test(parsed.protocol) || !PROXY_POSTER_HOST_RE.test(parsed.hostname)) {
    return new Response("Forbidden host", { status: 403, headers: CORS_HEADERS });
  }

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(request.url, { method: "GET" });
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  const tryFetchImg = async (u, hdrs, ms) => {
    try {
      const r = await fetchWithTimeout(u, { headers: hdrs, redirect: "follow" }, ms);
      if (!r || !r.ok) return null;
      const ct = (r.headers.get("content-type") || "").toLowerCase();
      if (!ct.startsWith("image/")) return null;
      const buf = await r.arrayBuffer();
      if (!buf || buf.byteLength < 200) return null;
      return { buf, ct };
    } catch (_) {
      return null;
    }
  };

  let img = await tryFetchImg(targetUrl, {
    "User-Agent": UA,
    Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    Referer: `${parsed.origin}/`,
  }, 5000);

  if (!img) {
    const imdbM = targetUrl.match(/\/imdb\/(tt\d+)/i);
    if (imdbM) {
      img = await tryFetchImg(`https://images.metahub.space/poster/medium/${imdbM[1]}/img`, {
        "User-Agent": UA,
        Accept: "image/*,*/*;q=0.8",
      }, 4000);
    }
  }

  if (!img) {
    img = await tryFetchImg(`https://wsrv.nl/?url=${encodeURIComponent(targetUrl)}&w=500&output=jpg`, {
      "User-Agent": UA,
      Accept: "image/*,*/*;q=0.8",
    }, 4500);
  }

  if (!img) {
    return new Response("Poster unavailable", { status: 502, headers: CORS_HEADERS });
  }

  const resp = new Response(img.buf, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": img.ct || "image/jpeg",
      "Cache-Control": "public, max-age=604800, immutable",
    },
  });
  if (cache && ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(cache.put(cacheKey, resp.clone()));
  }
  return resp;
}

// In-isolate LRU cache, singleflight request coalescing, and dead-host circuit breaker
const JSON_MEM_CACHE = new Map();
const IN_FLIGHT_JSON = new Map();
const HOST_HEALTH = new Map(); // host -> { fails: number, openUntil: number }
const STREAM_MEM_CACHE = new Map();
const STREAM_IN_FLIGHT = new Map(); // stream request key -> Promise<{ streams, ttlSec }>

function cacheGet(map, key) {
  const hit = map.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.exp) {
    map.delete(key);
    return undefined;
  }
  return hit.val;
}

function cacheSet(map, key, val, ttlMs, maxEntries = 400) {
  if (map.size >= maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, { val, exp: Date.now() + ttlMs });
}

function getHostKey(url) {
  try {
    return new URL(String(url)).hostname.toLowerCase();
  } catch (_) {
    return "";
  }
}

function isHostCircuitOpen(url) {
  const host = getHostKey(url);
  if (!host) return false;
  const h = HOST_HEALTH.get(host);
  if (!h) return false;
  if (h.openUntil && Date.now() < h.openUntil) return true;
  if (h.openUntil && Date.now() >= h.openUntil) {
    h.openUntil = 0;
    h.fails = Math.max(0, h.fails - 1);
  }
  return false;
}

function recordHostOutcome(url, ok) {
  const host = getHostKey(url);
  if (!host || host.includes("githubusercontent.com") || host.includes("themoviedb.org")) return;
  if (ok) {
    HOST_HEALTH.delete(host);
    return;
  }
  const h = HOST_HEALTH.get(host) || { fails: 0, openUntil: 0 };
  h.fails += 1;
  // Open circuit for 60s after 3 consecutive failures/timeouts on the same host
  if (h.fails >= 3) h.openUntil = Date.now() + 60 * 1000;
  if (HOST_HEALTH.size > 300) HOST_HEALTH.delete(HOST_HEALTH.keys().next().value);
  HOST_HEALTH.set(host, h);
}

async function withEdgeCache(request, ctx, ttlSec, producer) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = request ? new Request(request.url, { method: "GET" }) : null;
  if (cache && cacheKey) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }
  const resp = await producer();
  if (cache && cacheKey && resp && resp.status === 200 && ttlSec > 0 && ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(cache.put(cacheKey, resp.clone()));
  }
  return resp;
}

// Runs promises in parallel and resolves early once at least one non-empty result arrives
// (after a short grace window for other fast servers), never stalling on dead/hanging hosts.
function settleFast(promises, { graceMs = 800, maxMs = 3600 } = {}) {
  if (!Array.isArray(promises) || promises.length === 0) return Promise.resolve([]);
  return new Promise((resolve) => {
    const results = new Array(promises.length);
    let settledCount = 0;
    let done = false;
    let graceTimer = null;

    const finish = () => {
      if (done) return;
      done = true;
      if (graceTimer) clearTimeout(graceTimer);
      clearTimeout(hardTimer);
      const out = [];
      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        if (Array.isArray(r)) out.push(...r);
        else if (r) out.push(r);
      }
      resolve(out);
    };

    const hardTimer = setTimeout(finish, maxMs);

    promises.forEach((p, idx) => {
      Promise.resolve(p)
        .then((val) => {
          results[idx] = val;
          const hasData = Array.isArray(val) ? val.length > 0 : Boolean(val);
          if (hasData && !graceTimer && !done) {
            graceTimer = setTimeout(finish, graceMs);
          }
        })
        .catch(() => {})
        .finally(() => {
          settledCount++;
          if (settledCount >= promises.length) finish();
        });
    });
  });
}

const DISCOVERY_SUBREQUEST_LIMIT = 36;
const SUBREQUEST_LIMIT = 43;
let ACTIVE_REQUESTS = 0;
let SUBREQ_USED = 0;

function hasSubrequestBudget(reserve = 0) {
  return SUBREQ_USED + reserve < DISCOVERY_SUBREQUEST_LIMIT;
}

function consumeSubrequest(isProbe = false) {
  const cap = isProbe ? SUBREQUEST_LIMIT : DISCOVERY_SUBREQUEST_LIMIT;
  if (SUBREQ_USED >= cap) return false;
  SUBREQ_USED += 1;
  return true;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 4500, isProbe = false) {
  if (!consumeSubrequest(isProbe)) {
    const err = new Error("SubrequestBudgetExhausted");
    err.name = "AbortError";
    throw err;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonSafe(url, timeoutMs = 4000) {
  if (isHostCircuitOpen(url)) return null;
  try {
    const res = await fetchWithTimeout(url, { headers: { "User-Agent": UA, Accept: "application/json" } }, timeoutMs);
    if (!res.ok) {
      if (res.status >= 500 || res.status === 403 || res.status === 429) recordHostOutcome(url, false);
      return null;
    }
    recordHostOutcome(url, true);
    return await res.json();
  } catch (_) {
    recordHostOutcome(url, false);
    return null;
  }
}

async function fetchJsonCached(url, ttlMs = 300000, timeoutMs = 3500) {
  const hit = cacheGet(JSON_MEM_CACHE, url);
  if (hit !== undefined) return hit;
  if (IN_FLIGHT_JSON.has(url)) return IN_FLIGHT_JSON.get(url);
  const p = fetchJsonSafe(url, timeoutMs)
    .then((data) => {
      // Negative-cache 404/null briefly (30s) so repeated misses don't hammer upstream
      cacheSet(JSON_MEM_CACHE, url, data, data != null ? ttlMs : Math.min(ttlMs, 30000), 500);
      return data;
    })
    .finally(() => {
      IN_FLIGHT_JSON.delete(url);
    });
  IN_FLIGHT_JSON.set(url, p);
  return p;
}

function extractCookieHeader(headers) {
  if (!headers) return "";
  try {
    if (typeof headers.getSetCookie === "function") {
      return headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    }
    const sc = headers.get("set-cookie");
    if (sc) return sc.split(",").map((c) => c.trim().split(";")[0]).join("; ");
  } catch (_) {}
  return "";
}

async function fetchTextSafe(url, referer, timeoutMs = 4500, isReserved = false, cookieHeader = "") {
  if (isHostCircuitOpen(url)) return null;
  try {
    const isAlooy = isAlooyHost(url);
    const headers = isAlooy
      ? {
          "User-Agent": MOBILE_UA,
          "sec-ch-ua": ALOOY_SEC_CH_UA,
          "sec-ch-ua-mobile": "?1",
          "sec-ch-ua-platform": '"Android"',
          "Upgrade-Insecure-Requests": "1",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/jxl,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
          "Sec-Fetch-Site": referer ? "same-origin" : "cross-site",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-User": "?1",
          "Sec-Fetch-Dest": "document",
          "Accept-Language": "ar-IQ,ar;q=0.9,en-US;q=0.8,en;q=0.7",
          priority: "u=0, i",
        }
      : { "User-Agent": UA, Accept: "text/html,*/*", "Accept-Language": "ar,en-US;q=0.9,en;q=0.8" };
    if (referer) headers.Referer = encodeHeaderUrl(referer);
    if (cookieHeader) headers.Cookie = cookieHeader;
    const res = await fetchWithTimeout(encodeHeaderUrl(url), { headers, redirect: "follow" }, timeoutMs, isReserved);
    if (!res.ok) {
      if (res.status >= 500 || res.status === 403 || res.status === 429) recordHostOutcome(url, false);
      return null;
    }
    recordHostOutcome(url, true);
    return { text: await res.text(), url: res.url || url, cookie: extractCookieHeader(res.headers) };
  } catch (_) {
    recordHostOutcome(url, false);
    return null;
  }
}

async function fetchJsonPost(url, body, referer, timeoutMs = 6000) {
  try {
    const headers = {
      "User-Agent": UA,
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      Accept: "application/json, text/plain, */*",
    };
    if (referer) headers.Referer = encodeHeaderUrl(referer);
    const res = await fetchWithTimeout(encodeHeaderUrl(url), { method: "POST", headers, body, redirect: "follow" }, timeoutMs);
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

async function fetchTextPost(url, body, referer, timeoutMs = 6000) {
  try {
    const headers = {
      "User-Agent": UA,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "text/html,*/*",
    };
    if (referer) headers.Referer = encodeHeaderUrl(referer);
    const res = await fetchWithTimeout(encodeHeaderUrl(url), { method: "POST", headers, body, redirect: "follow" }, timeoutMs);
    if (!res.ok) return null;
    return { text: await res.text(), url: res.url || url };
  } catch (_) {
    return null;
  }
}

function collectCandidateEmbeds(html, pageUrl) {
  const embeds = [];
  let pageHost = "";
  let pageNoHash = "";
  try {
    const pu = new URL(pageUrl);
    pageHost = pu.hostname.toLowerCase();
    pageNoHash = `${pu.origin}${pu.pathname}`.toLowerCase();
  } catch (_) {}
  const pushEmbed = (raw, allowSameHost = true) => {
    if (!raw || embeds.length >= 16) return;
    const b64P = String(raw).match(/[?&](?:url|id)=(aHR0cHM[A-Za-z0-9+/=%_-]+)/);
    if (b64P) {
      const dec = decodeB64(decodeURIComponent(b64P[1])).trim();
      if (/^https?:\/\//i.test(dec)) { pushEmbed(dec, true); return; }
    }
    const u = absUrl(raw, pageUrl);
    if (!u || !u.startsWith("http") || u.includes("about:blank") || isNonEmbedAsset(u) || embeds.includes(u)) return;
    try {
      const parsed = new URL(u);
      const uNoHash = `${parsed.origin}${parsed.pathname}`.toLowerCase();
      // Never re-fetch the same page or loop on same-host episode/series pages
      if (pageNoHash && uNoHash === pageNoHash && !/[?&](?:embed|player|serv)=/i.test(parsed.search)) return;
      if (!allowSameHost && pageHost && parsed.hostname.toLowerCase() === pageHost && !/(?:embed|player|watch\.php|go\.php)/i.test(u)) return;
    } catch (_) { return; }
    embeds.push(u);
  };
  for (const m of html.matchAll(/(?:<iframe[^>]+(?:data-src|src)|data-(?:embed-url|embed|watch|server|url|iframe|video))=["']([^"']+)["']/gi)) {
    pushEmbed(m[1], false);
  }
  for (const m of html.matchAll(/loadIframe\s*\([^,]+,\s*["'](https?:\/\/[^"']+)["']\)/gi)) {
    pushEmbed(m[1], true);
  }
  for (const m of html.matchAll(/data-link=["']([^"']+)["']/gi)) {
    const rev = m[1].split("&")[0].split("").reverse().join("");
    const bi = rev.indexOf("aHR0cHM6");
    if (bi !== -1) {
      const dec = decodeB64(rev.slice(bi)).trim();
      if (/^https?:\/\//i.test(dec)) pushEmbed(dec, true);
    } else if (m[1].startsWith("http")) {
      pushEmbed(m[1], false);
    }
  }
  for (const m of html.matchAll(/"(?:Embed|embed|EmbedUrl|url)"\s*:\s*"(aHR0cHM[A-Za-z0-9+/=\\]+)"/g)) {
    const dec = decodeB64(m[1].replace(/\\\//g, "/")).trim();
    if (/^https?:\/\//i.test(dec)) pushEmbed(dec, true);
  }
  for (const m of html.matchAll(/href=["']([^"']*[?&]post=([A-Za-z0-9+/=%]+)[^"']*)["']/gi)) {
    try {
      const qJson = JSON.parse(decodeB64(decodeURIComponent(m[2])));
      for (const s of (qJson && qJson.servers) || []) {
        const sId = String(s.id || "").trim();
        const tpl = QESEN_SERVERS[String(s.name || "").toLowerCase().trim()];
        if (tpl && sId) pushEmbed(tpl.replace("{id}", encodeURIComponent(sId)), true);
      }
      pushEmbed(m[1], false);
    } catch (_) {}
  }
  for (const m of html.matchAll(/href=["'](https?:\/\/[^"']+\/(?:e|d|v|f|embed|embed-[^"'/]+)\/?[A-Za-z0-9_-]*[^"']*)["']/gi)) {
    try {
      const h = new URL(m[1]).hostname.toLowerCase();
      if (h !== pageHost && !/twitter|whatsapp|telegram|pinterest/i.test(h)) {
        pushEmbed(m[1].replace(/\/d\/([A-Za-z0-9]+).*$/, "/e/$1"), true);
      }
    } catch (_) {}
  }
  return embeds;
}

function extractMediaUrls(html, pageUrl, qualityOverride) {
  const out = [];
  if (!html) return out;
  const clean = html.replace(/\\\//g, "/");
  const push = (url, ctx, label) => {
    const cleaned = String(url || "").split(/#intent;/i)[0];
    let u = absUrl(cleaned, pageUrl);
    if (!u || isJunkMediaUrl(u)) return;
    // Matches re-3arabi Akwam.kt: *.dl365s.com / downet.net serve an incomplete TLS chain on HTTPS.
    if (/^https:\/\/[^/]*(?:dl365s\.com|downet\.net)\//i.test(u)) {
      u = u.replace(/^https:\/\//i, "http://");
    }
    if (out.some((x) => x.url === u)) return;
    out.push({ url: u, quality: qualityOverride || detectQuality(u, ctx), referer: pageUrl, label });
  };

  for (const m of clean.matchAll(/<(?:source|video)[^>]*src=["']([^"']+)["'][^>]*>/gi)) {
    if (/\.(?:m3u8|mp4)/i.test(m[1])) {
      const sz = m[0].match(/size=["']?(\d+)["']?/i);
      push(m[1], sz ? sz[1] + "p" : m[0], "Direct");
    }
  }
  for (const m of clean.matchAll(/\{[^{}]*file\s*:\s*["']([^"']+\.(?:m3u8|mp4)[^"']*)["'][^{}]*label\s*:\s*["']([^"']+)["'][^{}]*\}/gi)) {
    push(m[1], m[2], "Direct");
  }
  for (const m of clean.matchAll(/\{[^{}]*label\s*:\s*["']([^"']+)["'][^{}]*file\s*:\s*["']([^"']+\.(?:m3u8|mp4)[^"']*)["'][^{}]*\}/gi)) {
    push(m[2], m[1], "Direct");
  }
  for (const m of clean.matchAll(/eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,\s*[dr]\s*\)[\s\S]*?\.split\(['"]\|['"]\)[^)]*\)\)/gi)) {
    const unp = unpackDeanEdwards(m[0]);
    for (const u of unp.match(/https?:\/\/[^\s"'<>\\]+\/[^\s"'<>\\]*\.(?:m3u8|mp4)(?=$|[?#\s"'<>\\])[^\s"'<>\\]*/gi) || []) {
      push(u, unp, "Packed");
    }
  }
  for (const m of clean.matchAll(/atob\s*\(\s*["']([A-Za-z0-9+/=]{20,})["']\s*\)/gi)) {
    const dec = decodeB64(m[1]);
    for (const u of dec.match(/https?:\/\/[^\s"'<>\\]+\/[^\s"'<>\\]*\.(?:m3u8|mp4)(?=$|[?#\s"'<>\\])[^\s"'<>\\]*/gi) || []) {
      push(u, dec, "Decoded");
    }
  }
  for (const u of clean.match(/https?:\/\/[^\s"'<>\\]+\/[^\s"'<>\\]*\.(?:m3u8|mp4)(?=$|[?#\s"'<>\\])[^\s"'<>\\]*/gi) || []) {
    push(u, "", "Stream");
  }
  return out;
}

function decodeVoePayload(html) {
  const m = String(html || "").match(/<script[^>]*type=["']application\/json["'][^>]*>\s*\[\s*"([^"]{40,})"\s*\]\s*<\/script>/i);
  if (!m || !m[1]) return null;
  try {
    let step = m[1].replace(/[a-zA-Z]/g, (c) => {
      const base = c <= "Z" ? 65 : 97;
      return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
    });
    step = step.replace(/(@\$|\^\^|~@|%\?|\*~|!!|#&)/g, "");
    const b1 = atob(step);
    let shifted = "";
    for (let i = 0; i < b1.length; i++) shifted += String.fromCharCode(b1.charCodeAt(i) - 3);
    const rev = shifted.split("").reverse().join("");
    const jsonStr = atob(rev);
    return JSON.parse(jsonStr);
  } catch (_) {
    return null;
  }
}

async function resolveEmbedPage(embUrl, referer, label, qualityOverride, allowHop = true) {
  if (isHostCircuitOpen(embUrl)) return [];
  const ePage = await fetchTextSafe(embUrl, referer, 4200);
  if (!ePage || !ePage.text) {
    recordHostOutcome(embUrl, false);
    return [];
  }
  recordHostOutcome(embUrl, true);
  let finalUrl = ePage.url;
  let pageText = ePage.text;

  // Voe JS redirect + obfuscated JSON payload
  if (allowHop && /window\.location\.href\s*=\s*['"]https?:\/\/[^'"]+\/e\/[^'"]+['"]/i.test(pageText) && pageText.length < 2500) {
    const redirM = pageText.match(/window\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/i);
    if (redirM && redirM[1] && redirM[1] !== finalUrl) {
      const rPage = await fetchTextSafe(redirM[1], finalUrl, 4500);
      if (rPage && rPage.text) {
        finalUrl = rPage.url || redirM[1];
        pageText = rPage.text;
      }
    }
  }
  if (/<script[^>]*type=["']application\/json["'][^>]*>\s*\[\s*"[^"]{40,}"\s*\]/i.test(pageText)) {
    const voeData = decodeVoePayload(pageText);
    if (voeData && (voeData.source || voeData.direct_access_url)) {
      const voeOut = [];
      if (voeData.source && !isJunkMediaUrl(voeData.source)) {
        voeOut.push({ url: voeData.source, quality: qualityOverride || detectQuality(voeData.source, ""), referer: finalUrl, label });
      }
      if (voeData.direct_access_url && !isJunkMediaUrl(voeData.direct_access_url)) {
        voeOut.push({ url: voeData.direct_access_url, quality: qualityOverride || detectQuality(voeData.direct_access_url, ""), referer: finalUrl, label });
      }
      if (voeOut.length > 0) return voeOut;
    }
  }

  // DoodStream /pass_md5/
  const doodM = ePage.text.match(/\/pass_md5\/[^'"\s]+/);
  if (doodM) {
    try {
      const orig = new URL(finalUrl).origin;
      const dBase = await fetchTextSafe(orig + doodM[0], finalUrl, 3000);
      if (dBase && /^https?:\/\//.test(dBase.text.trim())) {
        const tok = doodM[0].split("/").pop();
        return [{ url: `${dBase.text.trim()}12345abcde?token=${tok}&expiry=${Date.now()}`, quality: qualityOverride || "720p", referer: orig + "/", label }];
      }
    } catch (_) {}
  }

  // UkrCDN /api/videos/.../playback
  const pbM = ePage.text.replace(/\\\//g, "/").match(/https?:\/\/[^"'\s]+\/api\/videos\/[^"'\s]+\/playback[^"'\s]*/i);
  if (pbM) {
    const pbJson = await fetchJsonSafe(pbM[0], 3000);
    if (pbJson && pbJson.url && !isJunkMediaUrl(pbJson.url)) {
      return [{ url: pbJson.url, quality: qualityOverride || detectQuality(pbJson.url, ""), referer: finalUrl, label }];
    }
  }

  // MegaMax / MegaTukTuk Inertia partial reload (returns structured mirror list JSON)
  const inertiaM = ePage.text.match(/<script[^>]*data-page=["']app["'][^>]*>([\s\S]*?)<\/script>/i);
  if (inertiaM && allowHop && inertiaM[1].includes("files\\/mirror\\/video")) {
    try {
      const page = JSON.parse(inertiaM[1]);
      if (page && page.version && page.component) {
        const res = await fetchWithTimeout(encodeHeaderUrl(finalUrl), {
          headers: {
            "User-Agent": UA,
            Referer: encodeHeaderUrl(finalUrl),
            "X-Inertia": "true",
            "X-Inertia-Version": String(page.version),
            "X-Inertia-Partial-Component": String(page.component),
            "X-Inertia-Partial-Data": "streams",
            Accept: "text/html, application/xhtml+xml",
          },
          redirect: "follow",
        }, 4200);
        if (res && res.ok) {
          const iJson = await res.json();
          const tiers = (iJson && iJson.props && iJson.props.streams && Array.isArray(iJson.props.streams.data))
            ? iJson.props.streams.data
            : [];
          const mirrorJobs = [];
          const seenMirror = new Set();
          for (const tier of tiers) {
            const qLabel = qualityOverride || detectQuality(tier.resolution || tier.label || "", "");
            const mirrors = Array.isArray(tier.mirrors) ? tier.mirrors : [];
            // Prefer mirrors that resolve directly via packed JS or known extractors
            const ranked = mirrors
              .filter((mr) => mr && mr.link)
              .sort((a, b) => {
                const score = (d) => (/lulustream|earnvids|streamwish|filemoon|vidhide|dood/i.test(d) ? 2 : (/mixdrop|kraken/i.test(d) ? 0 : 1));
                return score(String(b.driver || "")) - score(String(a.driver || ""));
              });
            for (const mr of ranked) {
              const mUrl = absUrl(mr.link, finalUrl);
              if (!mUrl || seenMirror.has(mUrl)) continue;
              seenMirror.add(mUrl);
              mirrorJobs.push({ url: mUrl, quality: qLabel });
              if (mirrorJobs.length >= 4) break;
            }
            if (mirrorJobs.length >= 4) break;
          }
          if (mirrorJobs.length > 0) {
            const resolved = await awaitAllWithin(
              mirrorJobs.map((mj) => resolveEmbedPage(mj.url, finalUrl, label, mj.quality, false)),
              6000
            );
            if (resolved.length > 0) return resolved;
          }
        }
      }
    } catch (_) {}
  }

  let items = extractMediaUrls(ePage.text, finalUrl, qualityOverride).map((x) => ({ ...x, label }));
  if (items.length === 0 && allowHop) {
    let finalHost = "";
    try { finalHost = new URL(finalUrl).hostname.toLowerCase(); } catch (_) {}
    const innerList = collectCandidateEmbeds(ePage.text, finalUrl)
      .filter((u) => {
        if (u === finalUrl) return false;
        try {
          if (finalHost && new URL(u).hostname.toLowerCase() === finalHost && !/(?:embed|player)/i.test(u)) return false;
        } catch (_) { return false; }
        return true;
      })
      .slice(0, 2);
    if (innerList.length > 0) {
      items = await awaitAllWithin(
        innerList.map((inner) => resolveEmbedPage(inner, finalUrl, label, qualityOverride, false)),
        5500
      );
    }
  }
  return items;
}

async function expandHlsMaster(item) {
  if (!item || !item.url || !item.url.toLowerCase().includes(".m3u8")) return [item];
  const res = await fetchTextSafe(item.url, item.referer, 3500);
  if (!res || !res.text) return [item];
  if (!res.text.includes("#EXT-X-STREAM-INF")) {
    return res.text.includes("#EXTM3U") ? [{ ...item, _verified: true }] : [item];
  }
  const lines = res.text.split(/\r?\n/);
  const variants = [];
  const seenQ = new Set();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith("#EXT-X-STREAM-INF:")) continue;
    let nextUri = "";
    for (let j = i + 1; j < lines.length; j++) {
      const c = lines[j].trim();
      if (c && !c.startsWith("#")) { nextUri = c; i = j; break; }
    }
    if (!nextUri) continue;
    const resM = line.match(/RESOLUTION=(\d+)x(\d+)/i);
    const bwM = line.match(/BANDWIDTH=(\d+)/i);
    let q = "720p";
    if (resM) {
      const w = parseInt(resM[1], 10);
      const h = parseInt(resM[2], 10);
      q = (w >= 3600 || h >= 2000) ? "2160p"
        : (w >= 2400 || h >= 1300) ? "1440p"
        : (w >= 1800 || h >= 1000) ? "1080p"
        : (w >= 1200 || h >= 700) ? "720p"
        : (w >= 780 || h >= 460) ? "480p"
        : "360p";
    } else if (bwM) {
      const b = parseInt(bwM[1], 10);
      q = b >= 2500000 ? "1080p" : (b >= 1000000 ? "720p" : (b >= 500000 ? "480p" : "360p"));
    }
    const absUri = absUrl(nextUri, res.url || item.url);
    if (!absUri || seenQ.has(q)) continue;
    seenQ.add(q);
    variants.push({ url: absUri, quality: q, referer: item.referer, label: `${item.label} (${q})`, _verified: true });
  }
  if (variants.length > 1) variants.push({ ...item, quality: "Auto", label: `${item.label} (Auto)`, _verified: true });
  return variants.length > 0 ? variants : [{ ...item, _verified: true }];
}

async function resolveMySeedStreams(watchHtml, watchUrl) {
  const origin = new URL(watchUrl).origin;
  const csrfM = watchHtml.match(/csrf__token["']\s*:\s*["']([^"']+)["']/i);
  const postM = watchHtml.match(/data-post=["'](\d+)["']/i) || watchHtml.match(/psot_id\s*:\s*(\d+)/i);
  if (!csrfM || !postM) return [];
  const csrf = csrfM[1], postId = postM[1];
  const qs = [...new Set([...watchHtml.matchAll(/data-quality=["'](\d{3,4})["']/gi)].map((m) => m[1]))];
  const qualities = qs.length ? qs : ["1080", "720", "480"];
  return awaitAllWithin(qualities.map(async (q) => {
    const ws = await fetchJsonPost(`${origin}/get__watch__server/`, `post_id=${postId}&quality=${q}&server=0&csrf_token=${encodeURIComponent(csrf)}`, watchUrl, 6000);
    if (!ws || ws.type !== "success" || !ws.server) return [];
    const srvUrl = absUrl(String(ws.server).replace(/\\\//g, "/"), watchUrl);
    if (!srvUrl) return [];
    if (srvUrl.includes("/vids.php")) {
      const vRes = await fetchTextSafe(srvUrl, watchUrl, 6000);
      const gwM = vRes && vRes.text.match(/https?:\/\/[^"'\s]+\/player-gateway\.php[^"'\s]*/i);
      if (gwM) {
        const gwRes = await fetchTextSafe(gwM[0].replace(/&amp;/g, "&"), srvUrl, 6000);
        if (gwRes) return extractMediaUrls(gwRes.text, gwRes.url, `${q}p`).map((x) => ({ ...x, label: "MySeed Direct" }));
      }
      return [];
    }
    return resolveEmbedPage(srvUrl, watchUrl, "MySeed", `${q}p`, false);
  }), 10000);
}

async function resolve3iskkStreams(html, pageUrl) {
  const watchAnchorM = html.match(/<a[^>]*class=["'][^"']*single-watch-btn[^"']*["'][^>]*href=["']([^"']+)["']/i) ||
                       html.match(/<a[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*single-watch-btn[^"']*["']/i);
  if (watchAnchorM && watchAnchorM[1]) {
    const watchUrl = absUrl(watchAnchorM[1], pageUrl);
    const wPage = await fetchTextSafe(watchUrl, pageUrl, 6500);
    if (wPage && wPage.text) {
      const ifrM = wPage.text.match(/<iframe[^>]*src=["']([^"']*\?embed=true&(?:amp;)?id=(\d+)[^"']*)["']/i);
      if (ifrM && ifrM[2]) {
        const embBase = absUrl(ifrM[1].replace(/&amp;/g, "&").replace(/([?&]serv=)\d+/i, ""), wPage.url || watchUrl);
        const sep = embBase.includes("?") ? "&" : "?";
        const allServers = await awaitAllWithin([0, 1, 2, 3].map(async (s) => {
          const su = `${embBase}${sep}serv=${s}`;
          const sp = await fetchTextSafe(su, wPage.url || watchUrl, 6000);
          const inner = sp && sp.text.match(/<iframe[^>]*src=["']([^"']+)["']/i);
          if (!inner || !inner[1]) return [];
          const embUrl = absUrl(inner[1], su);
          return embUrl ? resolveEmbedPage(embUrl, su, `Server ${s + 1}`, null, true) : [];
        }), 10000);
        if (allServers.length > 0) return allServers;
      }
    }
  }

  const btnIdx = html.indexOf("single-watch-btn");
  if (btnIdx === -1) return [];
  const formStart = html.lastIndexOf("<form", btnIdx);
  const formHtml = html.slice(Math.max(0, formStart), btnIdx + 250);
  const actM = formHtml.match(/<form[^>]*action=["']([^"']+)["']/i);
  if (!actM) return [];
  const pairs = [];
  for (const m of formHtml.matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi)) {
    pairs.push(`${encodeURIComponent(m[1])}=${encodeURIComponent(m[2])}`);
  }
  pairs.push("submit=submit");
  const r1 = await fetchTextPost(actM[1], pairs.join("&"), pageUrl, 6500);
  const myUrlM = r1 && r1.text.match(/var\s+myUrl\s*=\s*["']([^"']+)["']/i);
  const newsM = r1 && r1.text.match(/myInput\.value\s*=\s*["']([^"']+)["']/i);
  if (!myUrlM || !newsM) return [];
  const r2 = await fetchTextPost(myUrlM[1], `news=${encodeURIComponent(newsM[1])}&u=&submit=submit`, r1.url, 6500);
  const ifrM = r2 && r2.text.match(/<iframe[^>]*src=["']([^"']+)["']/i);
  if (!ifrM) return [];
  const pat = ifrM[1].match(/^(https?:\/\/[^/]+\/embed\/)(\d+)\/(.*)$/i);
  const embUrls = pat ? [1, 2, 3].map((n) => `${pat[1]}${n}/${pat[3]}`) : [ifrM[1]];
  return awaitAllWithin(embUrls.map((u, idx) => resolveEmbedPage(u, r2.url, `Server ${idx + 1}`, null, true)), 10000);
}

async function resolveEshqStreams(html, pageUrl) {
  const origin = new URL(pageUrl).origin;
  const goIds = new Set([...html.matchAll(/go\.php\?id=(\d+)/gi)].map((m) => m[1]));
  const wM = html.match(/data-watch-url=["']([^"']+)["']/i);
  if (wM) {
    const wRes = await fetchTextSafe(absUrl(wM[1].replace(/&#038;/g, "&"), pageUrl), pageUrl, 6000);
    if (wRes) for (const m of wRes.text.matchAll(/go\.php\?id=(\d+)/gi)) goIds.add(m[1]);
  }
  const tasks = [];
  for (const id of [...goIds].slice(0, 1)) {
    for (const serv of [0, 1, 2]) {
      tasks.push((async () => {
        const goRef = `${origin}/go.php?id=${id}&serv=${serv}`;
        const d = await fetchJsonSafe(`${origin}/proxy.php?id=${id}&serv=${serv}&emb=true`, 6000);
        if (!d || !d.success) return [];
        if (d.stream_url && (d.type === "hls" || d.type === "mp4")) {
          return [{ url: d.stream_url, quality: detectQuality(d.stream_url, ""), referer: d.iframe_url || goRef, label: `Server ${serv + 1}` }];
        }
        return d.iframe_url ? await resolveEmbedPage(d.iframe_url, goRef, `Server ${serv + 1}`, null, false) : [];
      })());
    }
  }
  return awaitAllWithin(tasks, 10000);
}

async function resolveEgybeestStreams(html, watchUrl, initialCookie = "") {
  let keyM = html.match(/const\s+watchResolveKey\s*=\s*"([^"]+)"/);
  let csrfM = html.match(/const\s+csrfToken\s*=\s*"([^"]+)"/);
  const resolveM = html.match(/const\s+resolveUrl\s*=\s*"([^"]+)"/);
  const tokens = [...new Set([...html.matchAll(/data-token="([^"]+)"/g)].map((m) => m[1]))];
  if (!keyM || !csrfM || tokens.length === 0) return [];
  const origin = new URL(watchUrl).origin;
  const resolveEndpoint = resolveM ? resolveM[1].replace(/\\\//g, "/") : `${origin}/watch/resolve`;
  let cookie = initialCookie || "";

  // Only re-fetch watchUrl if we didn't already capture Set-Cookie from the first fetch
  if (!cookie) {
    try {
      const r0 = await fetchWithTimeout(encodeHeaderUrl(watchUrl), { headers: { "User-Agent": UA, Referer: encodeHeaderUrl(`${origin}/`) }, redirect: "follow" }, 3500);
      if (r0 && r0.headers) {
        cookie = extractCookieHeader(r0.headers);
        const freshHtml = await r0.text();
        const k2 = freshHtml.match(/const\s+watchResolveKey\s*=\s*"([^"]+)"/);
        const c2 = freshHtml.match(/const\s+csrfToken\s*=\s*"([^"]+)"/);
        const t2 = [...new Set([...freshHtml.matchAll(/data-token="([^"]+)"/g)].map((m) => m[1]))];
        if (k2 && c2 && t2.length) {
          keyM = k2;
          csrfM = c2;
          tokens.splice(0, tokens.length, ...t2);
        }
      }
    } catch (_) {}
  }

  const hdrs = {
    "User-Agent": UA,
    Accept: "application/json",
    "Content-Type": "application/json",
    "X-CSRF-TOKEN": csrfM[1],
    "X-Requested-With": "XMLHttpRequest",
    Referer: encodeHeaderUrl(watchUrl),
    Origin: origin,
    ...(cookie ? { Cookie: cookie } : {}),
  };

  // Pipeline top 3 tokens end-to-end (resolve -> mirror -> embed) to stay under Cloudflare's 50-subrequest limit
  return awaitAllWithin(tokens.slice(0, 3).map(async (tok, idx) => {
    try {
      const r = await fetchWithTimeout(resolveEndpoint, {
        method: "POST",
        headers: hdrs,
        body: JSON.stringify({ key: keyM[1], token: tok }),
      }, 6000);
      if (!r || !r.ok) return [];
      const j = await r.json();
      if (!j || !j.url) return [];
      const mu = absUrl(j.url, origin);
      const mr = await fetchWithTimeout(mu, {
        headers: { "User-Agent": UA, Referer: encodeHeaderUrl(watchUrl), ...(cookie ? { Cookie: cookie } : {}) },
        redirect: "follow",
      }, 6000);
      if (!mr || !mr.ok) return [];
      const mt = await mr.text();
      const ifrM = mt.match(/<iframe[^>]*src=["']([^"']+)["']/i);
      if (!ifrM || !ifrM[1]) return [];
      const embUrl = absUrl(ifrM[1], mr.url || mu);
      if (!embUrl) return [];
      return await resolveEmbedPage(embUrl, mr.url || mu, `Server ${idx + 1}`, null, true);
    } catch (_) {
      return [];
    }
  }), 10000);
}

async function resolveEgySeedStreams(html, watchUrl) {
  const s = String(html || "");
  const tokens = [...new Set([...s.matchAll(/data-watch-token=["']([^"']+)["']/gi)].map((m) => m[1]))];
  if (tokens.length === 0) return [];
  const origin = new URL(watchUrl).origin;
  const epM = s.match(/playerEndpoint\s*=\s*["']([^"']+)["']/i);
  const endpoint = epM ? epM[1].replace(/\\\//g, "/") : `${origin}/wp-admin/admin-ajax.php`;
  const unwrapAlKaber = (loc) => {
    if (!loc) return null;
    const m = String(loc).match(/https?:\/\/view\.alkaber\.com\/url\?=(https?:\/\/.+)/i);
    return m ? m[1] : loc;
  };
  const priority = (u) => {
    const x = String(u || "").toLowerCase();
    if (/cdnplus|voe|vidmoly|mp4plus|ok\.ru/.test(x)) return 3;
    if (/vidspeeds|uqload|streamwish|filemoon|vidhide|lulustream|dood|anafast|vidoba/.test(x)) return 2;
    if (/1vid\.xyz/.test(x)) return 0;
    return 1;
  };

  // Resolve up to 10 tokens with redirect: "manual" to unwrap real embed URLs without burning subrequests on HTML bodies
  const resolved = (await Promise.all(tokens.slice(0, 10).map(async (tok, idx) => {
    try {
      const url = `${endpoint}?action=mz_watch_player&token=${encodeURIComponent(tok)}`;
      const r = await fetchWithTimeout(url, {
        headers: { "User-Agent": UA, Referer: encodeHeaderUrl(watchUrl) },
        redirect: "manual",
      }, 4500);
      if (!r) return null;
      let loc = r.headers && r.headers.get ? r.headers.get("location") : null;
      if (loc) loc = unwrapAlKaber(absUrl(loc, endpoint));
      if (!loc || !/^https?:\/\//i.test(loc)) return null;
      return { url: loc, idx, score: priority(loc) };
    } catch (_) {
      return null;
    }
  }))).filter(Boolean);

  const seenEmb = new Set();
  const candidates = resolved
    .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
    .filter((item) => {
      if (seenEmb.has(item.url)) return false;
      seenEmb.add(item.url);
      return true;
    })
    .slice(0, 5);

  if (candidates.length === 0) return [];
  return awaitAllWithin(
    candidates.map((c) => resolveEmbedPage(c.url, watchUrl, `Server ${c.idx + 1}`, null, true)),
    9000
  );
}

async function resolveShoofliveStreams(html, pageUrl) {
  const playerUrls = [...new Set([
    ...html.matchAll(/https?:\/\/shooof\.online\/(?:play|albaplayer)\/[^\s"'<>\\]+/gi),
  ].map((m) => m[0].replace(/&amp;/g, "&")))];
  if (playerUrls.length === 0) return [];
  const pPage = await fetchTextSafe(playerUrls[0], pageUrl, 6000);
  if (!pPage || !pPage.text) return [];
  const pUrl = pPage.url || playerUrls[0];
  let serverEntries = [];
  const spM = pPage.text.match(/<script[^>]*id=["']sp-data["'][^>]*>([\s\S]*?)<\/script>/i);
  if (spM && spM[1]) {
    try {
      const spJson = JSON.parse(spM[1]);
      if (spJson && Array.isArray(spJson.servers)) {
        serverEntries = spJson.servers
          .filter((s) => s && s.src && /^https?:\/\//i.test(s.src))
          .map((s, idx) => ({
            url: s.src.replace(/\\\//g, "/"),
            label: String(s.name || `Server ${idx + 1}`).trim(),
          }));
      }
    } catch (_) {}
  }
  if (serverEntries.length === 0) {
    serverEntries = collectCandidateEmbeds(pPage.text, pUrl).map((u, idx) => ({
      url: u,
      label: `Server ${idx + 1}`,
    }));
  }
  if (serverEntries.length === 0) return [];
  const rankShoofServer = (s) => {
    const n = `${s.label || ""} ${s.url || ""}`.toLowerCase();
    if (n.includes("cdnplus")) return 3;
    if (n.includes("voe")) return 2;
    if (n.includes("anafast") || n.includes("vidspeed")) return 1;
    return 0;
  };
  serverEntries.sort((a, b) => rankShoofServer(b) - rankShoofServer(a));
  const resolved = await awaitAllWithin(
    serverEntries.slice(0, 10).map((s) => resolveEmbedPage(s.url, pUrl, s.label, null, true)),
    7000
  );
  return resolved;
}

async function resolveLiveStreamsFromPage(pageUrl, labelPrefix) {
  let pageOriginRef = null;
  try { pageOriginRef = `${new URL(pageUrl).origin}/`; } catch (_) {}
  const page = await fetchTextSafe(pageUrl, pageOriginRef, 7500);
  if (!page || !page.text) return [];
  let html = page.text;
  let finalUrl = page.url;
  let pageCookie = page.cookie || "";
  let found = [];

  // 1. Site-specific extractors
  if (html.includes("watchResolveKey") && html.includes("data-token=")) {
    found = await resolveEgybeestStreams(html, finalUrl, pageCookie);
  } else if (html.includes("data-watch-token") && html.includes("mz_watch_player")) {
    found = await resolveEgySeedStreams(html, finalUrl);
  } else if (/shooof\.online\/(?:play|albaplayer)\//i.test(html)) {
    found = await resolveShoofliveStreams(html, finalUrl);
  } else if (html.includes("data-watch-url") || html.includes("go.php?id=")) {
    found = await resolveEshqStreams(html, finalUrl);
  } else if (html.includes("single-watch-btn") && !finalUrl.includes("al3sk")) {
    found = await resolve3iskkStreams(html, finalUrl);
  }

  // 2. Follow /watch/ or /servers/ sub-page (EgyBeest, EgySeed, MySeed, Aflaam, Akwam, ShoofLive, Al3sk ?do=watch)
  if (found.length === 0) {
    const watchLinkM = html.match(/<a[^>]*href=["'](https?:\/\/[^"']*\/(?:watch|servers)\/[^"'?#]*|[^"']*do=watch[^"']*)["']/i) ||
                       html.match(/<a[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*(?:watch_player|xtgo|link-show)[^"']*["']/i) ||
                       html.match(/<a[^>]*class=["'][^"']*(?:watch_player|xtgo|link-show)[^"']*["'][^>]*href=["']([^"']+)["']/i);
    if (watchLinkM && watchLinkM[1]) {
      const normalizedWatch = watchLinkM[1].replace(/([^:])\/\/watch\//i, "$1/watch/");
      const wUrl = absUrl(normalizedWatch, finalUrl);
      if (wUrl && wUrl !== finalUrl) {
        const wPage = await fetchTextSafe(wUrl, finalUrl, 7000, false, pageCookie);
        if (wPage && wPage.text) {
          if (wPage.text.includes("watchResolveKey") && wPage.text.includes("data-token=")) {
            found = await resolveEgybeestStreams(wPage.text, wPage.url, wPage.cookie || pageCookie);
          } else if (wPage.text.includes("data-watch-token") && wPage.text.includes("mz_watch_player")) {
            found = await resolveEgySeedStreams(wPage.text, wPage.url);
          } else if (wPage.text.includes("get__watch__server") || wPage.text.includes("data-qu=")) {
            found = await resolveMySeedStreams(wPage.text, wPage.url);
          } else if (/shooof\.online\/(?:play|albaplayer)\//i.test(wPage.text)) {
            found = await resolveShoofliveStreams(wPage.text, wPage.url);
          }
          html = `${wPage.text}\n${html}`;
          finalUrl = wPage.url;
        }
      }
    } else if (/\/watch\/?$/i.test(finalUrl) && (html.includes("get__watch__server") || html.includes("data-qu="))) {
      found = await resolveMySeedStreams(html, finalUrl);
    }
  }

  // 3. Direct & packed/atob media + ALL candidate embeds in parallel (retrieve every working server, not just the first)
  if (found.length === 0) {
    const directMedia = extractMediaUrls(html, finalUrl);
    const embeds = collectCandidateEmbeds(html, finalUrl);
    const embedMedia = embeds.length > 0
      ? await awaitAllWithin(
          embeds.slice(0, 8).map((emb, idx) => resolveEmbedPage(emb, finalUrl, `Server ${idx + 1}`, null, true)),
          6500
        )
      : [];
    found = [...directMedia, ...embedMedia];
  }

  // 4. Expand HLS master playlists into quality options in parallel (fast timeout)
  const expanded = [];
  const seen = new Set();
  const dedupFound = [];
  const seenRaw = new Set();
  for (const item of found) {
    if (!item || !item.url || seenRaw.has(item.url) || isJunkMediaUrl(item.url)) continue;
    seenRaw.add(item.url);
    dedupFound.push(item);
  }
  const hlsCandidates = dedupFound.filter((item) => item.url.toLowerCase().includes(".m3u8"));
  const directCandidates = dedupFound.filter((item) => !item.url.toLowerCase().includes(".m3u8"));
  const toExpand = hlsCandidates.slice(0, 6);
  const restItems = [...hlsCandidates.slice(6), ...directCandidates].slice(0, 24);
  const hlsExpanded = await Promise.all(toExpand.map((item) => expandHlsMaster(item)));
  for (const list of hlsExpanded) {
    for (const item of list) {
      if (!item || !item.url || seen.has(item.url)) continue;
      seen.add(item.url);
      expanded.push(item);
    }
  }
  for (const item of restItems) {
    if (!item || !item.url || seen.has(item.url)) continue;
    seen.add(item.url);
    expanded.push(item);
  }

  expanded.sort((a, b) => qualityRank(b.quality) - qualityRank(a.quality));
  return expanded.slice(0, 40).map((item) => {
    const isHls = item.url.toLowerCase().includes(".m3u8");
    const ref = encodeHeaderUrl(item.referer || pageUrl);
    let origin = "";
    try {
      origin = new URL(ref).origin;
    } catch (_) {}
    const isAlooy = isAlooyHost(ref);
    const reqHeaders = isAlooy
      ? {
          "User-Agent": MOBILE_UA,
          "sec-ch-ua": ALOOY_SEC_CH_UA,
          "sec-ch-ua-mobile": "?1",
          "sec-ch-ua-platform": '"Android"',
          Accept: "*/*",
          "Accept-Encoding": "identity",
          "Accept-Language": "ar-IQ,ar;q=0.9,en-US;q=0.8,en;q=0.7",
          Referer: ref,
          "Sec-Fetch-Site": "cross-site",
          "Sec-Fetch-Mode": "no-cors",
          "Sec-Fetch-Dest": "video",
          "Sec-Fetch-Storage-Access": "none",
        }
      : { "User-Agent": UA, Referer: ref };
    if (!isAlooy && origin) reqHeaders.Origin = origin;
    return {
      name: `${labelPrefix} - ${item.quality}`,
      title: `${labelPrefix} • ${item.label} (${isHls ? "HLS" : "MP4"} Live)`,
      url: item.url,
      ...(item._verified ? { _verified: true } : {}),
      behaviorHints: {
        notWebReady: true,
        bingeGroup: `arabic-nuvio-live-${labelPrefix.toLowerCase()}`,
        proxyHeaders: { request: reqHeaders },
      },
    };
  });
}

async function handleManifest(dataBase) {
  const base = await fetchJsonCached(`${dataBase}/addon/manifest.json`, 300000, 5000);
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

  const HIDDEN_CATALOG_IDS = new Set([
    "arabic_latest_additions",
    "arabic_trending_now",
    "arabic_new_episodes_today",
    "arabic_top_10_week",
    "src_cinemana_movies",
    "src_cinemana_series",
    "src_cineby_movies",
    "src_cineby_series",
    "src_wecima_movies",
    "src_wecima_series",
    "src_tuniflexblog_movies",
    "src_tuniflexblog_series",
    "src_animerift_movies",
    "src_animerift_series",
    "src_bristege_movies",
    "src_bristege_series",
    "src_qfilm_movies",
    "src_qfilm_series",
    "src_ahwaktv_series",
    "src_cimalight_movies",
    "src_cimalight_series",
    "src_elif_movies",
    "src_elif_series",
    "src_moviesmod_movies",
    "src_moviesmod_series",
    "src_cimanow_movies",
    "src_cimanow_series",
    "src_fasselhd_movies",
    "src_fasselhd_series",
  ]);

  const liveCinebymom = [
    {
      type: "movie",
      id: "src_cinebymom_movies",
      name: "Cineby.mom — Latest Movies",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "series",
      id: "src_cinebymom_series",
      name: "Cineby.mom — Latest Series",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "movie",
      id: "src_egybeest_movies",
      name: "EgyBeest — Latest Movies",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "series",
      id: "src_egybeest_series",
      name: "EgyBeest — Latest Series",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "movie",
      id: "src_egyseed_movies",
      name: "EgySeed — Latest Movies",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "series",
      id: "src_egyseed_series",
      name: "EgySeed — Latest Series",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "series",
      id: "src_shooflive_arabic_series",
      name: "ShoofLive — Arabic Series",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "movie",
      id: "src_shooflive_arabic_movies",
      name: "ShoofLive — Arabic Movies",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "series",
      id: "src_shooflive_turkish_series",
      name: "ShoofLive — Turkish Series",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "series",
      id: "src_bristege_arabic",
      name: "Bristege — Arabic Series",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "series",
      id: "src_bristege_turkish",
      name: "Bristege — Turkish Series",
      extra: [{ name: "skip", isRequired: false }],
    },
  ];
  const baseCatalogs = Array.isArray(base.catalogs) ? base.catalogs.slice() : [];
  for (const cm of liveCinebymom) {
    if (!baseCatalogs.some((c) => c && c.id === cm.id)) baseCatalogs.push(cm);
  }

  const catalogs = [...searchCatalogs, ...baseCatalogs]
    .filter((cat) => cat && !HIDDEN_CATALOG_IDS.has(cat.id) && cat.showInHome !== false)
    .map((cat) => {
      if (cat.id === "arabic_latest_movies" || cat.id === "arabic_latest_series") {
        const extra = Array.isArray(cat.extra) ? cat.extra.slice() : [];
        if (!extra.some((e) => e && e.name === "search")) extra.push({ name: "search", isRequired: false });
        return { ...cat, extra };
      }
      return cat;
    });

  const ensurePrefixes = (arr) => {
    const out = Array.isArray(arr) ? arr.slice() : [];
    if (!out.includes("cinebymom_")) out.push("cinebymom_");
    if (!out.includes("egybeest_")) out.push("egybeest_");
    if (!out.includes("egyseed_")) out.push("egyseed_");
    if (!out.includes("shooflive_")) out.push("shooflive_");
    if (!out.includes("bristege_")) out.push("bristege_");
    if (!out.includes("tmdb:")) out.push("tmdb:");
    if (!out.includes("imdb:")) out.push("imdb:");
    return out;
  };

  const resources = (Array.isArray(base.resources) && base.resources.length > 0
    ? base.resources
    : ["catalog", "meta", "stream"]
  ).map((r) => {
    if (r && typeof r === "object" && r.name === "stream") {
      // Accept all movie/series IDs (tt, tmdb:, imdb:, bare numeric TMDB, and all Arabic prefixes)
      // so Nuvio always queries this addon when a title is opened externally.
      return { name: "stream", types: Array.isArray(r.types) ? r.types : ["movie", "series"] };
    }
    return r && typeof r === "object" && Array.isArray(r.idPrefixes)
      ? { ...r, idPrefixes: ensurePrefixes(r.idPrefixes) }
      : r;
  });

  const idPrefixes = Array.isArray(base.idPrefixes) ? ensurePrefixes(base.idPrefixes) : undefined;

  return jsonResponse({
    ...base,
    name: `${base.name || "Arabic Nuvio"} (Live)`,
    ...(idPrefixes ? { idPrefixes } : {}),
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
    "src_flixmomo_movies",
    "src_ramoflix_movies",
    "src_cinebymom_movies",
    "src_cinemana_movies",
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
    "src_cinebymom_series",
    "src_cinemana_series",
    "src_anime4up_series",
    "src_krmzy_series",
    "src_lodynet_series",
  ],
};

const SEARCH_INDEX_MEM_CACHE = new Map();

function prepareSearchIndexItems(rawItems, type) {
  const seen = new Set();
  const out = [];
  for (const m of rawItems || []) {
    if (!m || !m.id || !m.name || seen.has(m.id)) continue;
    seen.add(m.id);
    const isImdb = m.id.charCodeAt(0) === 116 && m.id.charCodeAt(1) === 116 && /^tt\d+$/i.test(m.id);
    out.push({
      id: m.id,
      type: m.type || type,
      name: m.name,
      poster: m.poster || (isImdb ? `https://images.metahub.space/poster/small/${m.id}/img` : undefined),
      ...(m.releaseInfo ? { releaseInfo: m.releaseInfo } : {}),
      ...(m.imdb_id ? { imdb_id: m.imdb_id } : {}),
      ...(m.website ? { website: m.website } : {}),
      ...(m.description ? { description: m.description } : {}),
      _lower: m.name.toLowerCase(),
      _norm: null,
      _cleanNorm: null,
      _prov: detectSourceProvider(m.id, m, m.website),
      _year: m.releaseInfo ? ((String(m.releaseInfo).match(/\d{4}/) || [])[0] || null) : null,
      _imdb: (m.imdb_id && String(m.imdb_id).toLowerCase()) || (isImdb ? m.id.toLowerCase() : null),
    });
  }
  return out;
}

function ensureItemNormalized(m) {
  if (m._norm === null) {
    m._norm = normalizeSearch(m.name);
    m._cleanNorm = normalizeSearch(cleanTitleVariant(m.name));
  }
  return m;
}

function toPublicMeta(item) {
  const { _lower, _norm, _cleanNorm, _prov, _year, _imdb, ...pub } = item;
  return pub;
}

const STREAM_CATALOG_FALLBACK = {
  movie: [
    "arabic_latest_movies",
    "src_akwam_movies",
    "src_3isk_movies",
    "src_myseed_movies",
  ],
  series: [
    "arabic_latest_series",
    "src_krmzy_series",
    "src_akwam_series",
  ],
};

async function loadStreamCatalogMetas(type, dataBase) {
  const cacheKey = `${dataBase}:${type}:stream-lite`;
  const hit = SEARCH_INDEX_MEM_CACHE.get(cacheKey);
  if (hit && Date.now() - hit.t < 300000) return hit.items;
  const ids = STREAM_CATALOG_FALLBACK[type] || STREAM_CATALOG_FALLBACK.movie;
  const pages = await Promise.all(
    ids.map((catId) => fetchJsonCached(`${dataBase}/addon/catalog/${type}/${catId}.json`, 300000, 3000))
  );
  const raw = [];
  for (const p of pages) {
    if (p && Array.isArray(p.metas)) raw.push(...p.metas);
  }
  const items = prepareSearchIndexItems(raw, type);
  SEARCH_INDEX_MEM_CACHE.set(cacheKey, { t: Date.now(), items });
  return items;
}

async function loadCatalogMetasForSearch(type, dataBase) {
  const cacheKey = `${dataBase}:${type}`;
  const hit = SEARCH_INDEX_MEM_CACHE.get(cacheKey);
  if (hit && Date.now() - hit.t < 600000) {
    return hit.items;
  }

  let rawList = null;
  const splitIdx = await fetchJsonCached(`${dataBase}/addon/search-index-${type}.json`, 600000, 4500);
  if (splitIdx && Array.isArray(splitIdx.items) && splitIdx.items.length > 0) {
    rawList = splitIdx.items;
  } else {
    const legacyIdx = await fetchJsonCached(`${dataBase}/addon/search-index.json`, 300000, 3500);
    if (legacyIdx && !legacyIdx.split && Array.isArray(legacyIdx[type]) && legacyIdx[type].length > 0) {
      rawList = legacyIdx[type];
    }
  }

  if (!rawList) {
    const pool = await getAllSearchCatalogs(type, dataBase);
    const pages = await Promise.all(
      pool.map((catId) => fetchJsonCached(`${dataBase}/addon/catalog/${type}/${catId}.json`, 300000, 2200))
    );
    rawList = [];
    for (const p of pages) {
      if (p && Array.isArray(p.metas)) rawList.push(...p.metas);
    }
  }

  const prepared = prepareSearchIndexItems(rawList, type);
  if (prepared.length > 0) {
    SEARCH_INDEX_MEM_CACHE.set(cacheKey, { t: Date.now(), items: prepared });
    if (SEARCH_INDEX_MEM_CACHE.size > 12) {
      SEARCH_INDEX_MEM_CACHE.delete(SEARCH_INDEX_MEM_CACHE.keys().next().value);
    }
  }
  return prepared;
}

const SEARCH_QUERY_MEM_CACHE = new Map();

async function handleSearch(type, query, dataBase, workerOrigin) {
  const normQ = normalizeSearch(query);
  if (!normQ) return jsonResponse({ metas: [] }, 200, 60);
  const qCacheKey = `${type}:${normQ}`;
  const qHit = SEARCH_QUERY_MEM_CACHE.get(qCacheKey);
  if (qHit && Date.now() - qHit.t < 180000) {
    return jsonResponse({ metas: qHit.metas }, 200, 180);
  }
  const cleanQ = normalizeSearch(cleanTitleVariant(query)) || normQ;
  const tokens = normQ.split(/\s+/).filter((t) => t.length >= 2);
  const items = await loadCatalogMetasForSearch(type, dataBase);

  const rawLowerQ = String(query || "").trim().toLowerCase();
  const hasArabicQ = /[\u0600-\u06FF]/.test(rawLowerQ);
  const scored = [];
  let titleHits = 0;
  const paddedQ = ` ${normQ} `;
  for (const m of items) {
    // Cheap pre-filter for ASCII queries; normalize Arabic items lazily so hamza/tashkeel variants still match
    if (m._norm === null) {
      if (!hasArabicQ) {
        const hasRaw = m._lower.includes(rawLowerQ) || m._lower.includes(normQ) || (tokens.length > 0 && tokens.some((t) => m._lower.includes(t)));
        const hasDesc = titleHits < 25 && m.description && m.description.toLowerCase().includes(rawLowerQ);
        if (!hasRaw && !hasDesc) continue;
      } else if (!/[\u0600-\u06FF]/.test(m._lower) && !(titleHits < 25 && m.description && /[\u0600-\u06FF]/.test(m.description))) {
        continue;
      }
      ensureItemNormalized(m);
    }
    const titleNorm = m._norm;
    const cleanNorm = m._cleanNorm;
    if (!titleNorm) continue;
    let score = 0;
    if (cleanNorm === cleanQ || titleNorm === normQ) {
      score = 2000;
    } else if (cleanNorm.startsWith(`${cleanQ} `) || titleNorm.startsWith(`${normQ} `)) {
      score = 1400;
    } else if (` ${titleNorm} `.includes(paddedQ)) {
      score = 1000;
    } else if (titleNorm.includes(normQ)) {
      score = 600;
    } else if (tokens.length > 0 && tokens.every((t) => titleNorm.includes(t))) {
      score = 300 + tokens.length * 15;
    } else if (titleHits < 25 && m.description && (!hasArabicQ ? m.description.toLowerCase().includes(rawLowerQ) : /[\u0600-\u06FF]/.test(m.description)) && normalizeSearch(m.description).includes(normQ)) {
      score = 50;
    }
    if (score > 0) {
      if (score >= 300) titleHits++;
      scored.push({ score, meta: m });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const publicMetas = scored.slice(0, 50).map((x) => rewriteMetaPosters(toPublicMeta(x.meta), workerOrigin));
  SEARCH_QUERY_MEM_CACHE.set(qCacheKey, { t: Date.now(), metas: publicMetas });
  if (SEARCH_QUERY_MEM_CACHE.size > 250) {
    SEARCH_QUERY_MEM_CACHE.delete(SEARCH_QUERY_MEM_CACHE.keys().next().value);
  }
  return jsonResponse({ metas: publicMetas }, 200, 180);
}

async function probeStreamPlayable(stream, isLive = false) {
  if (!stream || !stream.url) return { ok: Boolean(stream && stream.externalUrl), verified: false };
  if (stream._verified) return { ok: true, verified: true };
  if (isJunkMediaUrl(stream.url)) return { ok: false, verified: false };
  const reqHeaders = sanitizeHeaderMap((stream.behaviorHints && stream.behaviorHints.proxyHeaders && stream.behaviorHints.proxyHeaders.request) || { "User-Agent": UA });
  const probeTimeout = isLive ? 500 : 1100;
  try {
    let res = await fetchWithTimeout(stream.url, { method: "HEAD", headers: reqHeaders, redirect: "follow" }, probeTimeout, true);
    if (res.status === 405 || res.status === 501) {
      res = await fetchWithTimeout(stream.url, { method: "GET", headers: { ...reqHeaders, Range: "bytes=0-511" }, redirect: "follow" }, probeTimeout, true);
    }
    if (res.status === 400 || res.status === 401 || res.status === 404 || res.status === 410 || res.status >= 500) {
      return { ok: false, verified: false };
    }
    if (!isLive && !res.ok) return { ok: false, verified: false };
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("text/html") || ct.includes("application/xhtml") || ct.includes("application/json")) {
      return { ok: false, verified: false };
    }
    return { ok: true, verified: Boolean(res.ok) };
  } catch (_) {
    return { ok: isLive, verified: false };
  }
}

async function isStreamPlayable(stream, isLive = false) {
  return (await probeStreamPlayable(stream, isLive)).ok;
}

function stripInternalFields(stream) {
  if (!stream || typeof stream !== "object") return stream;
  const clean = stream._verified !== undefined ? (({ _verified, ...rest }) => rest)(stream) : { ...stream };
  if (clean.headers && typeof clean.headers === "object") {
    clean.headers = sanitizeHeaderMap(clean.headers);
  }
  if (clean.behaviorHints && clean.behaviorHints.proxyHeaders && typeof clean.behaviorHints.proxyHeaders === "object") {
    const ph = { ...clean.behaviorHints.proxyHeaders };
    if (ph.request && typeof ph.request === "object") ph.request = sanitizeHeaderMap(ph.request);
    if (ph.response && typeof ph.response === "object") ph.response = sanitizeHeaderMap(ph.response);
    clean.behaviorHints = { ...clean.behaviorHints, proxyHeaders: ph };
  }
  return clean;
}

// Waits for ALL promises to settle up to maxMs without cutting off slower sources early,
// returning every array result collected before the deadline.
function awaitAllWithin(promises, maxMs = 4500) {
  if (!promises || promises.length === 0) return Promise.resolve([]);
  return new Promise((resolve) => {
    const results = new Array(promises.length);
    let settled = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const out = [];
      for (const r of results) {
        if (Array.isArray(r)) out.push(...r);
      }
      resolve(out);
    };
    const timer = setTimeout(finish, maxMs);
    promises.forEach((p, i) => {
      Promise.resolve(p)
        .then((v) => { results[i] = Array.isArray(v) ? v : []; })
        .catch(() => { results[i] = []; })
        .finally(() => {
          settled++;
          if (settled >= promises.length) finish();
        });
    });
  });
}

async function getAllSearchCatalogs(type, dataBase) {
  const fallback = SEARCH_CATALOG_POOL[type] || SEARCH_CATALOG_POOL.movie;
  const set = new Set(fallback);
  const manifest = await fetchJsonCached(`${dataBase}/addon/manifest.json`, 300000, 1800);
  if (manifest && Array.isArray(manifest.catalogs)) {
    for (const c of manifest.catalogs) {
      if (c && c.type === type && c.id && !/^arabic_search_/i.test(c.id)) {
        set.add(c.id);
      }
    }
  }
  return [...set];
}

async function filterPlayableStreams(streams, isLive = false) {
  if (!Array.isArray(streams) || streams.length === 0) return [];
  // Probe top 3 streams in parallel (500ms cap on live) to reject HTML error pages without adding sequential delay
  const cleanList = streams.filter((s) => s && s.url && !isJunkMediaUrl(s.url));
  const toProbe = cleanList.slice(0, 3);
  const tail = cleanList.slice(toProbe.length, 20);
  if (toProbe.length === 0) return tail;
  const checks = await Promise.all(
    toProbe.map(async (s) => {
      const p = await probeStreamPlayable(s, isLive);
      if (!p.ok) return null;
      return p.verified ? { ...s, _verified: true } : s;
    })
  );
  const kept = checks.filter(Boolean);
  const verified = kept.filter((s) => s._verified);
  const unverified = kept.filter((s) => !s._verified);
  return [...verified, ...unverified, ...tail];
}

function dedupeStreams(streams) {
  const out = [];
  const seen = new Set();
  for (const s of streams || []) {
    if (!s || !s.url || seen.has(s.url)) continue;
    seen.add(s.url);
    out.push(s);
  }
  return out;
}

function extractCleanSearchTitles(meta, baseId, tmdbInfo) {
  const out = [];
  const add = (t) => {
    const v = String(t || "").trim();
    if (v.length >= 2 && !out.includes(v)) out.push(v);
  };
  if (meta && meta.name) {
    add(cleanTitleVariant(meta.name));
    add(String(meta.name).replace(/\s*\(\d{4}\)\s*$/, "").trim());
  }
  if (tmdbInfo && Array.isArray(tmdbInfo.titles)) {
    for (const t of tmdbInfo.titles) add(cleanTitleVariant(t));
  }
  const sId = String(baseId || "");
  if (sId.includes("_") && !/^(?:cine|cee|cinebymom)_/i.test(sId) && out.length === 0) {
    const slug = decodeIdSlug(sId.slice(sId.indexOf("_") + 1))
      .replace(/__/g, " ")
      .replace(/^(?:series|movie|film|episode|show|anime|selary|post|watch)\s+(?:\d+\s+)?/i, "")
      .trim();
    add(cleanTitleVariant(slug));
  }
  return out;
}

async function resolveTmdbByTitle(titles, type, year) {
  const normType = type === "movie" ? "movie" : "tv";
  const queries = (titles || []).filter((t) => t && t.length >= 2).slice(0, 2);
  for (const q of queries) {
    const yParam = year ? `&${normType === "movie" ? "year" : "first_air_date_year"}=${encodeURIComponent(year)}` : "";
    const data = await fetchJsonCached(
      `https://api.themoviedb.org/3/search/${normType}?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(q)}${yParam}`,
      1800000,
      2200
    );
    const hit = data && Array.isArray(data.results) && data.results[0];
    if (!hit || !hit.id) continue;
    const ext = await fetchJsonCached(
      `https://api.themoviedb.org/3/${normType}/${hit.id}/external_ids?api_key=${TMDB_API_KEY}`,
      1800000,
      2000
    );
    const rawDate = hit.release_date || hit.first_air_date || "";
    return {
      tmdbId: String(hit.id),
      imdbId: (ext && ext.imdb_id) || null,
      titles: [hit.title || hit.name, hit.original_title || hit.original_name].filter(Boolean),
      year: (rawDate.match(/^(\d{4})/) || [])[1] || year || null,
    };
  }
  return null;
}

async function loadDeadProviders(dataBase) {
  const status = await fetchJsonCached(`${dataBase}/status.json`, 300000, 3500);
  const dead = new Set();
  if (status && Array.isArray(status.deadProviders)) {
    for (const id of status.deadProviders) {
      if (id) dead.add(String(id).toLowerCase());
    }
  } else if (status && status.providers && typeof status.providers === "object") {
    for (const [id, info] of Object.entries(status.providers)) {
      if (info && (info.status === "dead_domain" || info.status === "broken_scraper")) {
        dead.add(String(id).toLowerCase());
      }
    }
  }
  return dead;
}

async function searchOtherCatalogSources({ imdbId, titles, year, type, season, episode, excludeProvider, excludeBaseId, dataBase, deadProviders, onProviderResult }) {
  const cleanNorms = [];
  const seenQ = new Set();
  for (const t of titles || []) {
    const n = normalizeSearch(cleanTitleVariant(t));
    if (n && n.length >= 2 && !seenQ.has(n)) {
      seenQ.add(n);
      const toks = n.split(/\s+/).filter((w) => w.length >= 2);
      cleanNorms.push({ n, len: n.length, padded: ` ${n} `, toks });
    }
  }
  if (cleanNorms.length === 0 && !imdbId) return [];
  // Use lightweight catalog JSONs (~150KB total) instead of the 3.7-9.7MB full search index
  // so /stream/ always stays well under Cloudflare Workers Free Plan's 10ms CPU limit.
  const items = await loadStreamCatalogMetas(type, dataBase);

  const byProvider = new Map();
  const normImdb = imdbId ? String(imdbId).toLowerCase() : null;
  const numYear = year ? Number(year) : null;
  for (const m of items) {
    if (m.id === excludeBaseId) continue;
    const prov = m._prov;
    if (!prov || prov === "alooytv" || (excludeProvider && prov === excludeProvider)) continue;
    if (deadProviders && deadProviders.has(String(prov).toLowerCase())) continue;

    let score = 0;
    if (normImdb && m._imdb && m._imdb === normImdb) {
      score = 1500;
    } else {
      if (numYear && m._year && Math.abs(Number(m._year) - numYear) > 1) continue;
      ensureItemNormalized(m);
      const candNorm = m._cleanNorm;
      if (!candNorm) continue;
      const cLen = candNorm.length;
      const cPadded = ` ${candNorm} `;
      let cToks = null;
      for (let qi = 0; qi < cleanNorms.length; qi++) {
        const q = cleanNorms[qi];
        if (candNorm === q.n) {
          score = 1000;
          break;
        }
        const minLen = cLen < q.len ? cLen : q.len;
        const maxLen = cLen > q.len ? cLen : q.len;
        if (minLen / maxLen >= 0.72 && (cPadded.includes(q.padded) || q.padded.includes(cPadded))) {
          const s = 800 + Math.round((minLen / maxLen) * 150);
          if (s > score) score = s;
        } else if (q.toks.length >= 2 && minLen / maxLen >= 0.5) {
          if (!cToks) cToks = candNorm.split(/\s+/);
          let hits = 0;
          for (let ti = 0; ti < q.toks.length; ti++) {
            if (cToks.indexOf(q.toks[ti]) !== -1) hits++;
          }
          if (hits === q.toks.length) {
            const cov = hits / (cToks.length > hits ? cToks.length : hits);
            if (cov >= 0.65) {
              const s = 750 + Math.round(cov * 130);
              if (s > score) score = s;
            }
          } else if (hits > 0) {
            const dice = (2 * hits) / (q.toks.length + cToks.length);
            if (dice >= 0.72) {
              const s = 680 + Math.round(dice * 180);
              if (s > score) score = s;
            }
          }
        }
      }
      if (score < 680) continue;
      if (numYear && m._year && Number(m._year) === numYear) score += 200;
    }

    const prev = byProvider.get(prov);
    if (!prev || score > prev.score) {
      byProvider.set(prov, { score, prov, meta: toPublicMeta(m) });
    }
  }

  // Query top 4 matching catalog providers in parallel to keep total subrequests well under Cloudflare's 50-subrequest limit
  const candidates = [...byProvider.values()].sort((a, b) => b.score - a.score).slice(0, 4);
  if (candidates.length === 0) return [];

  const emit = (prov, list) => {
    if (typeof onProviderResult === "function" && Array.isArray(list) && list.length > 0) {
      try { onProviderResult(prov, list); } catch (_) {}
    }
    return list;
  };

  const tasks = candidates.map(async ({ prov, meta: altMeta }) => {
    try {
      const altId = altMeta.id;
      if (altId.startsWith("cine_")) {
        const nb = altId.slice(5).replace(/^cinemana-/, "");
        return emit(prov, await resolveShabakatyStreams("https://cinemana.shabakaty.cc", "Cinemana 🇮🇶", "cinemana", { directNb: nb, type, season, episode }));
      }
      if (altId.startsWith("cee_")) {
        const nb = altId.slice(4).replace(/^cee-/, "");
        return emit(prov, await resolveShabakatyStreams("https://cee.buzz", "CEE 🇮🇶", "cee", { directNb: nb, type, season, episode }));
      }
      const cm = altId.match(/^cinebymom_(\d+)$/i);
      if (cm) {
        return emit(prov, await resolveVixSrcStreams(cm[1], type, season, episode, "CINEBYMOM"));
      }

      const fullMetaJson = await fetchJsonCached(`${dataBase}/addon/meta/${type}/${encodeURIComponent(altId)}.json`, 300000, 5500);
      const fm = (fullMetaJson && fullMetaJson.meta) || altMeta;
      let altUrl = null;
      if (type === "series" && episode != null) {
        if (Array.isArray(fm.videos)) {
          const v = fm.videos.find((x) => Number(x.episode) === episode && (Number(x.season) || 1) === (season || 1)) ||
                    fm.videos.find((x) => Number(x.episode) === episode);
          if (v && v.episodeUrl) altUrl = v.episodeUrl;
        }
        if (!altUrl) {
          const seriesUrl = await resolveSeriesPageUrl(fm, altId);
          if (seriesUrl) {
            const liveEps = await scrapeLiveEpisodes(seriesUrl, fm.name);
            const match = liveEps.find((e) => e.episode === episode && e.season === (season || 1)) ||
                          liveEps.find((e) => e.episode === episode);
            if (match && match.url) altUrl = match.url;
          }
        }
      }
      if (!altUrl && fm.website && !isHomepageUrl(fm.website)) altUrl = fm.website;
      if (!altUrl) altUrl = reconstructTargetUrl(altId);

      if (altUrl) {
        const live = await filterPlayableStreams(await resolveLiveStreamsFromPage(altUrl, prov.toUpperCase()), true);
        if (live.length > 0) return emit(prov, live);
      }

      const altStreamId = type === "series" && episode != null ? `${altId}:${season || 1}:${episode}` : altId;
      const stJson = await fetchJsonCached(`${dataBase}/addon/stream/${type}/${encodeURIComponent(altStreamId)}.json`, 120000, 3500);
      return emit(prov, await filterPlayableStreams((stJson && stJson.streams) || [], false));
    } catch (_) {
      return [];
    }
  });

  return dedupeStreams(await awaitAllWithin(tasks, 6500));
}

const MYSEED_LIVE_SITE = { id: "myseed", label: "MYSEED", domains: ["https://myseed.sbs", "https://m.myseed.tv"], search: "/find/?word={q}" };

const LIVE_DIRECT_SITES = [
  { id: "qdrama", label: "QDRAMA", domains: ["https://w4.q-drama.com", "https://hd.q-drama.com", "https://w3.q-drama.com"], search: "/search.php?keywords={q}" },
  { id: "akwam", label: "AKWAM", domains: ["https://akwam.ss"], search: "/search?q={q}" },
  { id: "3isk", label: "3ISK", domains: ["https://3shq.net", "https://3isko.com", "https://3iskk.xyz"], search: "/?s={q}" },
  { id: "krmzy", label: "KRMZY", domains: ["https://krmzi.org", "https://krmzy.cam"], search: "/?s={q}" },
  { id: "eseek", label: "ESEEK", domains: ["https://qeseh.net"], search: "/?s={q}" },
  { id: "aia2tv", label: "ASIA2TV", domains: ["https://ww2.asia2tv.pw"], search: "/?s={q}" },
  { id: "anime4up", label: "ANIME4UP", domains: ["https://animee4up.com", "https://w1.anime4up.rest"], search: "/?search_param=animes&s={q}" },
  { id: "animerco", label: "ANIMERCO", domains: ["https://jet.animerco.org", "https://gat.animerco.org", "https://eva.animerco.org"], search: "/?s={q}" },
  { id: "faselhd", label: "FASELHD", domains: ["https://web12306x.faselhdx.life", "https://web11118x.faselhdx.life"], search: "/?s={q}" },
  { id: "egyseed", label: "EGYSEED", domains: ["https://egyseed.org"], search: "/?s={q}" },
  { id: "shooflive", label: "SHOOFLIVE", domains: ["https://shooflive.vip", "https://shooflive.watch"], search: "/search/?keywords={q}" },
  { id: "bristege", label: "BRISTEGE", domains: ["https://brsteej.space", "https://brstej.cam"], search: "/search.php?keywords={q}" },
];

// Order titles with Arabic first for Arabic CMS sites so non-English shows
// (Turkish, Korean, Japanese) are not truncated before their Arabic title is searched.
function orderArabicFirstTitles(titles, maxCount = 3) {
  const unique = collectUniqueTitles(titles);
  const ar = [];
  const other = [];
  for (const t of unique) {
    if (/[\u0600-\u06FF]/.test(t)) ar.push(t);
    else other.push(t);
  }
  return [...ar, ...other].slice(0, maxCount);
}

async function resolveSingleLiveArabicSite(site, { titles, year, type, season, episode, onProviderResult }) {
  const queries = orderArabicFirstTitles(titles, 2);
  if (queries.length === 0) return [];
  try {
    let targetUrl = null;
    const minBudget = site.id === "myseed" ? 2 : 8;
    for (const domain of site.domains) {
      if (isHostCircuitOpen(domain) || !hasSubrequestBudget(minBudget)) continue;
      if (site.id === "myseed" && queries.length > 1) {
        // Tier 1 MySeed: race Arabic + English/original in parallel
        const hits = await Promise.all(queries.map(async (q) => {
          if (!hasSubrequestBudget(minBudget)) return { responded: false, url: null };
          const sr = await fetchTextSafe(`${domain}${site.search.replace("{q}", encodeURIComponent(q))}`, `${domain}/`, 3000);
          if (!sr || !sr.text) return { responded: false, url: null };
          const origin = new URL(sr.url || domain).origin;
          return { responded: true, url: findBestLiveSearchLink(sr.text, origin, titles, year, type) };
        }));
        const found = hits.find((h) => h && h.url);
        if (found) { targetUrl = found.url; break; }
        if (hits.some((h) => h && h.responded)) break;
      } else {
        // Tier 2 sites: search top-priority title (Arabic-first) first; only spend a 2nd subrequest if budget allows
        let domainResponded = false;
        for (let qi = 0; qi < queries.length; qi++) {
          if (!hasSubrequestBudget(qi === 0 ? minBudget : 14)) break;
          const qText = site.id === "akwam"
            ? String(queries[qi] || "").replace(/[:\-–—_]+/g, " ").replace(/\s+/g, " ").trim()
            : queries[qi];
          if (!qText) continue;
          const sr = await fetchTextSafe(`${domain}${site.search.replace("{q}", encodeURIComponent(qText))}`, `${domain}/`, 3000);
          if (!sr || !sr.text) continue;
          domainResponded = true;
          const origin = new URL(sr.url || domain).origin;
          targetUrl = findBestLiveSearchLink(sr.text, origin, titles, year, type);
          if (targetUrl) break;
        }
        if (targetUrl || domainResponded) break;
      }
    }
    if (!targetUrl) return [];
    if (type === "series" && episode != null) {
      const eps = await scrapeLiveEpisodes(targetUrl, queries[0]);
      const epMatch = eps.find((e) => e.episode === episode && e.season === (season || 1)) ||
                      eps.find((e) => e.episode === episode);
      if (!epMatch || !epMatch.url) return [];
      targetUrl = epMatch.url;
    }
    const live = await filterPlayableStreams(await resolveLiveStreamsFromPage(targetUrl, site.label), true);
    if (live.length > 0 && typeof onProviderResult === "function") {
      try { onProviderResult(site.id, live); } catch (_) {}
    }
    return live;
  } catch (_) {
    return [];
  }
}

function streamPriorityTier(stream) {
  const label = String((stream && (stream.name || stream.title)) || "").toLowerCase();
  if (label.includes("cinemana")) return 3;
  if (/^\s*cee\b/.test(label) || label.includes("cee ")) return 2;
  if (label.includes("myseed")) return 1;
  return 0;
}

function rankTopProvidersFirst(streams) {
  const deduped = dedupeStreams(streams);
  const tier3 = [];
  const tier2 = [];
  const tier1 = [];
  const rest = [];
  for (const s of deduped) {
    const t = streamPriorityTier(s);
    if (t === 3) tier3.push(s);
    else if (t === 2) tier2.push(s);
    else if (t === 1) tier1.push(s);
    else rest.push(s);
  }
  return [...tier3, ...tier2, ...tier1, ...rest];
}

function findBestLiveSearchLink(html, baseOrigin, titles, year, type) {
  const re = /<a\b[^>]*?href=["'](https?:\/\/[^"'#]+|\/[^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let baseHost = "";
  try { baseHost = new URL(baseOrigin).hostname.toLowerCase().split(".").slice(-2).join("."); } catch (_) {}
  const qNorms = [];
  for (const t of titles || []) {
    const n = normalizeSearch(cleanTitleVariant(t));
    if (n && n.length >= 2) qNorms.push({ n, len: n.length, padded: ` ${n} `, toks: n.split(/\s+/).filter((w) => w.length >= 2) });
  }
  if (qNorms.length === 0) return null;
  const numYear = year ? Number(year) : null;
  let bestUrl = null;
  let bestScore = 0;
  let checked = 0;
  let m;
  while ((m = re.exec(html)) !== null && checked < 250) {
    checked++;
    const u = absUrl(m[1], baseOrigin);
    if (!u) continue;
    let uh = "";
    try { uh = new URL(u).hostname.toLowerCase().split(".").slice(-2).join("."); } catch (_) { continue; }
    if (baseHost && uh !== baseHost) continue;
    if (/\/(?:category|tag|genre|actor|cast|director|year|page|search|login|register|wp-admin|wp-content|author|feed)(?:\/|\?|$)/i.test(u)) continue;
    const decoded = (() => { try { return decodeURIComponent(u); } catch (_) { return u; } })();
    const txt = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!txt && decoded.length < 10) continue;
    const combined = `${txt} ${decoded}`;
    if (type === "movie") {
      if (/\/(?:series|selary|episode|episodes|seasons|tvshows|diziler)\//i.test(decoded)) continue;
      if (/(?:الحلقة|الحلقه|\bepisode\s*\d|\bs\d{1,2}e\d{1,3}\b)/i.test(combined)) continue;
    }
    const candYear = extractYear(combined);
    if (numYear && candYear && Math.abs(candYear - numYear) > 1) continue;
    const candNorm = normalizeSearch(cleanTitleVariant(txt));
    const pathNorm = normalizeSearch(
      cleanTitleVariant(
        decoded
          .replace(/^https?:\/\/[^/]+/i, " ")
          .replace(/\/(?:film|movie|movies|series|tv|show|shows|selary|episode|episodes|watch|anime)\//gi, " ")
          .replace(/(?:^|[^a-z0-9])(?:19|20)\d{2}(?=$|[^a-z0-9])/g, " ")
          .replace(/[-_]+/g, " ")
      )
    );
    let sc = 0;
    for (let qi = 0; qi < qNorms.length; qi++) {
      const q = qNorms[qi];
      for (const cn of [candNorm, pathNorm]) {
        if (!cn) continue;
        if (cn === q.n) { sc = 100; break; }
        const minLen = cn.length < q.len ? cn.length : q.len;
        const maxLen = cn.length > q.len ? cn.length : q.len;
        if (minLen / maxLen >= 0.72 && (` ${cn} `.includes(q.padded) || q.padded.includes(` ${cn} `))) {
          const s = 80 + Math.round((minLen / maxLen) * 15);
          if (s > sc) sc = s;
        } else if (q.toks.length >= 2 && minLen / maxLen >= 0.5) {
          const cToks = cn.split(/\s+/);
          let hits = 0;
          for (let ti = 0; ti < q.toks.length; ti++) {
            if (cToks.indexOf(q.toks[ti]) !== -1) hits++;
          }
          if (hits === q.toks.length && (hits / Math.max(cToks.length, hits)) >= 0.65) {
            const s = 75 + Math.round((hits / Math.max(cToks.length, hits)) * 13);
            if (s > sc) sc = s;
          }
        }
      }
      if (sc === 100) break;
    }
    if (sc >= 74) {
      if (numYear && candYear && candYear === numYear) sc += 20;
      if (sc > bestScore) {
        bestScore = sc;
        bestUrl = u;
      }
    }
  }
  return bestUrl;
}

async function searchLiveArabicSites({ titles, year, type, season, episode, excludeProvider, deadProviders, onProviderResult }) {
  const queries = orderArabicFirstTitles(titles, 3);
  if (queries.length === 0) return [];
  const sites = LIVE_DIRECT_SITES.filter((s) =>
    (!excludeProvider || s.id !== excludeProvider) &&
    (!deadProviders || !deadProviders.has(s.id))
  );
  if (sites.length === 0) return [];

  const tasks = sites.map((site) =>
    resolveSingleLiveArabicSite(site, { titles, year, type, season, episode, onProviderResult })
  );

  return dedupeStreams(await awaitAllWithin(tasks, 6500));
}

let TMDB_API_KEY = "8265bd1679663a7ea12ac168da84d2e8";

function normalizeShabakatyTitle(s) {
  return normalizeTitle(cleanTitleVariant(s));
}

function scoreShabakatyMatch(item, query, targetYear) {
  const match = matchCandidateTitle(
    { titles: [item.en_title, item.ar_title, item.other_title].filter(Boolean), year: item.year },
    { titles: Array.isArray(query) ? query : [query], year: targetYear },
    { minScore: 62, strict: false }
  );
  return match ? match.score : 0;
}

async function resolveShabakatyStreams(baseUrl, labelPrefix, providerId, opts = {}) {
  if (isHostCircuitOpen(baseUrl)) return [];
  try {
    const apiV2 = `${baseUrl}/api/android`;
    const isMovie = String(opts.type || "movie").toLowerCase() === "movie";
    let baseNb = opts.directNb || null;

    if (!baseNb) {
      const queries = [...new Set([...(opts.titles || []), opts.imdbId].filter(Boolean))].slice(0, 3);
      const searchType = isMovie ? "movies" : "series";
      const expectedKind = isMovie ? 1 : 2;
      const yearRange = `1900,${new Date().getFullYear()}`;
      let bestScore = 59;
      const queryResults = await Promise.all(queries.map(async (q) => {
        const searchUrl = `${apiV2}/AdvancedSearch?level=0&videoTitle=${encodeURIComponent(q)}&staffTitle=${encodeURIComponent(q)}&year=${yearRange}&page=0&type=${searchType}&itemsPerPage=12`;
        return { q, results: await fetchJsonCached(searchUrl, 180000, 1800) };
      }));
      for (const { q, results } of queryResults) {
        if (!Array.isArray(results)) continue;
        for (const item of results) {
          if (!item || !item.nb) continue;
          const kind = parseInt(item.kind, 10);
          if (kind && kind !== expectedKind) continue;
          const itemImdb = (String(item.imdbUrlRef || "").match(/tt\d+/i) || [])[0];
          if (opts.imdbId && itemImdb && itemImdb.toLowerCase() === opts.imdbId.toLowerCase()) {
            baseNb = String(item.nb);
            bestScore = 1000;
            break;
          }
          const sc = scoreShabakatyMatch(item, q, opts.year);
          if (sc > bestScore) {
            bestScore = sc;
            baseNb = String(item.nb);
          }
        }
        if (baseNb && bestScore >= 100) break;
      }
    }

    if (!baseNb) return [];

    let videoNb = baseNb;
    if (!isMovie && opts.episode != null) {
      const eps = await fetchJsonCached(`${apiV2}/videoSeason/id/${baseNb}`, 600000, 2800);
      if (!Array.isArray(eps) || eps.length === 0) return [];
      const wantS = opts.season != null ? Number(opts.season) : 1;
      const wantE = Number(opts.episode);
      const match = eps.find((e) => Number(e.episodeNummer ?? e.episodeNumber ?? e.episode) === wantE && Number(e.season ?? 1) === wantS) ||
                    (wantS === 1 ? eps.find((e) => Number(e.episodeNummer ?? e.episodeNumber ?? e.episode) === wantE) : null);
      if (!match || !match.nb) return [];
      videoNb = String(match.nb);
    }

    const [files, trans] = await Promise.all([
      fetchJsonSafe(`${apiV2}/transcoddedFiles/id/${videoNb}`, 3200),
      fetchJsonSafe(`${apiV2}/translationFiles/id/${videoNb}`, 2200),
    ]);
    if (!Array.isArray(files) || files.length === 0) return [];

    const subtitles = [];
    const seenSub = new Set();
    const rawSubs = (trans && Array.isArray(trans.translations) ? trans.translations : (Array.isArray(trans) ? trans : []));
    for (let i = 0; i < rawSubs.length; i++) {
      const s = rawSubs[i];
      const u = s && s.file ? String(s.file).trim() : "";
      if (!u || seenSub.has(u)) continue;
      seenSub.add(u);
      subtitles.push({
        id: `${providerId}-sub-${videoNb}-${s.id || i}`,
        url: u,
        lang: String(s.type || s.name || "ar").toLowerCase().includes("ar") ? "ar" : (s.type || "en"),
      });
    }

    const sorted = files.slice().reverse().sort((a, b) => qualityRank(b && b.resolution) - qualityRank(a && a.resolution));
    return sorted
      .filter((v) => v && v.videoUrl)
      .map((v) => {
        const q = String(v.resolution || "720p").replace(/^(\d+)$/, "$1p");
        const container = String(v.container || "mp4").toUpperCase();
        return {
          name: `${labelPrefix} - ${q}`,
          title: `${labelPrefix} • ${q} (${container})${subtitles.length ? " [CC]" : ""}`,
          url: String(v.videoUrl),
          subtitles,
          behaviorHints: {
            notWebReady: true,
            bingeGroup: `${providerId}-${q}`,
            proxyHeaders: { request: { "User-Agent": UA, Referer: `${baseUrl}/` } },
          },
        };
      });
  } catch (_) {
    return [];
  }
}

async function resolveTmdbSearchInfo(imdbId, type) {
  const normType = type === "movie" ? "movie" : "tv";
  const [findEn, findAr] = await Promise.all([
    fetchJsonCached(`https://api.themoviedb.org/3/find/${imdbId}?api_key=${TMDB_API_KEY}&external_source=imdb_id`, 1800000, 6000),
    fetchJsonCached(`https://api.themoviedb.org/3/find/${imdbId}?api_key=${TMDB_API_KEY}&external_source=imdb_id&language=ar`, 1800000, 6000),
  ]);
  const listEn = findEn && (normType === "movie" ? findEn.movie_results : findEn.tv_results);
  const listAr = findAr && (normType === "movie" ? findAr.movie_results : findAr.tv_results);
  const hit = (listEn && listEn[0]) || (listAr && listAr[0]);
  const hitAr = listAr && listAr[0];
  if (!hit) return { imdbId, tmdbId: null, titles: [], year: null };
  const rawDate = hit.release_date || hit.first_air_date || "";
  const titles = collectUniqueTitles(
    hit.title || hit.name,
    hit.original_title || hit.original_name,
    hitAr && (hitAr.title || hitAr.name)
  );
  return {
    imdbId,
    tmdbId: String(hit.id),
    originalTitle: hit.original_title || hit.original_name || hit.title || hit.name || null,
    arabicTitle: (hitAr && (hitAr.title || hitAr.name)) || null,
    titles,
    year: extractYear(rawDate) ? String(extractYear(rawDate)) : null,
  };
}

async function resolveTmdbDetailsInfo(tmdbId, type) {
  const normType = type === "movie" ? "movie" : "tv";
  let d = await fetchJsonCached(
    `https://api.themoviedb.org/3/${normType}/${tmdbId}?api_key=${TMDB_API_KEY}&append_to_response=external_ids,translations`,
    1800000,
    3500
  );
  let detAr = null;
  if (!d) {
    const [detEn, arRes] = await Promise.all([
      fetchJsonCached(`https://api.themoviedb.org/3/${normType}/${tmdbId}?api_key=${TMDB_API_KEY}&append_to_response=external_ids`, 1800000, 3500),
      fetchJsonCached(`https://api.themoviedb.org/3/${normType}/${tmdbId}?api_key=${TMDB_API_KEY}&language=ar`, 1800000, 3500),
    ]);
    d = detEn || arRes;
    detAr = arRes;
  }
  if (!d) return null;
  let arTitle = (detAr && (detAr.title || detAr.name)) || null;
  if (!arTitle && d.translations && Array.isArray(d.translations.translations)) {
    const arTr = d.translations.translations.find((t) => t && t.iso_639_1 === "ar" && t.data && (t.data.title || t.data.name));
    if (arTr) arTitle = arTr.data.title || arTr.data.name;
  }
  const rawDate = d.release_date || d.first_air_date || "";
  const titles = collectUniqueTitles(
    d.title || d.name,
    d.original_title || d.original_name,
    arTitle
  );
  return {
    imdbId: (d.external_ids && d.external_ids.imdb_id) || d.imdb_id || null,
    tmdbId: String(tmdbId),
    originalTitle: d.original_title || d.original_name || d.title || d.name || null,
    arabicTitle: arTitle,
    titles,
    year: extractYear(rawDate) ? String(extractYear(rawDate)) : null,
  };
}

async function resolveVixSrcStreams(tmdbId, type, season, episode, label = "VixSrc") {
  if (!tmdbId || !/^\d+$/.test(String(tmdbId))) return [];
  try {
    const base = "https://vixsrc.to";
    const isMovie = type === "movie";
    const apiPath = isMovie ? `movie/${tmdbId}` : `tv/${tmdbId}/${season || 1}/${episode || 1}`;
    const t0Res = await fetchWithTimeout(`${base}/api/${apiPath}`, {
      headers: {
        "User-Agent": UA,
        Accept: "application/json, text/plain, */*",
        "Accept-Language": "en-US,en;q=0.9",
        Referer: `${base}/`,
        Origin: base,
      },
    }, 7500, true);
    if (!t0Res || !t0Res.ok) return [];
    const api = await t0Res.json();
    if (!api || !api.src) return [];
    const embed = await fetchTextSafe(`${base}${api.src}`, `${base}/`, 7500, true);
    if (!embed || !embed.text) return [];
    const token = embed.text.match(/'token':\s*'([^']+)'/);
    const expires = embed.text.match(/'expires':\s*'([^']+)'/);
    const pl = embed.text.match(/url:\s*'(https?:\/\/[^']+\/playlist\/[^']+)'/);
    if (!token || !expires || !pl) return [];
    const sep = pl[1].includes("?") ? "&" : "?";
    const master = `${pl[1]}${sep}token=${token[1]}&expires=${expires[1]}`;
    return [{
      name: `${label} ⚡ 1080p`,
      title: "VixSrc • CinebyMom • FlixMomo • 1080p (HLS, multi-audio + subtitles)",
      url: master,
      behaviorHints: {
        notWebReady: true,
        proxyHeaders: {
          request: {
            "User-Agent": UA,
            Referer: `${base}/`,
            Origin: base,
          },
        },
      },
    }];
  } catch (_) {
    return [];
  }
}

async function resolveQdramaPageUrl(titles, episode) {
  const rawTitle = (titles && titles[0]) ? String(titles[0]) : "";
  const cleanTitle = rawTitle.replace(/^(?:مسلسل|فيلم|انمي|أنمي|برنامج)\s+/i, "").replace(/\s+(?:الموسم|الجزء)\s+\S+.*$/i, "").trim();
  if (!cleanTitle) return null;
  const queries = episode != null ? [`${cleanTitle} الحلقة ${episode}`, cleanTitle] : [cleanTitle];
  for (const q of queries) {
    const res = await fetchTextSafe(`https://hd.q-drama.com/search.php?keywords=${encodeURIComponent(q)}`, "https://hd.q-drama.com/", 5500);
    if (!res || !res.text) continue;
    const matches = [...res.text.matchAll(/<a[^>]*href=["'](https?:\/\/[^"']*watch\.php\?vid=[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
    if (episode != null) {
      const epRe = new RegExp(`(?:الحلقة|حلقة|ep(?:isode)?)\\s*0*${episode}(?!\\d)`, "i");
      const exact = matches.find((m) => epRe.test(m[2].replace(/<[^>]+>/g, " ")));
      if (exact) return exact[1];
    }
    if (matches[0]) return matches[0][1];
  }
  return null;
}

function detectSourceProvider(baseId, meta, targetUrl) {
  if (baseId && baseId.includes("_")) {
    const p = baseId.split("_")[0].toLowerCase();
    if (p === "cine") return "cinemana";
    if (p === "alooy") return "alooytv";
    return p;
  }
  const hints = [targetUrl, meta && meta.website, meta && meta.logo].filter(Boolean).join(" ");
  if (!hints) return null;
  const rules = [
    [/ramoflix/i, "ramoflix"],
    [/flixmomo/i, "flixmomo"],
    [/cineby\.mom/i, "cinebymom"],
    [/egybeest/i, "egybeest"],
    [/egyseed/i, "egyseed"],
    [/cinemana/i, "cinemana"],
    [/cee\.buzz/i, "cee"],
    [/3shq|3isk|eshq|al3sk/i, "3isk"],
    [/akwam|ak\.sv/i, "akwam"],
    [/alooy|ilooy|fitnur\.com\/alooy/i, "alooytv"],
    [/brstee?j|bristeg/i, "bristege"],
    [/q-drama/i, "qdrama"],
    [/krmz/i, "krmzy"],
    [/myseed/i, "myseed"],
    [/aflaam/i, "aflaam"],
    [/lodynet/i, "lodynet"],
    [/eseek|gesseh/i, "eseek"],
    [/fasel|fassel/i, "faselhd"],
  ];
  for (const [re, name] of rules) {
    if (re.test(hints)) return name;
  }
  try {
    const host = new URL(targetUrl || (meta && meta.website)).hostname.replace(/^www\./, "");
    return host.split(".")[0].toLowerCase() || null;
  } catch (_) {
    return null;
  }
}

const PREFIX_BASES = {
  myseed: "https://m.myseed.tv",
  akwam: "https://akwam.ss",
  bristege: "https://brsteej.space",
  "3isk": "https://3shq.net",
  qdrama: "https://hd.q-drama.com",
  lodynet: "https://lodynet.watch",
  krmzy: "https://krmzy.cam",
  aflamstream: "https://aflamstream.com",
  egybet: "https://egybesttv.net",
  egybeest: "https://egybeest.com",
  egyseed: "https://egyseed.org",
  ramoflix: "https://ramoflix.org",
  faselhd: "https://w.fasel-hd.net",
  faselhd2: "https://w.fasel-hd.net",
  mycima: "https://mycima.tours",
  shahid4u: "https://shahied-4u.net",
  aflaam: "https://aflaam.com",
  aia2tv: "https://aia2tv.com",
};

function decodeIdSlug(slug) {
  const pct = String(slug || "").replace(/~([0-9a-fA-F]{2})/g, "%$1");
  try { return decodeURIComponent(pct); } catch (_) { return pct; }
}

function reconstructTargetUrl(baseId) {
  const idx = String(baseId || "").indexOf("_");
  if (idx <= 0) return null;
  const prefix = baseId.slice(0, idx);
  const base = PREFIX_BASES[prefix];
  if (!base) return null;
  const slug = decodeIdSlug(baseId.slice(idx + 1)).replace(/__/g, "/").replace(/^\/+|\/+$/g, "");
  if (!slug) return null;
  return `${base}/${encodeURI(slug)}/`;
}

function wantsProgressiveFormat(request, pathname) {
  if (/\.sse$/i.test(pathname)) return "sse";
  if (/\.ndjson$/i.test(pathname)) return "ndjson";
  if (!request) return null;
  try {
    const u = new URL(request.url);
    const fmt = (u.searchParams.get("format") || "").toLowerCase();
    if (fmt === "sse") return "sse";
    if (fmt === "ndjson") return "ndjson";
    if (u.searchParams.get("stream") === "1" || u.searchParams.get("progressive") === "1") return "ndjson";
    const accept = (request.headers.get("accept") || "").toLowerCase();
    if (accept.includes("text/event-stream")) return "sse";
    if (accept.includes("application/x-ndjson")) return "ndjson";
  } catch (_) {}
  return null;
}

function handleProgressiveStream(type, rawId, dataBase, request, ctx, format) {
  const memKey = `${type}:${rawId}`;
  const isSse = format === "sse";
  const contentType = isSse ? "text/event-stream; charset=utf-8" : "application/x-ndjson; charset=utf-8";
  const encoder = new TextEncoder();

  const encodeEvent = (eventName, payload) => {
    const body = JSON.stringify(payload);
    return encoder.encode(isSse ? `event: ${eventName}\ndata: ${body}\n\n` : `${body}\n`);
  };

  const jsonCacheKey = request
    ? new Request(request.url.replace(/\.(?:sse|ndjson)(\?.*)?$/i, ".json"), { method: "GET" })
    : null;
  const cache = typeof caches !== "undefined" ? caches.default : null;

  const stream = new ReadableStream({
    async start(controller) {
      const seenUrls = new Set();
      let emittedCount = 0;

      const send = (eventName, payload) => {
        try { controller.enqueue(encodeEvent(eventName, payload)); } catch (_) {}
      };

      const memHit = cacheGet(STREAM_MEM_CACHE, memKey);
      if (memHit !== undefined) {
        if (memHit.length > 0) {
          send("batch", { type: "batch", provider: "cache", streams: memHit, count: memHit.length });
        }
        send("done", { type: "done", totalStreams: memHit.length, cached: true });
        try { controller.close(); } catch (_) {}
        return;
      }

      const emitBatch = (provider, rawList) => {
        if (!Array.isArray(rawList) || rawList.length === 0) return;
        const fresh = [];
        for (const item of rawList) {
          const clean = stripInternalFields(item);
          if (!clean || !clean.url || seenUrls.has(clean.url)) continue;
          seenUrls.add(clean.url);
          fresh.push(clean);
        }
        if (fresh.length === 0) return;
        emittedCount += fresh.length;
        send("batch", { type: "batch", provider, streams: fresh, count: fresh.length });
      };

      const finish = (finalStreams, ttlSec = 300) => {
        const cleanStreams = (finalStreams || []).map(stripInternalFields);
        cacheSet(STREAM_MEM_CACHE, memKey, cleanStreams, cleanStreams.length > 0 ? Math.min(ttlSec, 180) * 1000 : 20000, 300);
        if (cache && jsonCacheKey && cleanStreams.length > 0 && ctx && typeof ctx.waitUntil === "function") {
          const toCache = new Response(JSON.stringify({ streams: cleanStreams }), {
            status: 200,
            headers: {
              ...CORS_HEADERS,
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": `public, max-age=${ttlSec}`,
            },
          });
          ctx.waitUntil(cache.put(jsonCacheKey, toCache));
        }
        return cleanStreams;
      };

      try {
        const finalStreams = await handleStreamInner(type, rawId, dataBase, finish, emitBatch);
        // Emit any fallback/late streams not previously emitted
        if (Array.isArray(finalStreams) && finalStreams.length > 0) {
          emitBatch("final", finalStreams);
        }
        send("done", { type: "done", totalStreams: emittedCount, cached: false });
      } catch (err) {
        send("error", { type: "error", message: String((err && err.message) || err) });
        send("done", { type: "done", totalStreams: emittedCount, cached: false });
      } finally {
        try { controller.close(); } catch (_) {}
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": contentType,
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
    },
  });
}

async function handleStream(type, rawId, dataBase, request, ctx) {
  const pathname = request ? new URL(request.url).pathname : "";
  const progressiveFormat = wantsProgressiveFormat(request, pathname);
  if (progressiveFormat) {
    return handleProgressiveStream(type, rawId, dataBase, request, ctx, progressiveFormat);
  }

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = request ? new Request(request.url, { method: "GET" }) : null;
  if (cache && cacheKey) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  const memKey = `${type}:${rawId}`;
  const memHit = cacheGet(STREAM_MEM_CACHE, memKey);
  if (memHit !== undefined) {
    return jsonResponse({ streams: memHit }, 200, memHit.length > 0 ? 120 : 0);
  }

  const respondAndCache = (streams, ttlSec = 300) => {
    const cleanStreams = (streams || []).map(stripInternalFields);
    cacheSet(STREAM_MEM_CACHE, memKey, cleanStreams, cleanStreams.length > 0 ? Math.min(ttlSec, 180) * 1000 : 20000, 300);
    const resp = jsonResponse({ streams: cleanStreams }, 200, cleanStreams.length > 0 ? Math.min(ttlSec, 120) : 0);
    if (cache && cacheKey && cleanStreams.length > 0 && ctx && typeof ctx.waitUntil === "function") {
      const toCache = new Response(JSON.stringify({ streams: cleanStreams }), {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": `public, max-age=${ttlSec}`,
        },
      });
      ctx.waitUntil(cache.put(cacheKey, toCache));
    }
    return resp;
  };

  if (STREAM_IN_FLIGHT.has(memKey)) {
    const shared = await STREAM_IN_FLIGHT.get(memKey);
    return jsonResponse({ streams: shared }, 200, shared.length > 0 ? 120 : 0);
  }

  let resolveInFlight;
  let resolved = false;
  STREAM_IN_FLIGHT.set(memKey, new Promise((r) => { resolveInFlight = r; }));
  const finish = (streams, ttlSec = 300) => {
    const cleanStreams = (streams || []).map(stripInternalFields);
    if (!resolved) {
      resolved = true;
      resolveInFlight(cleanStreams);
      STREAM_IN_FLIGHT.delete(memKey);
    }
    return respondAndCache(cleanStreams, ttlSec);
  };
  try {
    return await handleStreamInner(type, rawId, dataBase, finish, null);
  } finally {
    if (!resolved) {
      resolved = true;
      resolveInFlight([]);
      STREAM_IN_FLIGHT.delete(memKey);
    }
  }
}

async function handleStreamInner(type, rawId, dataBase, respondAndCache, onProgress) {
  const emit = (provider, list) => {
    if (typeof onProgress === "function" && Array.isArray(list) && list.length > 0) {
      try { onProgress(provider, list); } catch (_) {}
    }
  };

  const id = decodeURIComponent(rawId);
  let baseId = id;
  let season = null;
  let episode = null;
  const colonParts = id.split(":");
  if (colonParts.length >= 4 && /^(?:tmdb|imdb)$/i.test(colonParts[0])) {
    baseId = `${colonParts[0]}:${colonParts[1]}`;
    season = parseInt(colonParts[2], 10);
    episode = parseInt(colonParts[3], 10);
  } else if (colonParts.length >= 3 && /^\d+$/.test(colonParts[1]) && /^\d+$/.test(colonParts[2])) {
    baseId = colonParts[0];
    season = parseInt(colonParts[1], 10);
    episode = parseInt(colonParts[2], 10);
  } else {
    const seTail = id.match(/^(.*)_s(\d+)e(\d+)$/i);
    if (seTail) {
      baseId = seTail[1];
      season = parseInt(seTail[2], 10);
      episode = parseInt(seTail[3], 10);
    }
  }

  // Direct Cinemana / CEE custom IDs — zero extra lookups
  if (baseId.startsWith("cine_")) {
    const nb = baseId.slice(5).replace(/^cinemana-/, "");
    const streams = await resolveShabakatyStreams("https://cinemana.shabakaty.cc", "Cinemana 🇮🇶", "cinemana", { directNb: nb, type, season, episode });
    if (streams.length > 0) return respondAndCache(streams, 600);
  }
  if (baseId.startsWith("cee_")) {
    const nb = baseId.slice(4).replace(/^cee-/, "");
    const streams = await resolveShabakatyStreams("https://cee.buzz", "CEE 🇮🇶", "cee", { directNb: nb, type, season, episode });
    if (streams.length > 0) return respondAndCache(streams, 600);
  }

  // 1. Lookup addon/meta + resolve external TMDB/IMDb IDs first + load provider health status in parallel
  const extInfo = parseExternalId(baseId);
  const isRawImdb = extInfo.kind === "imdb";
  const isDirectCineby = /^cinebymom_\d+$/i.test(baseId);
  const [metaJson, tmdbInfoEarly, deadProviders] = await Promise.all([
    isDirectCineby
      ? Promise.resolve(null)
      : fetchJsonCached(`${dataBase}/addon/meta/${type}/${encodeURIComponent(baseId)}.json`, 300000, 5000),
    isRawImdb
      ? resolveTmdbSearchInfo(extInfo.imdbId, type)
      : (extInfo.tmdbId ? resolveTmdbDetailsInfo(extInfo.tmdbId, type) : Promise.resolve(null)),
    loadDeadProviders(dataBase),
  ]);
  const isDead = (id) => Boolean(deadProviders && deadProviders.has(String(id || "").toLowerCase()));

  let targetUrl = null;
  let meta = metaJson && metaJson.meta;
  if (baseId.startsWith("egybeest_")) {
    const slug = decodeURIComponent(baseId.slice(9).replace(/~([0-9a-fA-F]{2})/g, "%$1")).replace(/__/g, "/").replace(/^\/+/, "");
    targetUrl = slug.startsWith("http") ? slug : `https://egybeest.com/${slug}`;
  } else if (baseId.startsWith("shooflive_")) {
    const slug = decodeURIComponent(baseId.slice(10).replace(/~([0-9a-fA-F]{2})/g, "%$1")).replace(/__/g, "/").replace(/^\/+/, "");
    targetUrl = slug.startsWith("http") ? slug : `https://shooflive.vip/${slug}`;
    if (!meta) {
      const page = await fetchTextSafe(targetUrl, "https://shooflive.vip/", 4500);
      if (page && page.text) {
        const rawTitle = (page.text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || page.text.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "")
          .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        const name = rawTitle.replace(/^(?:مشاهدة\s+)?(?:فيلم|مسلسل)\s+/i, "").replace(/\s+(?:مترجم|مدبلج|اون\s*لاين|مشاهدة.*|كامل\s+جميع.*|كامل).*$/i, "").trim();
        const year = (name.match(/\b(19|20)\d{2}\b/) || [])[0] || undefined;
        if (name) meta = { id: baseId, type, name, releaseInfo: year, website: targetUrl };
        if (type === "series" && episode != null && !/\/episode\//i.test(targetUrl)) {
          const liveEps = await scrapeLiveEpisodes(targetUrl, name || "");
          const match = liveEps.find((e) => e.episode === episode && e.season === (season || 1))
            || liveEps.find((e) => e.episode === episode);
          if (match && match.url) targetUrl = match.url;
        }
      }
    } else if (type === "series" && episode != null && !/\/episode\//i.test(targetUrl)) {
      const liveEps = await scrapeLiveEpisodes(targetUrl, meta.name || "");
      const match = liveEps.find((e) => e.episode === episode && e.season === (season || 1))
        || liveEps.find((e) => e.episode === episode);
      if (match && match.url) targetUrl = match.url;
    }
  } else if (baseId.startsWith("bristege_")) {
    const slug = decodeURIComponent(baseId.slice(9).replace(/~([0-9a-fA-F]{2})/g, "%$1")).replace(/__/g, "/").replace(/^\/+/, "");
    targetUrl = slug.startsWith("http") ? slug : `https://brsteej.space/${slug}`;
    const page = await fetchTextSafe(targetUrl, "https://brsteej.space/", 4500);
    if (page && page.text) {
      const baseOrigin = new URL(page.url || "https://brsteej.space").origin;
      const rawTitle = (page.text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || page.text.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "")
        .replace(/<[^>]+>/g, " ").replace(/\s*\|.*$/, "").replace(/\s+/g, " ").trim();
      const name = rawTitle.replace(/^(?:مشاهدة\s+)?(?:فيلم|مسلسل)\s+/i, "").trim();
      if (!meta && name) meta = { id: baseId, type, name, website: targetUrl };
      if (type === "series" && episode != null && !/\/episode\//i.test(targetUrl)) {
        const eps = parseBristegeEpisodes(page.text, baseOrigin);
        const match = eps.find((e) => e.episode === episode && e.season === (season || 1))
          || eps.find((e) => e.episode === episode)
          || eps[0];
        if (match && match.url) targetUrl = match.url;
      }
    }
  } else if (baseId.startsWith("egyseed_")) {
    const slug = decodeURIComponent(baseId.slice(8).replace(/~([0-9a-fA-F]{2})/g, "%$1")).replace(/__/g, "/").replace(/^\/+/, "");
    targetUrl = slug.startsWith("http") ? slug : `https://egyseed.org/${slug}`;
    if (!meta) {
      const page = await fetchTextSafe(targetUrl, "https://egyseed.org/", 4500);
      if (page && page.text) {
        const rawTitle = (page.text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || page.text.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "")
          .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        const name = rawTitle.replace(/^(?:مشاهدة\s+)?(?:فيلم|مسلسل)\s+/i, "").replace(/\s+(?:مترجم|مدبلج|اون\s*لاين|مشاهدة.*|كامل\s+جميع.*).*$/i, "").trim();
        const year = (name.match(/\b(19|20)\d{2}\b/) || [])[0] || undefined;
        if (name) meta = { id: baseId, type, name, releaseInfo: year, website: targetUrl };
        if (type === "series" && episode != null && !/\/egyepisode-/i.test(targetUrl)) {
          const eps = parseEgySeedEpisodes(page.text);
          const match = eps.find((e) => e.episode === episode && e.season === (season || 1))
            || eps.find((e) => e.episode === episode);
          if (match && match.url) targetUrl = match.url;
        }
      }
    } else if (type === "series" && episode != null && !/\/egyepisode-/i.test(targetUrl)) {
      const liveEps = await scrapeLiveEpisodes(targetUrl, meta.name || "");
      const match = liveEps.find((e) => e.episode === episode && e.season === (season || 1))
        || liveEps.find((e) => e.episode === episode);
      if (match && match.url) targetUrl = match.url;
    }
  }
  if (meta) {
    if (type === "series" && episode != null && Array.isArray(meta.videos)) {
      const v = meta.videos.find((x) => Number(x.episode) === episode && (Number(x.season) || 1) === (season || 1));
      if (v && v.episodeUrl) targetUrl = v.episodeUrl;
    }
    if (!targetUrl && type === "series" && episode != null) {
      const seriesUrl = await resolveSeriesPageUrl(meta, baseId);
      if (seriesUrl) {
        const liveEps = await scrapeLiveEpisodes(seriesUrl, meta.name);
        const match = liveEps.find((e) => e.episode === episode && e.season === (season || 1))
          || liveEps.find((e) => e.episode === episode);
        if (match && match.url) targetUrl = match.url;
      }
    }
    if (!targetUrl && meta.website && !isHomepageUrl(meta.website)) targetUrl = meta.website;
  }
  if (!targetUrl && baseId.startsWith("qdrama_")) {
    const slugTitle = decodeURIComponent(baseId.slice(7).replace(/~([0-9a-fA-F]{2})/g, "%$1")).replace(/[-_]+/g, " ").trim();
    const qTitles = (meta && meta.name) ? [meta.name, slugTitle] : [slugTitle];
    targetUrl = await resolveQdramaPageUrl(qTitles, episode);
  }
  if (!targetUrl) {
    targetUrl = reconstructTargetUrl(baseId);
  }

  const directImdb = isRawImdb
    ? extInfo.imdbId
    : ((meta && meta.imdb_id) || (tmdbInfoEarly && tmdbInfoEarly.imdbId) || null);
  const cleanTitles = collectUniqueTitles(
    extractCleanSearchTitles(meta, baseId, tmdbInfoEarly),
    tmdbInfoEarly && tmdbInfoEarly.originalTitle,
    tmdbInfoEarly && tmdbInfoEarly.arabicTitle
  );
  const shabakatyOpts = {
    imdbId: directImdb,
    tmdbId: (tmdbInfoEarly && tmdbInfoEarly.tmdbId) || extInfo.tmdbId || null,
    titles: cleanTitles,
    year: (meta && meta.releaseInfo ? extractYear(meta.releaseInfo) : null) ||
          (tmdbInfoEarly && tmdbInfoEarly.year ? extractYear(tmdbInfoEarly.year) : null),
    type,
    season,
    episode,
  };
  const immediateTmdb = extInfo.tmdbId || shabakatyOpts.tmdbId;

  const sourceProvider = detectSourceProvider(baseId, meta, targetUrl);
  const providerLabel = sourceProvider ? sourceProvider.toUpperCase() : "Arabic Nuvio";

  // Query highest-priority providers (Cinemana, CEE, MySeed) FIRST, then scan ALL remaining providers to completion
  // without dropping any source, emitting each provider's results immediately as it finishes.
  const buckets = { source: [], cine: [], cee: [], myseed: [], vix: [], catalog: [] };
  const tasks = [];
  let sourceSettled = !targetUrl && !isDirectCineby;
  if (targetUrl) {
    tasks.push(resolveLiveStreamsFromPage(targetUrl, providerLabel).then(async (r) => {
      buckets.source = await filterPlayableStreams(r || [], true);
      emit(sourceProvider || "source", buckets.source);
      return buckets.source;
    }).finally(() => {
      sourceSettled = true;
    }));
  }
  // Tier 1 (highest priority): Cinemana, CEE, and MySeed queried first
  if (shabakatyOpts.imdbId || shabakatyOpts.titles.length) {
    if (!isDead("cinemana")) {
      tasks.push(resolveShabakatyStreams("https://cinemana.shabakaty.cc", "Cinemana 🇮🇶", "cinemana", shabakatyOpts).then((r) => {
        buckets.cine = r || [];
        emit("cinemana", buckets.cine);
        return buckets.cine;
      }));
    }
    if (!isDead("cee")) {
      tasks.push(resolveShabakatyStreams("https://cee.buzz", "CEE 🇮🇶", "cee", shabakatyOpts).then((r) => {
        buckets.cee = r || [];
        emit("cee", buckets.cee);
        return buckets.cee;
      }));
    }
  }
  if (cleanTitles.length > 0 && sourceProvider !== "myseed" && !isDead("myseed")) {
    tasks.push(
      resolveSingleLiveArabicSite(MYSEED_LIVE_SITE, {
        titles: cleanTitles,
        year: shabakatyOpts.year,
        type,
        season,
        episode,
        onProviderResult: emit,
      }).then((r) => {
        buckets.myseed = r || [];
        return buckets.myseed;
      })
    );
  }
  // Tier 2: all other synced catalog sources, live Arabic sites, and VixSrc scanned in parallel to completion
  if (cleanTitles.length > 0 || directImdb) {
    tasks.push(
      searchOtherCatalogSources({
        imdbId: directImdb,
        titles: cleanTitles,
        year: shabakatyOpts.year,
        type,
        season,
        episode,
        excludeProvider: sourceProvider,
        excludeBaseId: baseId,
        dataBase,
        deadProviders,
        onProviderResult: emit,
      }).then((r) => {
        buckets.catalog = [...buckets.catalog, ...(r || [])];
        return r || [];
      })
    );
  }
  if (cleanTitles.length > 0) {
    tasks.push(
      searchLiveArabicSites({
        titles: cleanTitles,
        year: shabakatyOpts.year,
        type,
        season,
        episode,
        excludeProvider: sourceProvider,
        deadProviders,
        onProviderResult: emit,
      }).then((r) => {
        buckets.catalog = [...buckets.catalog, ...(r || [])];
        return r || [];
      })
    );
  }
  if (immediateTmdb && !isDead("vixsrc")) {
    tasks.push(resolveVixSrcStreams(immediateTmdb, type, season, episode, sourceProvider === "flixmomo" || sourceProvider === "cinebymom" ? providerLabel : "VixSrc").then((r) => {
      buckets.vix = r || [];
      emit("vixsrc", buckets.vix);
      return buckets.vix;
    }).finally(() => {
      if (isDirectCineby) sourceSettled = true;
    }));
  } else if (isDirectCineby) {
    sourceSettled = true;
  } else if (directImdb && !tmdbInfoEarly && !isDead("vixsrc")) {
    tasks.push(
      resolveTmdbSearchInfo(directImdb, type).then((ti) => {
        if (!ti || !ti.tmdbId) return [];
        return resolveVixSrcStreams(ti.tmdbId, type, season, episode, "VixSrc").then((r) => {
          buckets.vix = r || [];
          emit("vixsrc", buckets.vix);
          return buckets.vix;
        });
      })
    );
  } else if (!immediateTmdb && !directImdb && cleanTitles.length > 0) {
    // Even for custom Arabic IDs with no IMDb/TMDB ID yet, resolve TMDB by title in Wave 1 in parallel
    tasks.push(
      resolveTmdbByTitle(cleanTitles, type, shabakatyOpts.year).then(async (ti) => {
        if (!ti || !ti.tmdbId) return [];
        const subTasks = [];
        if (!isDead("vixsrc")) {
          subTasks.push(resolveVixSrcStreams(ti.tmdbId, type, season, episode, "VixSrc").then((r) => {
            buckets.vix = [...buckets.vix, ...(r || [])];
            emit("vixsrc", r || []);
            return r || [];
          }));
        }
        if (ti.imdbId && buckets.cine.length === 0 && buckets.cee.length === 0) {
          const opts = { ...shabakatyOpts, imdbId: ti.imdbId, tmdbId: ti.tmdbId, titles: [...new Set([...cleanTitles, ...(ti.titles || [])])] };
          if (!isDead("cinemana")) {
            subTasks.push(resolveShabakatyStreams("https://cinemana.shabakaty.cc", "Cinemana 🇮🇶", "cinemana", opts).then((r) => {
              if (buckets.cine.length === 0) buckets.cine = r || [];
              emit("cinemana", r || []);
              return r || [];
            }));
          }
          if (!isDead("cee")) {
            subTasks.push(resolveShabakatyStreams("https://cee.buzz", "CEE 🇮🇶", "cee", opts).then((r) => {
              if (buckets.cee.length === 0) buckets.cee = r || [];
              emit("cee", r || []);
              return r || [];
            }));
          }
        }
        return await awaitAllWithin(subTasks, 10000);
      })
    );
  }

  // Return promptly once playable streams arrive (while giving the primary source page time to finish).
  await new Promise((resolve) => {
    if (!tasks || tasks.length === 0) { resolve(); return; }
    let settled = 0;
    let done = false;
    let graceTimer = null;
    const isStreaming = typeof onProgress === "function";
    const hardMs = isStreaming ? 8500 : 6500;
    const graceMs = isStreaming ? 1800 : 1400;
    const fastGraceMs = isStreaming ? 800 : 450;
    const sourceWaitMs = 3600;
    const fastCount = isStreaming ? 6 : 4;
    let fastArmed = false;
    const countFound = () => buckets.cine.length + buckets.cee.length + buckets.myseed.length + buckets.catalog.length + buckets.vix.length + buckets.source.length;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(hardTimer);
      if (graceTimer) clearTimeout(graceTimer);
      resolve();
    };
    const armGrace = () => {
      if (done) return;
      const cnt = countFound();
      if (cnt === 0) return;
      // Don't cut off the primary source page (e.g. Akwam 2-hop /watch/) after 450ms while it is still resolving.
      if (!sourceSettled) {
        if (!graceTimer) graceTimer = setTimeout(finish, sourceWaitMs);
        return;
      }
      if (cnt >= fastCount && !fastArmed) {
        fastArmed = true;
        if (graceTimer) clearTimeout(graceTimer);
        graceTimer = setTimeout(finish, fastGraceMs);
      } else if (!graceTimer) {
        graceTimer = setTimeout(finish, graceMs);
      }
    };
    const hardTimer = setTimeout(finish, hardMs);
    for (const p of tasks) {
      Promise.resolve(p).then(() => {
        armGrace();
      }, () => {
        armGrace();
      }).finally(() => {
        settled++;
        if (settled >= tasks.length) finish();
      });
    }
  });

  let combined;
  if (sourceProvider === "cinemana") {
    combined = rankTopProvidersFirst([...buckets.cine, ...buckets.source, ...buckets.cee, ...buckets.myseed, ...buckets.catalog, ...buckets.vix]);
  } else if (sourceProvider === "cee") {
    combined = dedupeStreams([...buckets.cee, ...buckets.source, ...buckets.cine, ...buckets.myseed, ...buckets.catalog, ...buckets.vix]);
  } else if (sourceProvider === "myseed") {
    combined = dedupeStreams([...buckets.source, ...buckets.myseed, ...buckets.cine, ...buckets.cee, ...buckets.catalog, ...buckets.vix]);
  } else if (sourceProvider === "ramoflix" || sourceProvider === "flixmomo" || sourceProvider === "cinebymom") {
    combined = dedupeStreams([...buckets.vix, ...buckets.source, ...rankTopProvidersFirst([...buckets.cine, ...buckets.cee, ...buckets.myseed, ...buckets.catalog])]);
  } else if (sourceProvider) {
    // Keep verified primary streams first, followed immediately by Cinemana -> CEE -> MySeed -> all other working sources
    const srcVerified = buckets.source.filter((s) => s._verified);
    const srcUnverified = buckets.source.filter((s) => !s._verified);
    combined = dedupeStreams([...srcVerified, ...rankTopProvidersFirst([...buckets.cine, ...buckets.cee, ...buckets.myseed, ...buckets.catalog, ...buckets.vix]), ...srcUnverified]);
  } else {
    combined = rankTopProvidersFirst([...buckets.cine, ...buckets.cee, ...buckets.myseed, ...buckets.catalog, ...buckets.vix, ...buckets.source]);
  }

  if (combined.length > 0) {
    return respondAndCache(combined, 300);
  }

  // 1b. If the source provider's stored page returned nothing, retry via live search on that site (e.g. stale/moved episodeUrl)
  if (sourceProvider && cleanTitles.length > 0 && !isDead(sourceProvider)) {
    const retrySite = LIVE_DIRECT_SITES.find((s) => s.id === sourceProvider);
    if (retrySite && hasSubrequestBudget(2)) {
      const retryStreams = await resolveSingleLiveArabicSite(retrySite, {
        titles: cleanTitles,
        year: shabakatyOpts.year,
        type,
        season,
        episode,
        onProviderResult: emit,
      });
      if (retryStreams && retryStreams.length > 0) {
        return respondAndCache(dedupeStreams(retryStreams), 300);
      }
    }
  }

  // 2. Fallback to static addon/stream from `data` branch (filtering out expired / HTML error links)
  const staticJson = await fetchJsonCached(`${dataBase}/addon/stream/${type}/${encodeURIComponent(id)}.json`, 120000, 5500);
  const validStatic = await filterPlayableStreams((staticJson && staticJson.streams) || []);
  return respondAndCache(validStatic, 60);
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (ACTIVE_REQUESTS === 0) SUBREQ_USED = 0;
    ACTIVE_REQUESTS += 1;
    try {

    if (env && env.TMDB_API_KEY && String(env.TMDB_API_KEY).trim()) {
      TMDB_API_KEY = String(env.TMDB_API_KEY).trim();
    }
    const dataBase = ((env && env.DATA_RAW_BASE) || DEFAULT_DATA_BASE).replace(/\/+$/, "");
    const url = new URL(request.url);
    const pathname = url.pathname;
    const workerOrigin = url.origin;

    if (pathname === "/img") {
      return handleImageProxy(request, url.searchParams.get("u"), ctx);
    }

    if (pathname === "/poster") {
      return handleBetterPoster(request, url.searchParams.get("id"), url.searchParams.get("fb"), ctx);
    }

    if (pathname === "/" || pathname === "/manifest.json") {
      return withEdgeCache(request, ctx, 300, () => handleManifest(dataBase));
    }

    if (pathname === "/status.json") {
      return withEdgeCache(request, ctx, 300, async () => {
        const status = await fetchJsonCached(`${dataBase}/status.json`, 300000, 3500);
        return jsonResponse(status || { updatedAt: null, deadProviders: [], providers: {} }, 200, 300);
      });
    }

    // /catalog/:type/:id.json or /catalog/:type/:id/:extra.json
    const catMatch = pathname.match(/^\/catalog\/(movie|series)\/([^/]+?)(?:\/([^/]+))?\.json$/);
    if (catMatch) {
      const [, type, catId, extraStr] = catMatch;
      const params = new URLSearchParams(extraStr ? decodeURIComponent(extraStr) : "");
      const searchQ = params.get("search");
      if (searchQ) {
        return withEdgeCache(request, ctx, 120, () => handleSearch(type, searchQ, dataBase, workerOrigin));
      }
      const skip = params.get("skip");
      return withEdgeCache(request, ctx, 300, async () => {
        if (catId === "src_egybeest_movies" || catId === "src_egybeest_series") {
          const page = Math.floor(Number(skip || 0) / 50) + 1;
          const catPath = type === "movie"
            ? "/category/%D8%A7%D9%81%D9%84%D8%A7%D9%85-%D8%A7%D8%AC%D9%86%D8%A8%D9%8A"
            : "/category/%D9%85%D8%B3%D9%84%D8%B3%D9%84%D8%A7%D8%AA-%D8%A7%D8%AC%D9%86%D8%A8%D9%8A";
          let r = await fetchTextSafe(`https://egybeest.com${catPath}${page > 1 ? `?page=${page}` : ""}`, "https://egybeest.com/", 3200);
          if (!r || !r.text) {
            r = await fetchTextSafe(`https://egybeest.cam${catPath}${page > 1 ? `?page=${page}` : ""}`, "https://egybeest.cam/", 2400);
          }
          if (r && r.text) {
            const baseOrigin = new URL(r.url || "https://egybeest.com").origin;
            const metas = [];
            const seen = new Set();
            for (const m of r.text.matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*show-card[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi)) {
              const website = absUrl(m[1], baseOrigin);
              if (!website || seen.has(website)) continue;
              seen.add(website);
              const block = m[2];
              const imgM = block.match(/<img[^>]*\b(?:data-src|data-lazy-src|src)=["']([^"']+)["']/i) ||
                           block.match(/\b(?:data-src|data-lazy-src)=["']([^"']+)["']/i);
              const altM = block.match(/\balt=["']([^"']+)["']/i) ||
                           block.match(/<h[2-5][^>]*>([\s\S]*?)<\/h[2-5]>/i);
              const rawImg = imgM && imgM[1] && !/^data:/i.test(imgM[1]) ? imgM[1] : null;
              const rawTitle = altM && altM[1] ? altM[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : null;
              if (!rawImg || !rawTitle) continue;
              const absPoster = absUrl(rawImg, baseOrigin);
              let rawPath = new URL(website).pathname;
              try { rawPath = decodeURIComponent(rawPath); } catch (_) {}
              const slug = rawPath.replace(/^\/+|\/+$/g, "").replace(/\//g, "__");
              const enc = slug.replace(/[^A-Za-z0-9._-]/g, (ch) => encodeURIComponent(ch).replace(/%/g, "~"));
              metas.push({
                id: `egybeest_${enc}`,
                type,
                name: rawTitle,
                poster: rewritePosterUrl(absPoster, workerOrigin),
                posterShape: "poster",
                website,
              });
            }
            if (metas.length > 0) return jsonResponse(rewritePayloadPosters({ metas }, workerOrigin), 200, 300);
          }
        }
        const SHOOFLIVE_CATALOGS = {
          src_shooflive_arabic_series: { path: "/arabic-series/", isMovie: false, posterShape: "landscape" },
          src_shooflive_arabic_movies: { path: "/arabic-movies/", isMovie: true, posterShape: "poster" },
          src_shooflive_turkish_series: { path: "/turkish-series/", isMovie: false, posterShape: "landscape" },
        };
        if (SHOOFLIVE_CATALOGS[catId]) {
          const cfg = SHOOFLIVE_CATALOGS[catId];
          const perPage = cfg.isMovie ? 50 : 45;
          const page = Math.floor(Number(skip || 0) / perPage) + 1;
          const r = await fetchTextSafe(`https://shooflive.vip${cfg.path}${page > 1 ? `page/${page}/` : ""}`, "https://shooflive.vip/", 5000);
          if (r && r.text) {
            const baseOrigin = new URL(r.url || "https://shooflive.vip").origin;
            const metas = [];
            const seen = new Set();
            for (const m of r.text.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)) {
              const block = m[1];
              const aM = block.match(/<a\b[^>]*href=(?:"([^"]+)"|'([^']+)'|([^\s"'<>]+))[^>]*>/i);
              const rawHref = aM ? (aM[1] || aM[2] || aM[3] || "") : "";
              if (!rawHref) continue;
              const website = absUrl(rawHref, baseOrigin);
              if (!website || seen.has(website)) continue;
              if (cfg.isMovie && !/\/movies\/(?!$)/i.test(website)) continue;
              if (!cfg.isMovie && !/\/series\/(?!$)/i.test(website)) continue;
              let rawImg = "";
              for (const im of block.matchAll(/\b(?:data-src|data-lazy-src|data-original|data-bg|src)=(?:"([^"]+)"|'([^']+)'|([^\s"'<>]+))/gi)) {
                const cand = (im[1] || im[2] || im[3] || "").trim();
                if (cand && !/^data:/i.test(cand)) { rawImg = cand; break; }
              }
              if (!rawImg) {
                const bgM = block.match(/url\((?:&quot;|["'])?([^"')&]+)(?:&quot;|["'])?\)/i);
                if (bgM && bgM[1] && !/^data:/i.test(bgM[1])) rawImg = bgM[1].trim();
              }
              const titleM = block.match(/\btitle=(?:"([^"]+)"|'([^']+)')/i)
                || block.match(/<div[^>]*class=["'][^"']*title[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)
                || block.match(/\balt=(?:"([^"]+)"|'([^']+)')/i);
              const rawTitle = titleM
                ? (titleM[1] || titleM[2] || "").replace(/<[^>]+>/g, " ").replace(/^(?:مشاهدة\s+)?(?:فيلم|مسلسل)\s+/i, "").replace(/\s+(?:مترجم|مدبلج|كامل)\s*$/i, "").replace(/\s+/g, " ").trim()
                : "";
              if (!rawImg || !rawTitle) continue;
              seen.add(website);
              const poster = absUrl(rawImg, baseOrigin);
              let rawPath = new URL(website).pathname;
              try { rawPath = decodeURIComponent(rawPath); } catch (_) {}
              const slug = rawPath.replace(/^\/+|\/+$/g, "").replace(/\//g, "__");
              const enc = slug.replace(/[^A-Za-z0-9._-]/g, (ch) => encodeURIComponent(ch).replace(/%/g, "~"));
              metas.push({
                id: `shooflive_${enc}`,
                type,
                name: rawTitle,
                poster,
                background: poster,
                posterShape: cfg.posterShape,
                website,
              });
            }
            if (metas.length > 0) return jsonResponse(rewritePayloadPosters({ metas }, workerOrigin), 200, 300);
          }
        }
        const BRISTEGE_CATALOGS = {
          src_bristege_arabic: { path: "/cat03.php?cat=arab8-2025" },
          src_bristege_turkish: { path: "/cat03.php?cat=ty9-2025" },
        };
        if (BRISTEGE_CATALOGS[catId]) {
          const cfg = BRISTEGE_CATALOGS[catId];
          const page = Math.floor(Number(skip || 0) / 24) + 1;
          const catUrl = `https://brsteej.space${cfg.path}${page > 1 ? `&page=${page}` : ""}`;
          const r = await fetchTextSafe(catUrl, "https://brsteej.space/", 5000);
          if (r && r.text) {
            const baseOrigin = new URL(r.url || "https://brsteej.space").origin;
            const metas = [];
            const seen = new Set();
            const addBristegeCard = (href, rawTitle, rawImg) => {
              const website = absUrl(href, baseOrigin);
              if (!website || seen.has(website)) return;
              const cleanTitle = String(rawTitle || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
              if (!cleanTitle || !rawImg || /^data:/i.test(rawImg)) return;
              seen.add(website);
              const poster = absUrl(rawImg.trim(), baseOrigin);
              let rawPath = new URL(website).pathname;
              try { rawPath = decodeURIComponent(rawPath); } catch (_) {}
              const slug = rawPath.replace(/^\/+|\/+$/g, "").replace(/\//g, "__");
              const enc = slug.replace(/[^A-Za-z0-9._-]/g, (ch) => encodeURIComponent(ch).replace(/%/g, "~"));
              metas.push({
                id: `bristege_${enc}`,
                type: "series",
                name: cleanTitle,
                poster,
                background: poster,
                posterShape: "landscape",
                tileShape: "LANDSCAPE",
                website,
              });
            };
            // 1. Featured series cards (ul.pcg-series-grid)
            for (const m of r.text.matchAll(/<a\b[^>]*class=["'][^"']*pcg-series-card[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi)) {
              const full = m[0];
              const inner = m[1];
              const hrefM = full.match(/\bhref=["']([^"']+)["']/i);
              if (!hrefM || !hrefM[1]) continue;
              const titleM = full.match(/\btitle=["']([^"']+)["']/i)
                || inner.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
              const imgM = inner.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i)
                || inner.match(/\bsrcset=["']([^"'\s,]+)/i);
              addBristegeCard(hrefM[1], titleM ? titleM[1] : "", imgM ? imgM[1] : "");
            }
            // 2. Featured & latest episode/series cards (div.thumbnail.pcg-card)
            const cardChunks = r.text.split(/(?=<div\b[^>]*class=["'][^"']*\bpcg-card\b[^"']*["'])/i);
            for (let ci = 1; ci < cardChunks.length; ci++) {
              const chunk = cardChunks[ci].slice(0, 2600);
              const linkM = chunk.match(/<a\b[^>]*href=["'](https?:\/\/[^"']*\/(?:series|episode|watch|movie)\/[^"']+)["'][^>]*>/i)
                || chunk.match(/<h3[^>]*>\s*<a\b[^>]*href=["']([^"'#]+)["'][^>]*>/i);
              if (!linkM || !linkM[1] || /modal-login/i.test(linkM[1])) continue;
              const titleM = linkM[0].match(/\btitle=["']([^"']+)["']/i)
                || chunk.match(/<h3[^>]*>\s*<a\b[^>]*>([\s\S]*?)<\/a>/i)
                || chunk.match(/\balt=["']([^"']+)["']/i);
              const imgM = chunk.match(/<img\b[^>]*\b(?:data-src|src)=["']([^"']+)["']/i)
                || chunk.match(/\bsrcset=["']([^"'\s,]+)/i);
              addBristegeCard(linkM[1], titleM ? titleM[1] : "", imgM ? imgM[1] : "");
            }
            if (metas.length > 0) return jsonResponse(rewritePayloadPosters({ metas }, workerOrigin), 200, 300);
          }
        }
        if (catId === "src_egyseed_movies" || catId === "src_egyseed_series") {
          const page = Math.floor(Number(skip || 0) / 20) + 1;
          const catPath = catId === "src_egyseed_movies" ? "/movies/" : "/series/";
          const r = await fetchTextSafe(`https://egyseed.org${catPath}${page > 1 ? `page/${page}/` : ""}`, "https://egyseed.org/", 4000);
          if (r && r.text) {
            const baseOrigin = new URL(r.url || "https://egyseed.org").origin;
            const metas = [];
            const seen = new Set();
            for (const m of r.text.matchAll(/<a\b[^>]*href=["'](https:\/\/egyseed\.org\/[^"']+)["'][^>]*>([\s\S]{0,600}?)<\/a>/gi)) {
              const website = absUrl(m[1], baseOrigin);
              if (!website || seen.has(website)) continue;
              if (catId === "src_egyseed_movies" && !/\/egyfilm-/i.test(website)) continue;
              if (catId === "src_egyseed_series" && !/\/series\/(?!$)/i.test(website)) continue;
              const block = m[2];
              const imgM = block.match(/<img[^>]*\b(?:data-src|data-lazy-src|src)=["']([^"']+)["']/i);
              const altM = block.match(/\balt=["']([^"']+)["']/i) || block.match(/<h[2-5][^>]*>([\s\S]*?)<\/h[2-5]>/i);
              const rawImg = imgM && imgM[1] && !/^data:/i.test(imgM[1]) ? imgM[1] : null;
              const rawTitle = altM && altM[1] ? altM[1].replace(/<[^>]+>/g, " ").replace(/^(?:مشاهدة\s+)?(?:فيلم|مسلسل)\s+/i, "").replace(/\s+مترجم\s*$/i, "").replace(/\s+/g, " ").trim() : null;
              if (!rawImg || !rawTitle) continue;
              seen.add(website);
              let rawPath = new URL(website).pathname;
              try { rawPath = decodeURIComponent(rawPath); } catch (_) {}
              const slug = rawPath.replace(/^\/+|\/+$/g, "").replace(/\//g, "__");
              const enc = slug.replace(/[^A-Za-z0-9._-]/g, (ch) => encodeURIComponent(ch).replace(/%/g, "~"));
              metas.push({
                id: `egyseed_${enc}`,
                type,
                name: rawTitle,
                poster: absUrl(rawImg, baseOrigin),
                posterShape: "poster",
                website,
              });
            }
            if (metas.length > 0) return jsonResponse(rewritePayloadPosters({ metas }, workerOrigin), 200, 300);
          }
        }
        if (catId === "src_cinebymom_movies" || catId === "src_cinebymom_series") {
          const tmdbType = type === "movie" ? "movie" : "tv";
          const page = Math.floor(Number(skip || 0) / 20) + 1;
          const tmdb = await fetchJsonCached(`https://api.themoviedb.org/3/trending/${tmdbType}/week?api_key=${TMDB_API_KEY}&page=${page}`, 300000, 3500);
          const metas = ((tmdb && tmdb.results) || []).filter((x) => x && x.id && x.poster_path).map((x) => {
            const title = x.title || x.name || x.original_title || x.original_name;
            const poster = `https://image.tmdb.org/t/p/w500${x.poster_path}`;
            const bg = x.backdrop_path ? `https://image.tmdb.org/t/p/original${x.backdrop_path}` : poster;
            const year = (x.release_date || x.first_air_date || "").slice(0, 4);
            return {
              id: `cinebymom_${x.id}`,
              type,
              name: title,
              poster,
              posterShape: "poster",
              background: bg,
              description: x.overview || title,
              releaseInfo: year || undefined,
              imdbRating: x.vote_average ? Number(x.vote_average).toFixed(1) : undefined,
              website: `https://cineby.mom/${tmdbType}/${x.id}`,
            };
          });
          if (metas.length > 0) return jsonResponse(rewritePayloadPosters({ metas }, workerOrigin), 200, 300);
        }
        const upstream = skip && Number(skip) > 0
          ? `${dataBase}/addon/catalog/${type}/${catId}/skip=${Number(skip)}.json`
          : `${dataBase}/addon/catalog/${type}/${catId}.json`;
        const data = await fetchJsonCached(upstream, 300000, 3500);
        const payload = rewritePayloadPosters(data || { metas: [] }, workerOrigin);
        if (
          Array.isArray(payload.metas) &&
          (catId === "src_qdrama_movies" || catId === "src_qdrama_series" || catId === "src_krmzy_movies" || catId === "src_krmzy_series" || catId === "src_egybet_series")
        ) {
          payload.metas = payload.metas.map((m) => (m ? { ...m, posterShape: "landscape" } : m));
        }
        return jsonResponse(payload, 200, 300);
      });
    }

    // /meta/:type/:id.json
    const metaMatch = pathname.match(/^\/meta\/(movie|series)\/(.+)\.json$/);
    if (metaMatch) {
      const [, type, rawId] = metaMatch;
      return withEdgeCache(request, ctx, 300, async () => {
        const decodedId = decodeURIComponent(rawId);
        let data = await fetchJsonCached(`${dataBase}/addon/meta/${type}/${encodeURIComponent(decodedId)}.json`, 300000, 3200);
        if (!data && /^egybeest_/i.test(decodedId)) {
          const slug = decodeURIComponent(decodedId.slice(9).replace(/~([0-9a-fA-F]{2})/g, "%$1")).replace(/__/g, "/").replace(/^\/+/, "");
          const pageUrl = slug.startsWith("http") ? slug : `https://egybeest.com/${slug}`;
          const pr = await fetchTextSafe(pageUrl, "https://egybeest.com/", 4000);
          if (pr && pr.text) {
            const baseOrigin = new URL(pr.url || "https://egybeest.com").origin;
            const title = (pr.text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || pr.text.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || slug).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
            const rawPoster =
              pr.text.match(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i)?.[1] ||
              pr.text.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["']/i)?.[1] ||
              pr.text.match(/<img[^>]*src=["']([^"']*\/photos\/[^"']+)["']/i)?.[1];
            const poster = rawPoster ? rewritePosterUrl(absUrl(rawPoster, baseOrigin), workerOrigin) : undefined;
            let videos;
            if (type === "series") {
              const epMatches = [...pr.text.matchAll(/<a[^>]*href=["'](https?:\/\/[^"']*\/episode\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
              const byKey = new Map();
              for (const em of epMatches) {
                const epText = decodeURIComponent(em[1]) + " " + em[2].replace(/<[^>]+>/g, " ");
                const epM = epText.match(/(?:الحلقة|حلقة|ep(?:isode)?)[-\s:]*(\d+)/i);
                const sM = epText.match(/(?:الموسم|season)[-\s:]*(\d+)/i);
                const epNum = epM ? parseInt(epM[1], 10) : (byKey.size + 1);
                const sNum = sM ? parseInt(sM[1], 10) : 1;
                const k = `${sNum}:${epNum}`;
                if (!byKey.has(k)) {
                  byKey.set(k, { id: `${decodedId}:${sNum}:${epNum}`, title: `Episode ${epNum}`, season: sNum, episode: epNum, episodeUrl: em[1] });
                }
              }
              if (!byKey.size && /\/episode\//i.test(pageUrl)) {
                const epM = decodeURIComponent(pageUrl).match(/(?:الحلقة|حلقة|ep(?:isode)?)[-\s:]*(\d+)/i);
                const epNum = epM ? parseInt(epM[1], 10) : 1;
                byKey.set(`1:${epNum}`, { id: `${decodedId}:1:${epNum}`, title: `Episode ${epNum}`, season: 1, episode: epNum, episodeUrl: pageUrl });
              }
              videos = [...byKey.values()].sort((a, b) => (a.season - b.season) || (a.episode - b.episode));
            }
            data = { meta: { id: decodedId, type, name: title, poster, posterShape: "poster", website: pageUrl, ...(videos ? { videos } : {}) } };
          }
        }
        if (!data && /^shooflive_/i.test(decodedId)) {
          const slug = decodeURIComponent(decodedId.slice(10).replace(/~([0-9a-fA-F]{2})/g, "%$1")).replace(/__/g, "/").replace(/^\/+/, "");
          const pageUrl = slug.startsWith("http") ? slug : `https://shooflive.vip/${slug}`;
          const pr = await fetchTextSafe(pageUrl, "https://shooflive.vip/", 5000);
          if (pr && pr.text) {
            const baseOrigin = new URL(pr.url || "https://shooflive.vip").origin;
            const title = (pr.text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || pr.text.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || slug)
              .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
            let rawPoster =
              pr.text.match(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i)?.[1] ||
              pr.text.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["']/i)?.[1] ||
              "";
            if (!rawPoster || /^data:/i.test(rawPoster)) {
              for (const im of pr.text.matchAll(/\b(?:data-src|data-lazy-src|data-original|src)=(?:"([^"]+)"|'([^']+)'|([^\s"'<>]+))/gi)) {
                const cand = (im[1] || im[2] || im[3] || "").trim();
                if (cand && !/^data:/i.test(cand) && /\/wp-content\/uploads\//i.test(cand) && !/favicon|logo/i.test(cand)) {
                  rawPoster = cand;
                  break;
                }
              }
            }
            const poster = rawPoster ? absUrl(rawPoster, baseOrigin) : undefined;
            const posterShape = type === "series" ? "landscape" : "poster";
            let videos;
            if (type === "series") {
              const eps = await scrapeLiveEpisodes(pageUrl, title);
              videos = eps.map((e) => ({
                id: `${decodedId}:${e.season}:${e.episode}`,
                title: e.title,
                season: e.season,
                episode: e.episode,
                episodeUrl: e.url,
              }));
            }
            data = {
              meta: {
                id: decodedId,
                type,
                name: title,
                poster,
                background: poster,
                posterShape,
                website: pageUrl,
                ...(videos ? { videos } : {}),
              },
            };
          }
        }
        if (!data && /^bristege_/i.test(decodedId)) {
          const slug = decodeURIComponent(decodedId.slice(9).replace(/~([0-9a-fA-F]{2})/g, "%$1")).replace(/__/g, "/").replace(/^\/+/, "");
          const pageUrl = slug.startsWith("http") ? slug : `https://brsteej.space/${slug}`;
          const pr = await fetchTextSafe(pageUrl, "https://brsteej.space/", 5000);
          if (pr && pr.text) {
            const baseOrigin = new URL(pr.url || "https://brsteej.space").origin;
            const title = (pr.text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || pr.text.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || slug)
              .replace(/<[^>]+>/g, " ").replace(/\s*\|.*$/, "").replace(/\s+/g, " ").trim();
            const rawPoster =
              pr.text.match(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i)?.[1] ||
              pr.text.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["']/i)?.[1] ||
              pr.text.match(/class=["'][^"']*pds-art[^"']*["'][\s\S]*?<img[^>]*src=["']([^"']+)["']/i)?.[1] ||
              "";
            const poster = rawPoster && !/^data:/i.test(rawPoster) ? absUrl(rawPoster, baseOrigin) : undefined;
            const descM = pr.text.match(/class=["'][^"']*pds-description[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|p)>/i)
              || pr.text.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i);
            const description = descM ? descM[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : undefined;
            const eps = parseBristegeEpisodes(pr.text, baseOrigin);
            const videos = (eps.length > 0 ? eps : [{ season: 1, episode: 1, title, url: pageUrl }]).map((e) => ({
              id: `${decodedId}:${e.season}:${e.episode}`,
              title: e.title,
              season: e.season,
              episode: e.episode,
              episodeUrl: e.url,
              ...(e.thumbnail ? { thumbnail: e.thumbnail } : {}),
            }));
            data = {
              meta: {
                id: decodedId,
                type: "series",
                name: title,
                ...(description ? { description } : {}),
                poster,
                background: poster,
                posterShape: "landscape",
                tileShape: "LANDSCAPE",
                website: pageUrl,
                ...(videos.length > 0 ? { videos } : {}),
              },
            };
          }
        }
        if (!data && /^egyseed_/i.test(decodedId)) {
          const slug = decodeURIComponent(decodedId.slice(8).replace(/~([0-9a-fA-F]{2})/g, "%$1")).replace(/__/g, "/").replace(/^\/+/, "");
          const pageUrl = slug.startsWith("http") ? slug : `https://egyseed.org/${slug}`;
          const pr = await fetchTextSafe(pageUrl, "https://egyseed.org/", 4000);
          if (pr && pr.text) {
            const baseOrigin = new URL(pr.url || "https://egyseed.org").origin;
            const title = (pr.text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || pr.text.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || slug).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
            const rawPoster =
              pr.text.match(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i)?.[1] ||
              pr.text.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["']/i)?.[1];
            const poster = rawPoster ? absUrl(rawPoster, baseOrigin) : undefined;
            let videos;
            if (type === "series") {
              const eps = parseEgySeedEpisodes(pr.text);
              videos = eps.map((e) => ({
                id: `${decodedId}:${e.season}:${e.episode}`,
                title: e.title,
                season: e.season,
                episode: e.episode,
                episodeUrl: e.url,
              }));
            }
            data = { meta: { id: decodedId, type, name: title, poster, posterShape: "poster", website: pageUrl, ...(videos ? { videos } : {}) } };
          }
        }
        // Always build Cineby.mom metadata + ALL seasons/episodes live from TMDB (never use stale 1-episode static stubs).
        if (/^cinebymom_(\d+)$/i.test(decodedId)) {
          const tid = decodedId.match(/^cinebymom_(\d+)$/i)[1];
          const tmdbType = type === "movie" ? "movie" : "tv";
          const details = await fetchJsonCached(`https://api.themoviedb.org/3/${tmdbType}/${tid}?api_key=${TMDB_API_KEY}&append_to_response=external_ids`, 600000, 4500);
          if (details && details.id) {
            const poster = details.poster_path ? `https://image.tmdb.org/t/p/w500${details.poster_path}` : undefined;
            const bg = details.backdrop_path ? `https://image.tmdb.org/t/p/original${details.backdrop_path}` : poster;
            const year = (details.release_date || details.first_air_date || "").slice(0, 4);
            let videos;
            if (type === "series" && Array.isArray(details.seasons)) {
              const realSeasons = details.seasons
                .filter((s) => s && s.season_number > 0)
                .sort((a, b) => a.season_number - b.season_number);
              const fetchedSeasons = await Promise.all(
                realSeasons.slice(0, 25).map((s) =>
                  fetchJsonCached(`https://api.themoviedb.org/3/tv/${tid}/season/${s.season_number}?api_key=${TMDB_API_KEY}`, 600000, 4000)
                )
              );
              videos = [];
              for (let si = 0; si < realSeasons.length; si++) {
                const sInfo = realSeasons[si];
                const sl = si < fetchedSeasons.length ? fetchedSeasons[si] : null;
                const eps = (sl && Array.isArray(sl.episodes) && sl.episodes.length > 0) ? sl.episodes : null;
                if (eps) {
                  for (const ep of eps) {
                    videos.push({
                      id: `${decodedId}:${ep.season_number}:${ep.episode_number}`,
                      title: ep.name || `Episode ${ep.episode_number}`,
                      season: ep.season_number,
                      episode: ep.episode_number,
                      released: ep.air_date ? `${ep.air_date}T00:00:00.000Z` : undefined,
                      thumbnail: ep.still_path ? `https://image.tmdb.org/t/p/w500${ep.still_path}` : poster,
                    });
                  }
                } else if (sInfo.episode_count > 0) {
                  for (let en = 1; en <= sInfo.episode_count; en++) {
                    videos.push({
                      id: `${decodedId}:${sInfo.season_number}:${en}`,
                      title: `Episode ${en}`,
                      season: sInfo.season_number,
                      episode: en,
                      thumbnail: poster,
                    });
                  }
                }
              }
            }
            data = {
              meta: {
                id: decodedId,
                type,
                name: details.title || details.name,
                poster,
                posterShape: "poster",
                background: bg,
                description: details.overview || "",
                releaseInfo: year || undefined,
                imdbRating: details.vote_average ? Number(details.vote_average).toFixed(1) : undefined,
                imdb_id: details.external_ids && details.external_ids.imdb_id ? details.external_ids.imdb_id : undefined,
                website: `https://cineby.mom/${tmdbType}/${tid}`,
                ...(videos ? { videos } : {}),
              },
            };
          }
        }
        if (data && data.meta && type === "series" && !/^cinebymom_\d+$/i.test(decodedId)) {
          await enrichMetaEpisodes(data.meta, decodedId);
        }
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
        return jsonResponse(rewritePayloadPosters(data || { meta: null }, workerOrigin), data ? 200 : 404, 300);
      });
    }

    // /stream/:type/:id.json (or .sse / .ndjson for progressive streaming)
    const streamMatch = pathname.match(/^\/stream\/(movie|series)\/(.+)\.(json|sse|ndjson)$/);
    if (streamMatch) {
      const [, type, rawId] = streamMatch;
      return handleStream(type, rawId, dataBase, request, ctx);
    }

    return jsonResponse({ error: "Not Found", path: pathname }, 404, 0);
    } catch (err) {
      return jsonResponse({ error: String((err && err.message) || err), streams: [] }, 500, 0);
    } finally {
      ACTIVE_REQUESTS = Math.max(0, ACTIVE_REQUESTS - 1);
      if (ACTIVE_REQUESTS === 0) SUBREQ_USED = 0;
    }
  },
};
