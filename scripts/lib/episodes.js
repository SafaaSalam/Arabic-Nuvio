/**
 * Generic episode-list extraction for Arabic streaming sites (WordPress themes, Akwam, 3isk, QDrama, LodyNet, anime sites ...).
 * Works on raw HTML (no DOM) so it runs in Node, in CI and inside a browser console for live testing.
 *
 * Returns [{ season, episode, title, url }] sorted by season/episode, one entry per (season, episode).
 */
const EP_WORD = "(?:الحلقة|الحلقه|حلقة|حلقه|episodes?|eps|ep)";
const SEASON_WORD = "(?:الموسم|موسم|الجزء|جزء|season)";
const EP_RE = new RegExp(`${EP_WORD}[\\s\\-_.:/#]*0*(\\d{1,4})(?!\\d|p(?![a-z]))`, "i");
const SEASON_RE = new RegExp(`${SEASON_WORD}[\\s\\-_.:/]*0*(\\d{1,2})(?!\\d|p(?![a-z]))`, "i");
const SXXEXX_RE = /(?:^|[^a-z])s0*(\d{1,2})[\s._-]*(?:eps?|e)0*(\d{1,4})(?!\d|p(?![a-z]))/i;

function normalizeDigits(s) {
  return String(s || "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

const AR_ORDINALS = [
  [/الحادي\s*عشر|حادي\s*عشر/, 11],
  [/الثاني\s*عشر|ثاني\s*عشر|الثانى\s*عشر/, 12],
  [/الثالث\s*عشر|ثالث\s*عشر/, 13],
  [/الرابع\s*عشر|رابع\s*عشر/, 14],
  [/الخامس\s*عشر|خامس\s*عشر/, 15],
  [/الأولى|الاولى|الاولي|الأول|الاول|اول/, 1],
  [/الثانية|الثانيه|الثاني|الثانى|ثاني|ثانى/, 2],
  [/الثالثة|الثالثه|الثالث|ثالث/, 3],
  [/الرابعة|الرابعه|الرابع|رابع/, 4],
  [/الخامسة|الخامسه|الخامس|خامس/, 5],
  [/السادسة|السادسه|السادس|سادس/, 6],
  [/السابعة|السابعه|السابع|سابع/, 7],
  [/الثامنة|الثامنه|الثامن|ثامن/, 8],
  [/التاسعة|التاسعه|التاسع|تاسع/, 9],
  [/العاشرة|العاشره|العاشر|عاشر/, 10],
];
const AR_ORDINAL_ALT = "الحادي\\s*عشر|حادي\\s*عشر|الثاني\\s*عشر|ثاني\\s*عشر|الثانى\\s*عشر|الثالث\\s*عشر|ثالث\\s*عشر|الرابع\\s*عشر|رابع\\s*عشر|الخامس\\s*عشر|خامس\\s*عشر|الأولى|الاولى|الاولي|الأول|الاول|اول|الثانية|الثانيه|الثاني|الثانى|ثاني|ثانى|الثالثة|الثالثه|الثالث|ثالث|الرابعة|الرابعه|الرابع|رابع|الخامسة|الخامسه|الخامس|خامس|السادسة|السادسه|السادس|سادس|السابعة|السابعه|السابع|سابع|الثامنة|الثامنه|الثامن|ثامن|التاسعة|التاسعه|التاسع|تاسع|العاشرة|العاشره|العاشر|عاشر";
const SEASON_ORDINAL_RE = new RegExp(`${SEASON_WORD}[\\s\\-_.:/]+(${AR_ORDINAL_ALT})`, "i");
const EP_ORDINAL_RE = new RegExp(`${EP_WORD}[\\s\\-_.:/]+(${AR_ORDINAL_ALT})`, "i");

function parseOrdinal(word) {
  for (const [re, val] of AR_ORDINALS) {
    if (re.test(word)) return val;
  }
  return null;
}

function parseSeasonNumber(str) {
  if (!str) return null;
  const s = normalizeDigits(str);
  const numM = s.match(SEASON_RE);
  if (numM) {
    const n = parseInt(numM[1], 10);
    if (n >= 1 && n <= 50) return n;
  }
  const ordM = s.match(SEASON_ORDINAL_RE);
  if (ordM) return parseOrdinal(ordM[1]);
  return null;
}

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch (_) { return s; }
}
function stripTags(s) {
  return String(s || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}
function absUrl(href, base) {
  const h = String(href).trim();
  if (/^https?:\/\//i.test(h)) return h;
  if (h.startsWith("//")) return "https:" + h;
  if (h.startsWith("/")) return base.replace(/\/+$/, "") + h;
  return base.replace(/\/+$/, "") + "/" + h;
}

function normalizeArabicText(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");
}

function extractTitleTokens(title) {
  if (!title) return [];
  let s = normalizeArabicText(normalizeDigits(title));
  // Strip episode / season / boilerplate suffixes so only the core series name remains
  s = s.replace(SXXEXX_RE, " ");
  s = s.replace(new RegExp(`${EP_WORD}[\\s\\-_.:/#]*(?:\\d+|${AR_ORDINAL_ALT}).*$`, "gi"), " ");
  s = s.replace(new RegExp(`${SEASON_WORD}[\\s\\-_.:/]*(?:\\d+|${AR_ORDINAL_ALT})`, "gi"), " ");
  s = s.replace(/(?<![a-z0-9\u0600-\u06ff])(?:مسلسل|انمي|برنامج|فيلم|حلقات|حلقه|الحلقه|مترجم|مترجمه|مدبلج|مدبلجه|كامله|كامل|الاخيره|الاخير|اون|لاين|مشاهده|تحميل|تركي|عربي|كوري|اسيوي|صيني|ياباني|هندي|اجنبي|hd|fhd|sd|4k|season|series|episode|ep|sub|dub|arabic)(?![a-z0-9\u0600-\u06ff])/gi, " ");
  s = s.replace(/[^a-z0-9\u0600-\u06ff]+/g, " ").trim();
  return [...new Set(s.split(/\s+/).filter((w) => w.length >= 2 && !/^\d+$/.test(w)))];
}

function isPureEpisodeLabel(text) {
  let s = normalizeArabicText(normalizeDigits(text));
  s = s.replace(SXXEXX_RE, " ");
  s = s.replace(new RegExp(`${EP_WORD}[\\s\\-_.:/#]*(?:\\d+|${AR_ORDINAL_ALT})?`, "gi"), " ");
  s = s.replace(new RegExp(`${SEASON_WORD}[\\s\\-_.:/]*(?:\\d+|${AR_ORDINAL_ALT})?`, "gi"), " ");
  s = s.replace(/(?<![a-z0-9\u0600-\u06ff])(?:الاخيره|الاخير|كامله|كامل|مترجم|مترجمه|مدبلج|مدبلجه|جديده|جديد|جوده|عاليه|اون|لاين|مشاهده|تحميل|hd|fhd|sd|4k|new|final|end)(?![a-z0-9\u0600-\u06ff])/gi, " ");
  s = s.replace(/[\d\s\-_.:/|•·()[\]{}]+/g, "");
  return s.length <= 2;
}

function isPureEpisodePath(pathOnly) {
  // Opaque watch paths like /watch/<id>.html?key=... or /watch.php?vid=123 carry no series title in the URL
  if (/^\/watch\/[a-z0-9]+\.html(?:\?key=[a-z0-9]+)?$/i.test(pathOnly)) return true;
  const cleaned = normalizeArabicText(normalizeDigits(pathOnly))
    .replace(/\?.*$/, "")
    .replace(/\/(?:watch(?:\.php)?|video|videos|episode|episodes|ep|series|selary|show|view|play|embed)\b/gi, " ")
    .replace(SXXEXX_RE, " ")
    .replace(new RegExp(`${EP_WORD}[\\s\\-_.:/#]*\\d*`, "gi"), " ")
    .replace(new RegExp(`${SEASON_WORD}[\\s\\-_.:/]*(?:\\d+|${AR_ORDINAL_ALT})`, "gi"), " ")
    .replace(/\b(?:html|php|htm|arabic|sub|dub|hd)\b/gi, " ")
    .replace(/[\d\s\-_.:/|•·()[\]{}]+/g, "");
  return cleaned.length <= 2;
}

function matchesSeriesTitle(text, pathOnly, titleTokens, selfSlugTokens) {
  if (!titleTokens || titleTokens.length === 0) return true;
  if (isPureEpisodeLabel(text) && isPureEpisodePath(pathOnly)) return true;
  const hay = normalizeArabicText(text + " " + pathOnly);
  const check = (tokens) => {
    if (!tokens || tokens.length === 0) return false;
    let hits = 0;
    for (const tok of tokens) {
      if (hay.includes(tok)) hits++;
    }
    const needed = tokens.length >= 2 ? 2 : 1;
    return hits >= needed;
  };
  return check(titleTokens) || check(selfSlugTokens);
}

function stripNonContentBlocks(html) {
  return String(html || "")
    .replace(/<(script|style|noscript|svg|aside|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, " ");
}

// Season containers such as <div class="tab-content" id="season_season_2"> or <div data-season="2">.
// Episode links inside them usually carry no season number ("الحلقة 1"), so the closest preceding
// container decides the season. Tab buttons (li/a/button) are ignored: they precede the content panes
// and would otherwise label every episode with the last tab.
const SEASON_MARKER_RE = /<([a-z][a-z0-9]*)\b[^>]*?\b(id|data-season|data-season-id|data-season-number)=["']([^"']{1,80})["'][^>]*>/gi;
const TAB_TAGS = new Set(["li", "a", "button", "option", "input", "label", "select"]);
function collectSeasonMarkers(html) {
  const markers = [];
  let m;
  SEASON_MARKER_RE.lastIndex = 0;
  while ((m = SEASON_MARKER_RE.exec(html)) !== null) {
    if (TAB_TAGS.has(m[1].toLowerCase())) continue;
    const attr = m[2].toLowerCase();
    const val = normalizeDigits(safeDecode(m[3]));
    let n = null;
    if (attr !== "id" && /^\s*0*\d{1,2}\s*$/.test(val)) n = parseInt(val, 10);
    if (n == null) {
      const sm = val.match(/(?:season|seasons|sezon|موسم|الموسم)[^0-9a-z]{0,12}0*(\d{1,2})(?!\d)/i);
      if (sm) n = parseInt(sm[1], 10);
    }
    if (n != null && n >= 1 && n <= 50) markers.push({ pos: m.index, season: n });
  }
  return new Set(markers.map((x) => x.season)).size >= 2 ? markers : [];
}

function scanEpisodeLinks(html, baseUrl, opts = {}) {
  const host = (() => { try { return new URL(baseUrl).hostname.replace(/^www\./, ""); } catch (_) { return ""; } })();
  const selfPath = opts.selfUrl ? safeDecode(String(opts.selfUrl)).replace(/\/+$/, "") : null;
  const selfPathOnly = selfPath ? selfPath.replace(/^https?:\/\/[^/]+/i, "") : "";
  const titleTokens = extractTitleTokens(opts.seriesTitle || "");
  const selfSlugTokens = (selfPathOnly && !isPureEpisodePath(selfPathOnly))
    ? extractTitleTokens(selfPathOnly.replace(/\?.*$/, "").replace(/\/(?:watch|video|videos|episode|episodes|ep|series|selary|show|tvshows|diziler|anime|view|play|embed|php|html|htm)\b/gi, " "))
    : [];
  const defaultSeason = opts.defaultSeason || parseSeasonNumber(opts.seriesTitle) || parseSeasonNumber(selfPath) || 1;
  const found = new Map();
  const markers = collectSeasonMarkers(html);
  let markerIdx = -1;
  const re = /<a\b[^>]*?href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    while (markerIdx + 1 < markers.length && markers[markerIdx + 1].pos < m.index) markerIdx++;
    const containerSeason = markerIdx >= 0 ? markers[markerIdx].season : null;
    const rawHref = m[1];
    if (/^(?:javascript|mailto|tel):/i.test(rawHref)) continue;
    const url = absUrl(rawHref, baseUrl);
    try { if (host && new URL(url).hostname.replace(/^www\./, "") !== host) continue; } catch (_) { continue; }
    const decodedUrl = safeDecode(url);
    const text = normalizeDigits(stripTags(m[2]));
    const pathOnly = normalizeDigits(decodedUrl.replace(/^https?:\/\/[^/]+/i, ""));
    if (/\/(?:category|tag|genre|actor|cast|director|year|country|quality|page|search|login|register|contact|wp-content|wp-admin|feed|author)\b/i.test(pathOnly)) continue;

    // Only skip selfUrl if the link text itself does not explicitly name an episode
    // (on watch pages like QDrama/AlooyTv, the current episode's button links to selfUrl).
    if (selfPath && decodedUrl.replace(/\/+$/, "") === selfPath && !EP_RE.test(text) && !SXXEXX_RE.test(text) && !EP_ORDINAL_RE.test(text)) {
      continue;
    }

    let ep = null, season = null;
    const sx = pathOnly.match(SXXEXX_RE) || text.match(SXXEXX_RE);
    if (sx) { season = parseInt(sx[1], 10); ep = parseInt(sx[2], 10); }
    if (ep == null) {
      const em = text.match(EP_RE) || pathOnly.match(EP_RE);
      if (em) ep = parseInt(em[1], 10);
    }
    if (ep == null) {
      const eom = text.match(EP_ORDINAL_RE) || pathOnly.match(EP_ORDINAL_RE);
      if (eom) ep = parseOrdinal(eom[1]);
    }
    if (ep == null || ep < 0 || ep > 3000) continue;

    // Reject sidebar/related links that belong to a different series
    if (!matchesSeriesTitle(text, pathOnly, titleTokens, selfSlugTokens)) continue;

    if (season == null) {
      season = parseSeasonNumber(pathOnly) || parseSeasonNumber(text) || containerSeason || defaultSeason;
    }
    if (season < 0 || season > 50) season = defaultSeason;
    const key = `${season}:${ep}`;
    if (found.has(key)) continue;
    found.set(key, { season, episode: ep, title: `الحلقة ${ep} | Episode ${ep}`, url });
  }
  return [...found.values()].sort((a, b) => (a.season - b.season) || (a.episode - b.episode));
}

function isHomepageUrl(u) {
  try {
    const p = new URL(String(u)).pathname;
    return /^\/(?:main|home|index\.(?:php|html?))?\/?$/i.test(p);
  } catch (_) {
    return false;
  }
}

function extractSeasonBlocks(html, baseUrl, opts) {
  const parts = String(html).split(/(?=<div\s+class=["']season["'])/i);
  if (parts.length <= 1) return [];
  const all = [];
  const seen = new Set();
  for (const part of parts) {
    if (!/^<div\s+class=["']season["']/i.test(part)) continue;
    const headMatch = part.match(/<div[^>]*class=["'][^"']*movie-heading[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    const headingText = headMatch ? headMatch[1].replace(/<[^>]+>/g, " ").trim() : "";
    const blockSeason = parseSeasonNumber(headingText) || opts.defaultSeason || 1;
    const items = scanEpisodeLinks(part, baseUrl, { ...opts, defaultSeason: blockSeason });
    for (const item of items) {
      const key = `${item.season}:${item.episode}`;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push(item);
    }
  }
  all.sort((a, b) => a.season - b.season || a.episode - b.episode);
  return all;
}

function extractEpisodes(html, baseUrl, opts = {}) {
  if (!html) return [];
  if (opts.selfUrl && isHomepageUrl(opts.selfUrl)) return [];
  const cleaned = stripNonContentBlocks(html);
  if (/<div\s+class=["']season["']/i.test(cleaned)) {
    const seasonal = extractSeasonBlocks(cleaned, baseUrl, opts);
    if (seasonal.length > 0) return seasonal;
  }
  const res = scanEpisodeLinks(cleaned, baseUrl, opts);
  if (res.length > 0) return res;
  // Fallback if the site placed episode links inside a <header> container
  const minimal = String(html).replace(/<(script|style|noscript|svg|aside|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  return scanEpisodeLinks(minimal, baseUrl, opts);
}

/**
 * Returns true when an episode list is obviously truncated or missing early episodes
 * (e.g. only [S1E11, S1E12] from a homepage "latest episodes" feed instead of E1..E12).
 */
function hasIncompleteEpisodes(videos) {
  if (!Array.isArray(videos) || videos.length <= 1) return true;
  const bySeason = new Map();
  for (const v of videos) {
    if (!v) continue;
    const s = Number.isFinite(Number(v.season)) ? Number(v.season) : 1;
    const e = Number(v.episode);
    if (!Number.isFinite(e) || e <= 0) continue;
    if (!bySeason.has(s)) bySeason.set(s, new Set());
    bySeason.get(s).add(e);
  }
  if (bySeason.size === 0) return true;
  for (const eps of bySeason.values()) {
    const nums = [...eps];
    const minEp = Math.min(...nums);
    const maxEp = Math.max(...nums);
    // Missing episode 1 when higher episodes exist (e.g. only E11 & E12)
    if (minEp > 1 && maxEp >= 2) return true;
    // Significant gaps inside a season (e.g. only 2 episodes out of 12)
    if (maxEp >= 4 && nums.length < Math.ceil(maxEp * 0.7)) return true;
  }
  return false;
}

/**
 * Finds the parent series page URL from an episode page (e.g. /series/..., /watch/tvshows/...,
 * /diziler/..., /selary/..., or "جميع الحلقات" link) on the same host.
 */
function findParentSeriesUrl(html, pageUrl, seriesTitle) {
  if (!html || !pageUrl) return null;
  let host = "", origin = "", selfClean = "";
  try {
    const u = new URL(pageUrl);
    host = u.hostname.replace(/^www\./, "");
    origin = u.origin;
    selfClean = safeDecode(u.href).replace(/\/+$/, "");
  } catch (_) {
    return null;
  }
  const titleTokens = extractTitleTokens(seriesTitle || "");
  const selfSlugTokens = extractTitleTokens(selfClean.replace(/^https?:\/\/[^/]+/i, "").replace(/\?.*$/, ""));
  const re = /<a\b[^>]*?href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let best = null;
  let bestScore = 0;
  let m;
  while ((m = re.exec(html)) !== null) {
    const rawHref = m[1];
    if (/^(?:javascript|mailto|tel):/i.test(rawHref)) continue;
    const url = absUrl(rawHref, origin);
    try { if (host && new URL(url).hostname.replace(/^www\./, "") !== host) continue; } catch (_) { continue; }
    if (isHomepageUrl(url)) continue;
    const decoded = safeDecode(url).replace(/\/+$/, "");
    if (decoded === selfClean) continue;
    const pathOnly = normalizeDigits(decoded.replace(/^https?:\/\/[^/]+/i, ""));
    if (/\/(?:tag|genre|actor|cast|director|year|country|quality|page|search|login|register|contact|wp-content|wp-admin|feed|author)\b/i.test(pathOnly)) continue;
    // Skip links that are themselves episode pages
    if (EP_RE.test(pathOnly) || SXXEXX_RE.test(pathOnly) || EP_ORDINAL_RE.test(pathOnly)) continue;
    const text = normalizeDigits(stripTags(m[2]));
    if (EP_RE.test(text) || SXXEXX_RE.test(text)) continue;

    let score = 0;
    const isSeriesPath = /\/(?:watch\/tvshows|tvshows|diziler|series|selary|seasons|show|anime)\/[^/]+/i.test(pathOnly);
    const isAllEpsText = /(?:جميع\s*الحلقات|كل\s*الحلقات|قائمة\s*الحلقات|حلقات\s*المسلسل|all\s*episodes|episodes\s*list)/i.test(text);
    if (isSeriesPath) score += 50;
    if (isAllEpsText) score += 60;

    const hay = normalizeArabicText(text + " " + pathOnly);
    const matchCount = (toks) => toks.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
    const tHits = matchCount(titleTokens);
    const sHits = matchCount(selfSlugTokens);
    const neededT = titleTokens.length >= 2 ? 2 : 1;
    const neededS = selfSlugTokens.length >= 2 ? 2 : 1;
    const titleMatched = (titleTokens.length > 0 && tHits >= neededT) || (selfSlugTokens.length > 0 && sHits >= neededS);

    if (!isAllEpsText && !titleMatched) continue;
    if (titleMatched) score += 40 + Math.max(tHits, sHits) * 10;
    if (/\/category\//i.test(pathOnly) && !titleMatched) continue;
    if (score > bestScore) {
      bestScore = score;
      best = url;
    }
  }
  return bestScore >= 50 ? best : null;
}

/** Next page of a paginated episode list (WordPress "next" link), or null. */
function nextEpisodesPage(html, baseUrl) {
  const m = String(html).match(/<a[^>]*class=["'][^"']*(?:\bnext\b|nextpostslink)[^"']*["'][^>]*href=["']([^"']+)["']/i) ||
            String(html).match(/<a[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*(?:\bnext\b|nextpostslink)[^"']*["']/i) ||
            String(html).match(/<a[^>]*href=["']([^"']+)["'][^>]*rel=["']next["']/i) ||
            String(html).match(/<a[^>]*rel=["']next["'][^>]*href=["']([^"']+)["']/i);
  return m ? absUrl(m[1], baseUrl) : null;
}

module.exports = { extractEpisodes, nextEpisodesPage, hasIncompleteEpisodes, findParentSeriesUrl, parseSeasonNumber, safeDecode, absUrl };
