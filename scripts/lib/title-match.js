/**
 * Shared metadata & title normalization and fuzzy matching layer for universal search.
 * Used by worker/index.js and offline tests; mirrored in QuickJS-compatible form in providers/arabic-nuvio.js.
 */

function normalizeArabicDigits(s) {
  return String(s || "")
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
}

function normalizeTitle(s) {
  return normalizeArabicDigits(s)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // strip tashkeel/diacritics & tatweel
    .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627") // أ إ آ ٱ -> ا
    .replace(/\u0649/g, "\u064A") // ى -> ي
    .replace(/\u0629/g, "\u0647") // ة -> ه
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, " ")
    .trim();
}

function cleanTitleVariant(raw) {
  return String(raw || "")
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, " ")
    .replace(/^(?:مشاهدة|مشاهده|تحميل|ومشاهدة|ومشاهده|وتحميل)\s+/i, "")
    .replace(/^(?:مسلسل|مسلسلات|فيلم|افلام|أفلام|انمي|أنمي|برنامج|كرتون|عرض)\s+/i, "")
    .replace(/(?<![a-z0-9\u0600-\u06FF])(?:مشاهدة|مشاهده|ومشاهدة|ومشاهده|تحميل|وتحميل|فيلم|افلام|أفلام|مسلسل|مسلسلات|انمي|أنمي|برنامج|مترجم|مترجمة|مترجمه|مدبلج|مدبلجة|مدبلجه|اون|أون|لاين|كامل|كاملة|كامله|جودة|جوده|بجودة|بجوده|عالية|عاليه|حصريا|حصرياً|مباشرة|مباشره|اجنبي|أجنبي|اجنبية|اجنبيه|الاجنبية|الأجنبية|عربي|عربية|عربيه|العربية|تركي|تركية|تركيه|التركية|هندي|هندية|هنديه|الهندية|كوري|كورية|كوريه|الكورية|اسيوي|آسيوي|اسيوية|اسيويه|الاسيوية|الآسيوية|hd|fhd|uhd|4k|1080p|720p|480p|360p|bluray|web-?dl|dvdrip|brrip|hdtv)(?![a-z0-9\u0600-\u06FF])/gi, " ")
    .replace(/\b(?:الموسم|موسم|الجزء|جزء|الحلقة|الحلقه|حلقة|حلقه)\s+\S+.*$/i, " ")
    .replace(/\b(?:s\d{1,2}[\s._-]*(?:eps?|e)\d{1,4}|eps?\s*\d{1,4}|season\s*\d{1,2}|episode\s*\d{1,4})\b.*$/i, " ")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractYear(text) {
  const m = String(text || "").match(/\b((?:19|20)\d{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

function levenshteinDistance(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function levenshteinSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  const minLen = Math.min(a.length, b.length);
  if (minLen / maxLen < 0.55) return 0;
  const dist = levenshteinDistance(a, b);
  return 1 - dist / maxLen;
}

function tokenSimilarity(a, b) {
  const aTokens = a.split(/\s+/).filter((w) => w.length >= 2);
  const bTokens = b.split(/\s+/).filter((w) => w.length >= 2);
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  const bSet = new Set(bTokens);
  let hits = 0;
  for (let i = 0; i < aTokens.length; i++) {
    if (bSet.has(aTokens[i])) hits++;
  }
  if (hits === 0) return 0;
  return (2 * hits) / (aTokens.length + bTokens.length);
}

function scoreTitleMatch(candidateTitle, queryTitle) {
  const tl = normalizeTitle(cleanTitleVariant(candidateTitle));
  const ql = normalizeTitle(cleanTitleVariant(queryTitle));
  if (!tl || !ql) return 0;
  if (tl === ql) return 100;

  const padT = ` ${tl} `;
  const padQ = ` ${ql} `;
  if (padT.includes(padQ) || padQ.includes(padT)) {
    const ratio = Math.min(tl.length, ql.length) / Math.max(tl.length, ql.length);
    if (ratio >= 0.72) return 80 + Math.round(ratio * 15);
  }

  const qTokens = ql.split(/\s+/).filter((w) => w.length >= 2);
  const tTokens = tl.split(/\s+/).filter((w) => w.length >= 2);
  if (qTokens.length >= 2 && tTokens.length >= 1) {
    const tSet = new Set(tTokens);
    const allHit = qTokens.every((t) => tSet.has(t));
    const coverage = qTokens.length / Math.max(qTokens.length, tTokens.length);
    if (allHit && coverage >= 0.65) {
      return 75 + Math.round(coverage * 13);
    }
  }

  const dice = tokenSimilarity(tl, ql);
  if (dice >= 0.72) {
    return 65 + Math.round(dice * 20);
  }

  const lev = levenshteinSimilarity(tl, ql);
  if (lev >= 0.78) {
    return 62 + Math.round(lev * 28);
  }

  return 0;
}

function scoreYearAdjustment(candidateYear, targetYear, opts = {}) {
  const cy = candidateYear != null ? parseInt(candidateYear, 10) : NaN;
  const ty = targetYear != null ? parseInt(targetYear, 10) : NaN;
  if (!Number.isFinite(cy) || !Number.isFinite(ty)) return { ok: true, bonus: 0, exact: false };
  const diff = Math.abs(cy - ty);
  if (diff === 0) return { ok: true, bonus: 20, exact: true };
  if (diff === 1) return { ok: true, bonus: 5, exact: false };
  if (opts.strict !== false) return { ok: false, bonus: -100, exact: false };
  return { ok: true, bonus: -20, exact: false };
}

function collectUniqueTitles(...groups) {
  const out = [];
  const seen = new Set();
  for (const g of groups) {
    if (!g) continue;
    const list = Array.isArray(g) ? g : [g];
    for (const raw of list) {
      const s = String(raw || "").trim();
      if (!s) continue;
      const norm = normalizeTitle(cleanTitleVariant(s)) || normalizeTitle(s);
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      out.push(s);
    }
  }
  return out;
}

/**
 * Matches a candidate item against resolved metadata (original English + localized Arabic titles + release year).
 */
function matchCandidateTitle(candidate, metaInfo, opts = {}) {
  const minScore = opts.minScore != null ? opts.minScore : 70;
  const queryTitles = collectUniqueTitles(
    metaInfo && metaInfo.titles,
    metaInfo && metaInfo.originalTitle,
    metaInfo && metaInfo.arabicTitle
  );
  if (queryTitles.length === 0) return null;

  const candTitles = collectUniqueTitles(
    candidate && candidate.titles,
    candidate && candidate.title,
    candidate && candidate.name
  );
  if (candTitles.length === 0) return null;

  const targetYear = metaInfo && metaInfo.year != null ? extractYear(metaInfo.year) : null;
  const candYear = candidate && candidate.year != null ? extractYear(candidate.year) : extractYear(candTitles.join(" "));
  const yearCheck = scoreYearAdjustment(candYear, targetYear, opts);
  if (!yearCheck.ok) return null;

  let bestScore = 0;
  let matchedTitle = null;
  let matchedQuery = null;
  for (const ct of candTitles) {
    for (const qt of queryTitles) {
      const sc = scoreTitleMatch(ct, qt);
      if (sc > bestScore) {
        bestScore = sc;
        matchedTitle = ct;
        matchedQuery = qt;
      }
    }
  }
  if (bestScore < minScore) return null;
  return {
    score: bestScore + yearCheck.bonus,
    rawScore: bestScore,
    matchedTitle,
    matchedQuery,
    yearMatched: yearCheck.exact,
  };
}

/**
 * Classifies an incoming external/internal ID so universal search resolves TMDB/IMDb IDs first.
 */
function parseExternalId(rawId) {
  const s = String(rawId || "").trim();
  const imdbM = s.match(/^(?:imdb:)?(tt\d+)$/i);
  if (imdbM) return { kind: "imdb", imdbId: imdbM[1].toLowerCase(), tmdbId: null };
  const tmdbM = s.match(/^(?:tmdb:|cinebymom_)(\d+)$/i);
  if (tmdbM) return { kind: "tmdb", imdbId: null, tmdbId: tmdbM[1] };
  if (/^\d+$/.test(s)) return { kind: "tmdb", imdbId: null, tmdbId: s };
  return { kind: "custom", imdbId: null, tmdbId: null };
}

module.exports = {
  normalizeArabicDigits,
  normalizeTitle,
  cleanTitleVariant,
  extractYear,
  levenshteinSimilarity,
  tokenSimilarity,
  scoreTitleMatch,
  scoreYearAdjustment,
  collectUniqueTitles,
  matchCandidateTitle,
  parseExternalId,
};
