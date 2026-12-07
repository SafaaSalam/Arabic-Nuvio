/**
 * Generic episode-list extraction for Arabic streaming sites (WordPress themes, Akwam, 3isk, QDrama, LodyNet, anime sites ...).
 * Works on raw HTML (no DOM) so it runs in Node, in CI and inside a browser console for live testing.
 *
 * Returns [{ season, episode, title, url }] sorted by season/episode, one entry per (season, episode).
 */
const EP_WORD = "(?:الحلقة|الحلقه|حلقة|حلقه|episodes?|eps|ep)";
const SEASON_WORD = "(?:الموسم|موسم|الجزء|جزء|season)";
const EP_RE = new RegExp(`${EP_WORD}[\\s\\-_.:/#]*0*(\\d{1,4})(?!\\d)`, "i");
const SEASON_RE = new RegExp(`${SEASON_WORD}[\\s\\-_.:/]*0*(\\d{1,2})(?!\\d)`, "i");
const SXXEXX_RE = /(?:^|[^a-z])s0*(\d{1,2})[\s._-]*(?:eps?|e)0*(\d{1,4})(?!\d)/i;

const AR_ORDINALS = [
  [/الأول|الاول|اول/, 1],
  [/الثاني|الثانى|ثاني|ثانى/, 2],
  [/الثالث|ثالث/, 3],
  [/الرابع|رابع/, 4],
  [/الخامس|خامس/, 5],
  [/السادس|سادس/, 6],
  [/السابع|سابع/, 7],
  [/الثامن|ثامن/, 8],
  [/التاسع|تاسع/, 9],
  [/العاشر|عاشر/, 10],
];
const SEASON_ORDINAL_RE = new RegExp(
  `${SEASON_WORD}[\\s\\-_.:/]+(الأول|الاول|اول|الثاني|الثانى|ثاني|ثانى|الثالث|ثالث|الرابع|رابع|الخامس|خامس|السادس|سادس|السابع|سابع|الثامن|ثامن|التاسع|تاسع|العاشر|عاشر)`,
  "i"
);

function parseSeasonNumber(str) {
  if (!str) return null;
  const s = String(str);
  const numM = s.match(SEASON_RE);
  if (numM) return parseInt(numM[1], 10);
  const ordM = s.match(SEASON_ORDINAL_RE);
  if (ordM) {
    for (const [re, val] of AR_ORDINALS) {
      if (re.test(ordM[1])) return val;
    }
  }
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
  let s = normalizeArabicText(title);
  // Strip episode / season / boilerplate suffixes so only the core series name remains
  s = s.replace(new RegExp(`${EP_WORD}[\\s\\-_.:/#]*\\d+.*$`, "gi"), " ");
  s = s.replace(new RegExp(`${SEASON_WORD}[\\s\\-_.:/]*(?:\\d+|الاول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر)`, "gi"), " ");
  s = s.replace(/\b(?:مسلسل|انمي|برنامج|حلقات|حلقه|الحلقه|مترجم|مترجمه|مدبلج|مدبلجه|كامله|كامل|الاخيره|اون|لاين|مشاهده|تحميل|تركي|عربي|كوري|اسيوي|صيني|ياباني|مدبلج|hd|fhd|4k|season|series|episode|ep|sub|dub|arabic)\b/gi, " ");
  s = s.replace(/[^a-z0-9\u0600-\u06ff]+/g, " ").trim();
  return [...new Set(s.split(/\s+/).filter((w) => w.length >= 2 && !/^\d+$/.test(w)))];
}

function isPureEpisodeLabel(text) {
  let s = normalizeArabicText(text);
  s = s.replace(SXXEXX_RE, " ");
  s = s.replace(new RegExp(`${EP_WORD}[\\s\\-_.:/#]*\\d*`, "gi"), " ");
  s = s.replace(new RegExp(`${SEASON_WORD}[\\s\\-_.:/]*(?:\\d+|الاول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر)`, "gi"), " ");
  s = s.replace(/\b(?:الاخيره|الاخير|كامله|كامل|مترجم|مترجمه|مدبلج|مدبلجه|جديده|جديد|جوده|عالية|عاليه|اون|لاين|مشاهده|تحميل|hd|fhd|sd|4k|new|final|end)\b/gi, " ");
  s = s.replace(/[\d\s\-_.:/|•·()[\]{}]+/g, "");
  return s.length <= 2;
}

function isPureEpisodePath(pathOnly) {
  // Query-based opaque watch paths like /watch.php?vid=123 or /ep/5 carry no series title in the URL
  const cleaned = normalizeArabicText(pathOnly)
    .replace(/\?.*$/, "")
    .replace(/\/(?:watch(?:\.php)?|video|videos|episode|episodes|ep|series|selary|show|view|play|embed)\b/gi, " ")
    .replace(SXXEXX_RE, " ")
    .replace(new RegExp(`${EP_WORD}[\\s\\-_.:/#]*\\d*`, "gi"), " ")
    .replace(new RegExp(`${SEASON_WORD}[\\s\\-_.:/]*(?:\\d+|الاول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر)`, "gi"), " ")
    .replace(/\b(?:html|php|htm|arabic|sub|dub|hd)\b/gi, " ")
    .replace(/[\d\s\-_.:/|•·()[\]{}]+/g, "");
  return cleaned.length <= 2;
}

function matchesSeriesTitle(text, pathOnly, titleTokens) {
  if (!titleTokens || titleTokens.length === 0) return true;
  if (isPureEpisodeLabel(text) && isPureEpisodePath(pathOnly)) return true;
  const hay = normalizeArabicText(text + " " + pathOnly);
  let hits = 0;
  for (const tok of titleTokens) {
    if (hay.includes(tok)) hits++;
  }
  const needed = titleTokens.length >= 3 ? 2 : 1;
  return hits >= needed;
}

function extractEpisodes(html, baseUrl, opts = {}) {
  if (!html) return [];
  const host = (() => { try { return new URL(baseUrl).hostname.replace(/^www\./, ""); } catch (_) { return ""; } })();
  const selfPath = opts.selfUrl ? safeDecode(String(opts.selfUrl)).replace(/\/+$/, "") : null;
  const titleTokens = extractTitleTokens(opts.seriesTitle || "");
  const defaultSeason = parseSeasonNumber(opts.seriesTitle) || parseSeasonNumber(selfPath) || 1;
  const found = new Map();
  const re = /<a\b[^>]*?href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const rawHref = m[1];
    if (/^(?:javascript|mailto|tel):/i.test(rawHref)) continue;
    const url = absUrl(rawHref, baseUrl);
    try { if (host && new URL(url).hostname.replace(/^www\./, "") !== host) continue; } catch (_) { continue; }
    const decodedUrl = safeDecode(url);
    const text = stripTags(m[2]);
    const pathOnly = decodedUrl.replace(/^https?:\/\/[^/]+/i, "");

    // Only skip selfUrl if the link text itself does not explicitly name an episode
    // (on watch pages like QDrama/AlooyTv, the current episode's button links to selfUrl).
    if (selfPath && decodedUrl.replace(/\/+$/, "") === selfPath && !EP_RE.test(text) && !SXXEXX_RE.test(text)) {
      continue;
    }

    let ep = null, season = null;
    const sx = pathOnly.match(SXXEXX_RE) || text.match(SXXEXX_RE);
    if (sx) { season = parseInt(sx[1], 10); ep = parseInt(sx[2], 10); }
    if (ep == null) {
      const em = text.match(EP_RE) || pathOnly.match(EP_RE);
      if (em) ep = parseInt(em[1], 10);
    }
    if (ep == null || ep < 0 || ep > 3000) continue;

    // Reject sidebar/related links that belong to a different series
    if (!matchesSeriesTitle(text, pathOnly, titleTokens)) continue;

    if (season == null) {
      season = parseSeasonNumber(pathOnly) || parseSeasonNumber(text) || defaultSeason;
    }
    const key = `${season}:${ep}`;
    if (found.has(key)) continue;
    found.set(key, { season, episode: ep, title: `الحلقة ${ep} | Episode ${ep}`, url });
  }
  return [...found.values()].sort((a, b) => a.season - b.season || a.episode - b.episode);
}

/** Next page of a paginated episode list (WordPress "next" link), or null. */
function nextEpisodesPage(html, baseUrl) {
  const m = String(html).match(/<a[^>]*class=["'][^"']*next[^"']*["'][^>]*href=["']([^"']+)["']/i) ||
            String(html).match(/<a[^>]*href=["']([^"']+)["'][^>]*rel=["']next["']/i);
  return m ? absUrl(m[1], baseUrl) : null;
}

module.exports = { extractEpisodes, nextEpisodesPage, parseSeasonNumber, safeDecode, absUrl };
