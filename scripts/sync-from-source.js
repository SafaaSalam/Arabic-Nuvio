/**
 * Auto-Sync Script for Arabic Nuvio (Cinemana Edition)
 *
 * Fetches source metadata & logos from:
 *   - https://github.com/Abodabodd/re-3arabi (repo.json, builds/plugins.json, cinemana/build.gradle.kts)
 * And live catalogs, dynamic groups, posters & streams from:
 *   - https://cinemana.shabakaty.cc/api/android (with automatic fallback & cache persistence in data/cinemana-seed.json
 *     when running on GitHub Actions outside Iraq/Earthlink network)
 *
 * Generates:
 *   1. manifest.json (Nuvio JS Provider Manifest)
 *   2. addon/manifest.json + addon/catalog/{type}/{id}.json + addon/meta/... + addon/stream/...
 *   3. nuvio-collections.json (Nuvio Collections JSON - bilingual Arabic & English, using source images only)
 *   4. repo.json + plugins.json (CloudStream DEX bridge for NuvioTV)
 */

const fs = require("fs");
const path = require("path");
const store = require("./lib/store.js");
const imdb = require("./lib/imdb.js");
const { parseSeasonNumber } = require("./lib/episodes.js");

const ROOT_DIR = path.resolve(__dirname, "..");
const ADDON_DIR = path.join(ROOT_DIR, "addon");
const SEED_PATH = path.join(ROOT_DIR, "data", "cinemana-seed.json");

const RE3ARABI_RAW_MAIN = "https://raw.githubusercontent.com/Abodabodd/re-3arabi/refs/heads/main";
const RE3ARABI_RAW_BUILDS = "https://raw.githubusercontent.com/Abodabodd/re-3arabi/refs/heads/builds";
const CINEMANA_BASE_URL = "https://cinemana.shabakaty.cc";
const CINEMANA_API = `${CINEMANA_BASE_URL}/api/android`;
const ADDON_ID = "org.nuvio.arabic.cinemana";
const LOCAL_ONLY_SOURCES = new Set(["cinemana", "cee", "egydeadca"]);
// Cinemana and CEE stay playback-only: their rows exist for the collections but are hidden from the home screen.
const HIDDEN_HOME_PROVIDERS = new Set(["cinemana", "cee"]);

const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// Bilingual translations for known Cinemana Dynamic Group titles
const GROUP_TRANSLATIONS = {
  "يعرض حاليا تركي": "Currently Airing Turkish",
  "الأفلام المميزة": "Featured Movies",
  "المسلسلات المميزة": "Featured Series",
  "4K أفلام": "4K Movies",
  "سلسلة أفلام حديقة الآثمين": "Garden of Sinners Movies",
  "4K المسلسلات الاكثر شعبية": "4K Most Popular Series",
  "4K المهمة المستحيلة": "4K Mission: Impossible",
  "4K عالم مارفل": "4K Marvel Universe",
  "4K جيمس بوند": "4K James Bond",
  "أحدث المسلسلات الآسيوية": "Latest Asian Series",
  "احدث المسلسلات": "Latest Series",
  "أحدث المسلسلات": "Latest Series"
};

// Display names for the one-collection-per-source layout
const PROVIDER_NAMES = {
  cinemana: "Cinemana", cee: "CEE", "3isk": "3isk", alooytv: "AlooyTv", akwam: "Akwam", lodynet: "LodyNet",
  krmzy: "Krmzy", eseek: "Eseek", aia2tv: "Asia2TV", "5tv": "5TV", aflaam: "Aflaam", shahidwbas: "ShahidWBas",
  tuniflix: "TuniFlix", anim3rb: "Anime3rb", anime4up: "Anime4Up", animerco: "Animerco", witanime: "WitAnime",
  "anime-phoenix": "Anime Phoenix", replaymatch: "FullMatchShows",
  bollyflix: "Bollyflix", moviesdrive: "MoviesDrive",
  aflamstream: "AflamStream", egybet: "EGYBET",
  tukcima: "TukCima", faselhd2: "FaselHD2", egydeadca: "EgyDead CA",
  qdrama: "QDrama", myseed: "MySeed", flixmomo: "FlixMomo", ramoflix: "RamoFlix", cinebymom: "Cineby.mom", egybeest: "EgyBeest"
};
const PROVIDER_SUBTITLES = {
  cinemana: "Movies & Series (🇮🇶)", cee: "Movies & Series (🇮🇶)", "3isk": "Turkish Drama", alooytv: "Gulf, Arabic & Turkish Series", akwam: "Movies & Series",
  lodynet: "Turkish & Asian Series", krmzy: "Turkish Series", eseek: "Turkish Series", aia2tv: "Asian Drama",
  "5tv": "Movies & Series", aflaam: "Arabic Movies", shahidwbas: "Arabic Series", tuniflix: "Movies", anim3rb: "Anime",
  anime4up: "Anime", animerco: "Anime", witanime: "Anime", "anime-phoenix": "Anime", replaymatch: "Football Replays",
  bollyflix: "Hindi & English Movies", moviesdrive: "Hindi & English Movies",
  aflamstream: "Translated Movies", egybet: "Movies & Series",
  tukcima: "Movies & Series", faselhd2: "Movies & Series", egydeadca: "Movies & Series",
  qdrama: "Drama Series", myseed: "Movies & Series", flixmomo: "Movies & Series", ramoflix: "Movies & Series", cinebymom: "Movies & Series", egybeest: "Movies & Series"
};

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchJson(url, timeoutMs = 4000) {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": USER_AGENT,
        "Accept": "application/json, text/plain, */*"
      },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    return await res.json();
  } catch (err) {
    return null;
  }
}

async function fetchText(url, timeoutMs = 5000) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    return await res.text();
  } catch (err) {
    return null;
  }
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

// Only touches the file when content really changed -> no pointless commits every 15 minutes.
function writeJson(filePath, data, pretty = true) {
  const metaDir = path.join(ADDON_DIR, "meta");
  const relativePath = path.relative(metaDir, path.resolve(filePath));
  const isMetaFile = relativePath && relativePath !== ".." &&
    !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath);
  if (isMetaFile && data && data.meta && isEpisodeLevelMetaId(data.meta.id || path.basename(filePath, ".json"))) {
    throw new Error(`Refusing to write episode-level metadata: ${data.meta.id || filePath}`);
  }
  return store.writeJsonIfChanged(filePath, data, pretty);
}

function loadSeedData() {
  if (!fs.existsSync(SEED_PATH)) {
    return {
      banner: [],
      videoGroups: { groups: [] },
      newlyAdded: [],
      staticSections: {},
      itemsById: {},
      fixtures: { search: {}, videoSeason: {}, transcoddedFiles: {}, allVideoInfo: {} }
    };
  }
  return JSON.parse(fs.readFileSync(SEED_PATH, "utf8").replace(/^\uFEFF/, ""));
}

function extractImdbId(str) {
  if (!str) return null;
  const m = String(str).match(/(tt\d{5,12})/i);
  return m ? m[1].toLowerCase() : null;
}

function extractMalId(str) {
  if (!str) return null;
  const m = String(str).match(/myanimelist\.net\/anime\/(\d+)/i);
  return m ? m[1] : null;
}

function normalizeCanonicalSlug(rawSlug) {
  let slug = String(rawSlug || "")
    .toLowerCase()
    // Remove route prefixes before canonicalizing IDs, regardless of URL separator style.
    .replace(/^\/?watch(?:__|[-/]+)episodes(?:__|[-/]+)(?:serie|series|movie)(?:(?:__|[-/]+)\d+)?(?:__|[-/]+)?/i, "")
    .replace(/^(?:serie|series)__/i, "")
    .replace(/^movie__(?:\d+__)?/i, "")
    .replace(/^\/?movie\/\d+\//i, "");
  // 2. Strip season/episode tails so all episodes map to the parent show
  const beforeTail = slug;
  slug = slug
    .replace(/[-_][a-z](?=[-_](?:season|s)[-_]?\d+)/i, '')
    .replace(/[-_](season|s)[-_]?\d+([_-](episode|ep|e)[-_]?\d+.*)?$/i, '')
    .replace(/[-_](episode|ep|e)[-_]?\d+.*$/i, '')
    .replace(/[-_](?:الموسم|الجزء)[-_]?(?:\d+|الأول|الاول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر)(?:[-_](?:الحلقة|الحلقه|حلقة)[-_]?\d+.*)?$/i, '')
    .replace(/[-_](?:الحلقة|الحلقه|حلقة)[-_]?\d+.*$/i, '');
  const hadEpisodeTail = slug !== beforeTail;
  slug = slug
    // 3. Strip 3isk date tags (e.g., -10jul5, -22oct6, -18ja5)
    .replace(/[-_]\d{1,2}[a-z]{2,3}\d{1,2}(?=[-_]|$)/g, '')
    // 4. Strip random 5-char alphanumeric hash suffixes (e.g., -k997m, -a740i)
    .replace(/[-_][a-z]\d{3}[a-z](?=[-_]|$)/g, '')
    // 5. Strip dubbing/subbing/part variants & trailing copy numbers (-2, -3, -last)
    .replace(/[-_](mudblij|mudbalij|mudblj|mudbij|mtrjm|final|last)(?=[-_]|$)/g, '')
    .replace(/[-_][a-z](?=[-_]\d+$)/g, ''); // single-letter split slugs like -a-, -b-
  // A number right before a stripped episode tail belongs to the title ("series-12-12-12-s01-e04"),
  // otherwise it is a copy number ("show-mudblij-2").
  if (!hadEpisodeTail) slug = slug.replace(/[-_]\d+$/, '');
  // 6. Clean up repeated hyphens
  return slug.replace(/[-_]+/g, '-').replace(/^-|-$/g, '');
}

function canonicalSourceId(rawId) {
  return String(rawId || "").toLowerCase().trim();
}

function isEpisodeLevelMetaId(id) {
  return /(?:^|[-_/])(?:episode|ep)[-_]?\d+(?:[-_/]|$)|__episodes__|(?:^|[-_/])s\d+[-_]?e\d+(?:[-_/]|$)|(?:^|[-_/])watch[-_/]+episodes(?:[-_/]|$)/i.test(String(id || ""));
}

function isLocalOnlySourceId(id) {
  return /^(?:cine|cee|egydeadca)_/i.test(String(id || ""));
}

// Index of every custom id that has at least one playable (http) link in its stream file(s)
// OR was verified playable via the live Nuvio JS Plugin (for IP-bound / short-lived token hosts).
// Movies: "<id>"; series: "<id>" when any of its "<id>:S:E" episode files is playable.
function buildPlayableIndex() {
  const out = { movie: new Set(), series: new Set() };
  for (const type of ["movie", "series"]) {
    const dir = path.join(ADDON_DIR, "stream", type);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith(".json")) continue;
      let streams = [];
      try { streams = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).streams || []; } catch (_) { continue; }
      if (!streams.some(x => x && typeof x.url === "string" && /^https?:\/\//.test(x.url))) continue;
      const id = f.slice(0, -5);
      out[type].add(type === "series" ? id.replace(/(?::\d+:\d+|_s\d+e\d+)$/i, "") : id);
    }
  }
  try {
    const sState = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "data", "stream-state.json"), "utf8"));
    for (const [rel, st] of Object.entries(sState || {})) {
      if (!st || !st.ok) continue;
      const m = rel.match(/^stream[\\/](movie|series)[\\/](.+)\.json$/);
      if (!m) continue;
      const type = m[1], id = m[2];
      out[type].add(type === "series" ? id.replace(/(?::\d+:\d+|_s\d+e\d+)$/i, "") : id);
    }
  } catch (_) {}
  return out;
}

const HIDE_UNPLAYABLE = process.env.HIDE_UNPLAYABLE === "1"; // set HIDE_UNPLAYABLE=1 to hide items without static pre-resolved streams again

function isPlayableItem(m, playable) {
  if (!m || !m.id) return false;
  if (!HIDE_UNPLAYABLE) return true;
  if (/^tt\d+$/i.test(m.id)) return true; // every plugin / addon in Nuvio can answer for IMDb ids
  return (m.type === "series" ? playable.series : playable.movie).has(m.id);
}

function readPagedCatalog(type, id) {
  const metas = [];
  for (let skip = 0; ; skip += store.PAGE_SIZE) {
    const filePath = store.pageFileFor(type, id, skip);
    if (!fs.existsSync(filePath)) break;
    const page = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!page || !Array.isArray(page.metas)) {
      throw new Error(`Invalid catalog page: ${filePath}`);
    }
    metas.push(...page.metas);
    if (page.metas.length < store.PAGE_SIZE) break;
  }
  return metas;
}

function sortAndDedupeVideos(videos) {
  if (!Array.isArray(videos) || videos.length === 0) return [];
  const byKey = new Map();
  for (const v of videos) {
    if (!v) continue;
    const rawS = Number(v.season);
    const rawE = Number(v.episode);
    const season = Number.isFinite(rawS) && rawS >= 0 ? rawS : 1;
    const episode = Number.isFinite(rawE) && rawE >= 0 ? rawE : 1;
    const key = `${season}:${episode}`;
    const prev = byKey.get(key);
    const normalized = Object.assign({}, v, { season, episode });
    if (!prev || (!prev.episodeUrl && normalized.episodeUrl) || (!prev.streams && normalized.streams)) {
      byKey.set(key, normalized);
    }
  }
  return [...byKey.values()].sort((a, b) => (a.season - b.season) || (a.episode - b.episode));
}

function extractEpisodeMetadata(rawTitleOrSlug) {
  const value = String(rawTitleOrSlug || "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  const seMatch = value.match(/(?:season|s)[-_ ]?(\d+)[-_ ]?(?:episode|ep|e)[-_ ]?(\d+)/i);
  if (seMatch) {
    return { isEpisode: true, season: parseInt(seMatch[1], 10), episode: parseInt(seMatch[2], 10) };
  }
  const epOnlyMatch = value.match(/(?:^|[-_\s])(?:episode|ep|e)[-_ ]?(\d+)(?:[-_\s]|$)/i);
  if (epOnlyMatch) {
    const season = parseSeasonNumber(value) || 1;
    return { isEpisode: true, season, episode: parseInt(epOnlyMatch[1], 10) };
  }
  const arEpMatch = value.match(/(?:الحلقة|الحلقه|حلقة|حلقه)[\s\-_.:/]*0*(\d{1,4})(?!\d|p(?![a-z]))/i);
  if (arEpMatch) {
    const season = parseSeasonNumber(value) || 1;
    return { isEpisode: true, season, episode: parseInt(arEpMatch[1], 10) };
  }
  return { isEpisode: false, season: null, episode: null };
}

function cleanEpisodeTitle(title) {
  return String(title || "")
    .replace(/\s*[-–—:]?\s*(?:season|s)[-_ ]?\d+\s*[-_ ]*(?:episode|ep|e)[-_ ]?\d+.*$/i, '')
    .replace(/\s*[-–—:]?\s*(?:episode|ep|e)[-_ ]?\d+.*$/i, '')
    .replace(/\s*(?:الحلقة|الحلقه|حلقة|حلقه)\s*\d+.*$/i, '')
    .replace(/[\s\-–—_:]+$/, '')
    .trim();
}

const JUNK_CATALOG_NAME_RE = /^(?:moviesdrive|bollyflix|akwam|mycima|wecima|faselhd|topcinema|shahid4u|cimaclub|aflaam|alooytv|lodynet|krmzy|eseek|anime4up|animerco|witanime|qdrama|myseed|egybeest|egyseed|egybet|shooflive|home|movies|series|all|search|login|register|contact|dmca|privacy|terms|page\s*\d*)$/i;
const SPORTS_HIGHLIGHT_RE = /\b(?:highlights?|full\s*match|extended\s*highlights?|\bvs\.?\s+\w+.*\d{4}|premier\s*league|la\s*liga|serie\s*a|champions\s*league|europa\s*league|motd|match\s*of\s*the\s*day)\b/i;

function isJunkCatalogItem(item) {
  if (!item || !item.id || !item.name) return true;
  const name = String(item.name).trim();
  if (name.length < 2) return true;
  if (JUNK_CATALOG_NAME_RE.test(name)) return true;
  // Filter football/sports highlight clips out of Movies & Series discovery/hero rows
  if (!String(item.id).startsWith("replaymatch_") && SPORTS_HIGHLIGHT_RE.test(name) && /\b(?:20\d{2}|december|november|october|september|august|july|june|may|april|march|february|january)\b/i.test(name)) {
    return true;
  }
  return false;
}

function sanitizeDisplayTitle(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  // Drop bracketed language/quality junk e.g. [Hindi – English], (Dual Audio), [1080p]
  s = s.replace(/\s*[\[\(](?:[^\]\)]*(?:hindi|english|urdu|tamil|telugu|dual\s*audio|multi\s*audio|sub|dub|web-?dl|webrip|bluray|brrip|hdrip|hdtv|hevc|x264|x265|aac|1080p|720p|480p|2160p|4k|uhd)[^\]\)]*)[\]\)]/gi, " ");
  // Strip Arabic SEO wrappers
  s = s.replace(/(?:^|\s)(?:مشاهدة|مشاهده|ومشاهدة|ومشاهده|تحميل|وتحميل|فيلم|فلم|افلام|أفلام|مسلسل|انمي|أنمي|برنامج|مترجم|مترجمة|مترجمه|مدبلج|مدبلجة|مدبلجه|اون\s*لاين|أون\s*لاين|كامل|كاملة|كامله|بجودة|بجوده|جودة|جوده|عالية|عاليه|حصريا|حصرياً|نسخة|نسخه)(?=$|\s)/gi, " ");
  // Remove trailing dangling open brackets/parens and stray punctuation
  s = s.replace(/[\(\[\{]+\s*$/, "").replace(/\s*[-–—:|\/•]+\s*$/, "").replace(/\s+/g, " ").trim();
  return s || String(raw || "").trim();
}

function upsertSeriesEpisode(seriesStore, sourcePrefix, item, episodeUrl) {
  const epInfo = extractEpisodeMetadata(item.slug || item.name);
  const slug = item.slug || cleanEpisodeTitle(String(item.name)).replace(/\s+/g, "-");
  const canonicalSlug = normalizeCanonicalSlug(slug);
  if (!canonicalSlug) return null;
  const parentId = store.asciiId(`${sourcePrefix}_${canonicalSlug}`);

  if (!seriesStore[parentId]) {
    seriesStore[parentId] = {
      id: parentId,
      type: "series",
      name: item.cleanTitle || cleanEpisodeTitle(item.name) || item.name,
      poster: item.poster,
      background: item.background || item.poster,
      description: item.description || "",
      website: episodeUrl || item.website || null,
      videos: []
    };
  } else {
    if (!seriesStore[parentId].poster && item.poster) {
      seriesStore[parentId].poster = item.poster;
      seriesStore[parentId].background = item.background || item.poster;
    }
    if (!seriesStore[parentId].website && (episodeUrl || item.website)) {
      seriesStore[parentId].website = episodeUrl || item.website;
    }
  }

  const parent = seriesStore[parentId];
  if (epInfo.isEpisode) {
    const videoId = `${parentId}:${epInfo.season}:${epInfo.episode}`;
    if (!parent.videos.some(video => video.id === videoId)) {
      parent.videos.push({
        id: videoId,
        title: `Season ${epInfo.season} Episode ${epInfo.episode}`,
        season: epInfo.season,
        episode: epInfo.episode,
        thumbnail: item.poster,
        episodeUrl,
        released: item.released
      });
      parent.videos = sortAndDedupeVideos(parent.videos);
    }
  }
  return parentId;
}

function sourceEpisodeUrl(cat, slug, website) {
  if (website) return website;
  const base = (cat.bases || []).find(value => value && value !== "@alooy");
  if (!base) return null;
  const pathSlug = store.decodeIdSlug(slug).replace(/__/g, "/").replace(/^\/+|\/+$/g, "");
  if (!pathSlug) return null;
  if (cat.idPrefix === "alooy") {
    return `${base.replace(/\/+$/, "")}/watch/${pathSlug.replace(/\.html$/i, "")}.html`;
  }
  return `${base.replace(/\/+$/, "")}/${pathSlug}/`;
}

function groupEpisodeItems(cat) {
  const prefix = `${cat.idPrefix}_`;
  const itemsById = new Map();
  const seriesStore = Object.create(null);

  for (const original of cat.metas) {
    if (!original || typeof original.id !== "string" || !original.id.startsWith(prefix)) {
      if (original && original.id) itemsById.set(original.id, original);
      continue;
    }

    const rawSlug = original.id.slice(prefix.length);
    const slug = store.decodeIdSlug(rawSlug);
    const episodeInfo = extractEpisodeMetadata(slug);
    const titleEpisodeInfo = extractEpisodeMetadata(original.name);
    const isEpisode = episodeInfo.isEpisode || titleEpisodeInfo.isEpisode;
    const normalizedSlug = cat.providerKey === "3isk" ? normalizeCanonicalSlug(slug) : slug;
    if (!normalizedSlug) {
      itemsById.set(original.id, isEpisode ? Object.assign({}, original, { type: "series" }) : original);
      continue;
    }
    const id = store.asciiId(`${cat.idPrefix}_${normalizedSlug}`);
    const item = Object.assign({}, original, { id });

    if (!isEpisode) {
      const current = itemsById.get(id);
      itemsById.set(id, current && current.videos && current.videos.length
        ? Object.assign({}, item, { type: "series", videos: current.videos })
        : item);
      continue;
    }

    const episodeSlug = episodeInfo.isEpisode ? slug : cleanEpisodeTitle(String(original.name)).replace(/\s+/g, "-");
    const canonicalSlug = normalizeCanonicalSlug(episodeSlug);
    if (!canonicalSlug) {
      itemsById.set(original.id, Object.assign({}, original, { type: "series" }));
      continue;
    }
    const parentId = store.asciiId(`${cat.idPrefix}_${canonicalSlug}`);
    const existing = itemsById.get(parentId);
    seriesStore[parentId] = existing
      ? Object.assign({}, existing, { type: "series", videos: Array.isArray(existing.videos) ? existing.videos : [] })
      : undefined;
    if (!seriesStore[parentId]) delete seriesStore[parentId];

    const episodeItem = Object.assign({}, item, {
      type: "series",
      slug: episodeSlug,
      cleanTitle: cleanEpisodeTitle(original.name)
    });
    const groupedId = upsertSeriesEpisode(seriesStore, cat.idPrefix, episodeItem, sourceEpisodeUrl(cat, rawSlug, original.website));
    if (groupedId) itemsById.set(groupedId, seriesStore[groupedId]);
  }

  return [...itemsById.values()];
}

function formatItemTitle(item) {
  const ar = item.ar_title ? String(item.ar_title).trim() : "";
  const en = item.en_title ? String(item.en_title).trim() : "";
  if (ar && en && ar.toLowerCase() !== en.toLowerCase()) {
    return `${ar} | ${en}`;
  }
  return ar || en || "بدون عنوان | Untitled";
}

function formatItemDescription(item) {
  const ar = item.ar_content ? String(item.ar_content).trim() : "";
  const en = item.en_content ? String(item.en_content).trim() : "";
  if (ar && en && ar !== en) {
    return `${ar}\n\n${en}`;
  }
  if (ar || en) return ar || en;
  const genres = extractGenres(item);
  const yearStr = item.year ? ` (${item.year})` : "";
  return `${formatItemTitle(item)}${yearStr}${genres.length ? " • " + genres.join("، ") : ""}`;
}

function extractGenres(item) {
  if (!Array.isArray(item.categories)) return [];
  const genres = [];
  for (const cat of item.categories) {
    if (!cat) continue;
    const ar = cat.ar_title ? String(cat.ar_title).trim() : "";
    const en = cat.en_title ? String(cat.en_title).trim() : "";
    if (en.toLowerCase() === "uncategorized") continue;
    const label = (ar && en && ar !== en) ? `${ar} | ${en}` : (ar || en);
    if (label && !genres.includes(label)) {
      genres.push(label);
    }
  }
  return genres;
}

function toMetaPreview(item, fallbackType) {
  if (!item || !item.nb) return null;
  const nb = String(item.nb).trim();
  const kind = parseInt(item.kind, 10);
  const resolvedType = kind === 2 ? "series" : (kind === 1 ? "movie" : (fallbackType || "movie"));
  const imdbId = extractImdbId(item.imdbUrlRef);

  // Use standard IMDb ID when available so Nuvio's TMDB/Cinemeta & JS Provider work seamlessly,
  // or cine_{nb} for items without IMDb ID (handled by our static /meta and /stream endpoints + JS provider).
  const id = imdbId || `cine_${nb}`;
  const poster = item.imgObjUrl || item.imgThumbObjUrl || item.img || null;
  const rating = item.stars && !isNaN(parseFloat(item.stars)) ? String(parseFloat(item.stars).toFixed(1)) : undefined;

  return {
    id,
    imdb_id: imdbId || undefined,
    slug: `cinemana-${nb}`,
    type: resolvedType,
    name: formatItemTitle(item),
    poster: poster,
    posterShape: "poster",
    background: poster,
    landscapePoster: poster,
    description: formatItemDescription(item),
    releaseInfo: item.year ? String(item.year).trim() : undefined,
    imdbRating: rating,
    genres: extractGenres(item)
  };
}

/**
 * Build detailed Meta + Stream files for non-IMDb items (`cine_{nb}`)
 * so clicking them in Nuvio loads full details, cast, episodes, and playable streams.
 */
async function buildCustomItemMetaAndStreams(nb, defaultType, cinemanaLogo, isCinemanaOnline, seedData) {
  let details = null;
  if (isCinemanaOnline) {
    details = await fetchJson(`${CINEMANA_API}/allVideoInfo/id/${nb}`, 3000);
    await sleep(150);
  }
  if (!details || !details.nb) {
    details = (seedData.allVideoInfo && seedData.allVideoInfo[nb]) ||
              (seedData.fixtures && seedData.fixtures.allVideoInfo && seedData.fixtures.allVideoInfo[nb]) ||
              (seedData.itemsById && seedData.itemsById[nb]);
  }
  if (!details || !details.nb) return;

  const kind = parseInt(details.kind, 10);
  const type = kind === 2 ? "series" : (defaultType || "movie");
  const id = `cine_${nb}`;
  const imdbId = extractImdbId(details.imdbUrlRef);
  const malId = extractMalId(details.imdbUrlRef);
  const poster = details.imgObjUrl || details.img || cinemanaLogo;
  const name = formatItemTitle(details);
  const description = formatItemDescription(details);
  const genres = extractGenres(details);
  const rating = details.stars && !isNaN(parseFloat(details.stars)) ? String(parseFloat(details.stars).toFixed(1)) : undefined;

  const cast = Array.isArray(details.actorsInfo)
    ? details.actorsInfo.map(a => a && a.name ? String(a.name).trim() : null).filter(Boolean)
    : [];
  const director = Array.isArray(details.directorsInfo)
    ? details.directorsInfo.map(d => d && d.name ? String(d.name).trim() : null).filter(Boolean)
    : [];

  async function buildStreamsForVideoNb(videoNb, epLabel) {
    let trans = null;
    if (isCinemanaOnline) {
      trans = await fetchJson(`${CINEMANA_API}/transcoddedFiles/id/${videoNb}`, 3000);
      await sleep(100);
    }
    if (!Array.isArray(trans) || trans.length === 0) {
      trans = (seedData.fixtures && seedData.fixtures.transcoddedFiles && seedData.fixtures.transcoddedFiles[videoNb]) || [];
    }
    if (!Array.isArray(trans) || trans.length === 0) return [];

    let vInfo = (videoNb === nb) ? details : null;
    if (!vInfo && isCinemanaOnline) {
      vInfo = await fetchJson(`${CINEMANA_API}/allVideoInfo/id/${videoNb}`, 3000);
    }
    if (!vInfo) {
      vInfo = (seedData.fixtures && seedData.fixtures.allVideoInfo && seedData.fixtures.allVideoInfo[videoNb]) || details;
    }

    const subs = [];
    if (vInfo && Array.isArray(vInfo.translations)) {
      vInfo.translations.forEach((sub, idx) => {
        if (sub && sub.file) {
          subs.push({
            id: `cine-sub-${videoNb}-${idx}`,
            url: String(sub.file),
            lang: sub.type || "ar"
          });
        }
      });
    }
    return trans.slice().reverse().map(v => {
      if (!v || !v.videoUrl) return null;
      const res = v.resolution || "HD";
      return {
        name: `Shabakaty Cinemana (🇮🇶) - ${res}`,
        title: `${name}${epLabel ? " " + epLabel : ""} • ${res} (${String(v.container || "MP4").toUpperCase()})`,
        url: String(v.videoUrl),
        subtitles: subs,
        behaviorHints: {
          bingeGroup: `cinemana-${res}`
        }
      };
    }).filter(Boolean);
  }

  const metaObj = {
    id,
    type,
    name,
    imdb_id: imdbId || undefined,
    mal_id: malId || undefined,
    poster,
    posterShape: "poster",
    background: poster,
    landscapePoster: poster,
    logo: cinemanaLogo,
    description,
    releaseInfo: details.year ? String(details.year) : undefined,
    imdbRating: rating,
    genres,
    cast,
    director
  };

  if (type === "series") {
    let episodesRaw = null;
    if (isCinemanaOnline) {
      episodesRaw = await fetchJson(`${CINEMANA_API}/videoSeason/id/${nb}`, 3000);
    }
    if (!Array.isArray(episodesRaw)) {
      episodesRaw = (seedData.fixtures && seedData.fixtures.videoSeason && seedData.fixtures.videoSeason[nb]) || [
        {
          nb: nb,
          en_title: details.en_title,
          ar_title: details.ar_title,
          season: details.season || "1",
          episodeNummer: details.episodeNummer || "1",
          imgObjUrl: poster
        }
      ];
    }

    const videos = [];
    if (Array.isArray(episodesRaw)) {
      const sortedEps = episodesRaw.slice().sort((a, b) => {
        const sA = parseInt(a.season, 10) || 1;
        const sB = parseInt(b.season, 10) || 1;
        if (sA !== sB) return sA - sB;
        return (parseInt(a.episodeNummer, 10) || 1) - (parseInt(b.episodeNummer, 10) || 1);
      });

      for (const ep of sortedEps.slice(0, 20)) {
        if (!ep || !ep.nb) continue;
        const sNum = parseInt(ep.season, 10) || 1;
        const eNum = parseInt(ep.episodeNummer, 10) || 1;
        const videoId = `cine_${ep.nb}`;
        const epStreams = await buildStreamsForVideoNb(String(ep.nb), `S${String(sNum).padStart(2, "0")}E${String(eNum).padStart(2, "0")}`);
        videos.push({
          id: videoId,
          title: `الموسم ${sNum} - الحلقة ${eNum} | Season ${sNum} Episode ${eNum}`,
          season: sNum,
          episode: eNum,
          thumbnail: ep.imgObjUrl || poster,
          overview: formatItemDescription(ep) || description,
          streams: epStreams
        });
        writeJson(path.join(ADDON_DIR, "stream", "series", `${videoId}.json`), { streams: epStreams });
      }
    }
    metaObj.videos = sortAndDedupeVideos(videos);
  } else {
    const movieStreams = await buildStreamsForVideoNb(nb, "");
    writeJson(path.join(ADDON_DIR, "stream", "movie", `${id}.json`), { streams: movieStreams });
  }

  writeJson(path.join(ADDON_DIR, "meta", type, `${id}.json`), { meta: metaObj });
}

async function main() {
  const isLocalOnly = process.argv.includes("--local-only");
  const isSelfHosted = process.env.SYNC_RUNNER === "self-hosted";
  const isCiSync = (process.argv.includes("--ci") || (process.env.GITHUB_ACTIONS === "true" && !isSelfHosted)) && !isLocalOnly;
  const existingAddonManifest = fs.existsSync(path.join(ADDON_DIR, "manifest.json"))
    ? JSON.parse(fs.readFileSync(path.join(ADDON_DIR, "manifest.json"), "utf8"))
    : { catalogs: [] };
  const existingCollections = fs.existsSync(path.join(ROOT_DIR, "nuvio-collections.json"))
    ? JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "nuvio-collections.json"), "utf8"))
    : [];
  const existingHealth = isLocalOnly && fs.existsSync(path.join(ROOT_DIR, "data", "health.json"))
    ? JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "data", "health.json"), "utf8")).sources || {}
    : {};
  const REPO_SLUG = process.env.NUVIO_REPO_SLUG || process.env.GITHUB_REPOSITORY || "SafaaSalam/Arabic-Nuvio";
  const ADDON_LOGO_URL = `https://raw.githubusercontent.com/${REPO_SLUG}/main/assets/icons/Arabic-Nuvio.png`;
  console.log("🔄 Syncing from https://github.com/Abodabodd/re-3arabi (cinemana) and https://cinemana.shabakaty.cc ...");

  const seedData = loadSeedData();

  let cinemanaLogoUrl = "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTZlAGH56cEnNEL93W3QqZWpUe8XR8i90olTA&s";
  if (!isLocalOnly) {
    // Refresh provider metadata only during a full sync.
    const sourceRepoJson = await fetchJson(`${RE3ARABI_RAW_MAIN}/repo.json`, 6000);
    const sourcePluginsJson = await fetchJson(`${RE3ARABI_RAW_BUILDS}/plugins.json`, 6000);
    const sourceBuildGradle = await fetchText(`${RE3ARABI_RAW_MAIN}/cinemana/build.gradle.kts`, 6000);
    const cinemanaPluginEntry = Array.isArray(sourcePluginsJson)
      ? sourcePluginsJson.find(p => p && String(p.internalName).toLowerCase() === "cinemana")
      : null;
    if (cinemanaPluginEntry && cinemanaPluginEntry.iconUrl) cinemanaLogoUrl = cinemanaPluginEntry.iconUrl;
    if (sourceBuildGradle) {
      const iconMatch = sourceBuildGradle.match(/iconUrl\s*=\s*"([^"]+)"/);
      if (iconMatch) cinemanaLogoUrl = iconMatch[1];
    }

    // Generate all 42 sequenced Nuvio JS Providers, manifest.json, and plugins.json.
    require("./generate-all-providers.js");
    console.log("✅ Wrote root manifest.json and plugins.json (42 sequenced Nuvio JS Providers)");

    writeJson(path.join(ROOT_DIR, "repo.json"), {
      name: "Arabic Nuvio | الإضافات العربية الشاملة",
      description: "Comprehensive Arabic Nuvio Providers & Collections — Shabakaty Cinemana, CEE, 3isk, AlooyTv, Akwam, and 36+ Arabic Sources",
      iconUrl: ADDON_LOGO_URL,
      manifestVersion: 1,
      pluginLists: [
        `https://raw.githubusercontent.com/${REPO_SLUG}/main/plugins.json`
      ]
    });
    console.log("✅ Wrote repo.json");
  }

  // 4. Probe Cinemana API reachability (fast 3.5s check)
  const liveGroupsProbe = isCiSync
    ? null
    : await fetchJson(`${CINEMANA_API}/videoGroups/lang/ar/level/0`, 3500);
  const isCinemanaOnline = Boolean(liveGroupsProbe && Array.isArray(liveGroupsProbe.groups) && liveGroupsProbe.groups.length > 0);

  if (isCinemanaOnline) {
    console.log("🟢 Cinemana API is reachable! Fetching live catalogs and updating data/cinemana-seed.json...");
    seedData.videoGroups = liveGroupsProbe;
    seedData.updatedAt = new Date().toISOString().slice(0, 10);
  } else {
    console.log("🟡 Cinemana API unavailable or skipped; using captured data from data/cinemana-seed.json...");
  }

  const catalogDefinitions = [];
  const catalogDataMap = new Map();
  const customNbToBuild = new Map();

  const PAGE_SIZE = store.PAGE_SIZE;
  const healthReport = {};
  Object.assign(healthReport, existingHealth);
  const rowMeta = new Map(); // catalogId -> { provider, logo }
  const rowItems = new Map(); // catalogId -> { type, metas }  (used to build the cross-source 'Latest' rows)
  const preservedOnlyRows = new Set();
  const latestCineNbs = new Set(); // cine_ items on the first page of any row (their meta/streams get refreshed)

  /**
   * Builds one Cinemana-API catalog row.
   *   rawItems : items we already have for page 1 (live response or captured seed)
   *   pager(n) : optional async (n>=2) -> raw array | null  (null = network problem, [] = end)
   */
  async function processCatalog(id, type, arTitle, enTitle, emoji, rawItems, showInHome = true, pager = null) {
    const toPreviews = (arr) => {
      const out = [];
      for (const raw of (arr || [])) {
        if (raw && raw.nb) {
          seedData.itemsById = seedData.itemsById || {};
          if (!seedData.itemsById[String(raw.nb)]) seedData.itemsById[String(raw.nb)] = raw;
        }
        const preview = toMetaPreview(raw, type);
        if (!preview || preview.type !== type) continue;
        out.push(preview);
      }
      return out;
    };

    const st = store.loadStore(id, type);
    const fetchPage = async (n) => {
      if (n === 1) return { ok: true, items: toPreviews(rawItems), end: false };
      if (!pager || !isCinemanaOnline) return { ok: false };
      const arr = await pager(n);
      if (!Array.isArray(arr)) return { ok: false };
      await sleep(120);
      return { ok: true, items: toPreviews(arr), end: arr.length === 0 };
    };
    const res = await store.crawl(st, fetchPage, { forwardPages: 1, backfillPages: pager ? 8 : 0, paginated: Boolean(pager) });
    store.saveStore(st);
    const metas = st.items;
    if (metas.length === 0) return null;

    for (const m of metas.slice(0, PAGE_SIZE)) {
      if (m.id.startsWith("cine_") && m.slug) latestCineNbs.add(m.slug.replace("cinemana-", ""));
    }
    for (const m of metas) {
      if (m.id.startsWith("cine_") && m.slug) customNbToBuild.set(m.slug.replace("cinemana-", ""), m.type);
    }

    const coverImage = metas.find(m => m.poster) ? metas.find(m => m.poster).poster : null;
    const englishName = enTitle || arTitle;
    catalogDefinitions.push({
      type,
      id,
      name: englishName,
      pageSize: PAGE_SIZE,
      extra: [{ name: "skip", isRequired: false }],
      showInHome
    });
    store.writePagedCatalog(type, id, metas);
    rowItems.set(id, { type, metas });
    rowMeta.set(id, { provider: "cinemana", logo: cinemanaLogoUrl });
    healthReport[id] = { provider: "cinemana", items: metas.length, reachable: isCinemanaOnline, backfillDone: res.done, lastOk: isCinemanaOnline ? st.updatedAt : (seedData.updatedAt || null), ...(isCinemanaOnline ? {} : { error: "saved snapshot (Cinemana only answers from Iraq)" }) };

    const info = {
      id,
      type,
      name: englishName,
      arTitle,
      enTitle,
      emoji,
      coverImage: coverImage || cinemanaLogoUrl,
      heroBackdrop: (metas[0] && metas[0].background) || coverImage || cinemanaLogoUrl,
      count: metas.length
    };
    catalogDataMap.set(`${type}/${id}`, info);
    console.log(`   📦 Catalog [${type}] ${id} (${englishName}): ${metas.length} items`);
    return info;
  }

  // 4.1 Banner (المميز | Featured)
  let bannerRaw = isCinemanaOnline ? await fetchJson(`${CINEMANA_API}/banner/level/0`, 3500) : null;
  if (Array.isArray(bannerRaw) && bannerRaw.length > 0) {
    seedData.banner = bannerRaw;
  } else {
    bannerRaw = seedData.banner || [];
  }

  if (Array.isArray(bannerRaw) && bannerRaw.length > 0) {
    await processCatalog(
      "cinemana_banner_movies",
      "movie",
      "المميز - أفلام سينمانا",
      "Featured Movies (Cinemana)",
      "🌟",
      bannerRaw.filter(x => parseInt(x && x.kind, 10) === 1),
      true
    );
    await processCatalog(
      "cinemana_banner_series",
      "series",
      "المميز - مسلسلات سينمانا",
      "Featured Series (Cinemana)",
      "🌟",
      bannerRaw.filter(x => parseInt(x && x.kind, 10) === 2),
      true
    );
  }

  // 4.2 Dynamic Home Groups (/videoGroups/lang/ar/level/0)
  const groupsResp = seedData.videoGroups;
  const dynamicGroupInfos = [];
  if (groupsResp && Array.isArray(groupsResp.groups)) {
    for (const group of groupsResp.groups) {
      if (!group || !group.title || !Array.isArray(group.content) || group.content.length === 0) continue;
      const groupId = group.groupsID || group.list_id;
      if (!groupId) continue;

      const arTitle = String(group.title).trim();
      const firstCustomEn = group.content[0] && group.content[0].custom_en_title
        ? String(group.content[0].custom_en_title).trim()
        : null;
      const enTitle = GROUP_TRANSLATIONS[arTitle] || firstCustomEn || `Cinemana Group ${groupId}`;

      let combined = [...group.content];
      const groupPager = (n) => fetchJson(`${CINEMANA_API}/videoListPagination/groupID/${groupId}/level/0/itemsPerPage/30/page/${n - 1}/`, 5000);
      if (isCinemanaOnline) {
        await sleep(200);
        const page0 = await fetchJson(`${CINEMANA_API}/videoListPagination/groupID/${groupId}/level/0/itemsPerPage/30/page/0/`, 5000);
        if (Array.isArray(page0)) combined.push(...page0);
      }

      const movieCount = combined.filter(x => parseInt(x && x.kind, 10) === 1).length;
      const seriesCount = combined.filter(x => parseInt(x && x.kind, 10) === 2).length;
      const dominantType = seriesCount > movieCount ? "series" : "movie";
      const emoji = arTitle.includes("4K") ? "💎" : (dominantType === "series" ? "📺" : "🎬");

      const info = await processCatalog(
        `cinemana_group_${groupId}`,
        dominantType,
        arTitle,
        enTitle,
        emoji,
        combined,
        true,
        groupPager
      );
      if (info) dynamicGroupInfos.push(info);
    }
  }

  // 4.3 Newly Added (/newlyVideosItems/level/0/offset/30/page/N/)
  const newlyPager = (n) => fetchJson(`${CINEMANA_API}/newlyVideosItems/level/0/offset/30/page/${n - 1}/`, 5000);
  let newlyCombined = [];
  if (isCinemanaOnline) {
    const newlyPage0 = await fetchJson(`${CINEMANA_API}/newlyVideosItems/level/0/offset/30/page/0/`, 5000);
    if (Array.isArray(newlyPage0) && newlyPage0.length > 0) {
      newlyCombined = newlyPage0;
      seedData.newlyAdded = newlyCombined;
    }
  }
  if (newlyCombined.length === 0) {
    newlyCombined = seedData.newlyAdded || [];
  }

  if (newlyCombined.length > 0) {
    await processCatalog(
      "cinemana_newly_movies",
      "movie",
      "أحدث الإضافات - أفلام",
      "Newly Added Movies",
      "🆕",
      newlyCombined.filter(x => parseInt(x && x.kind, 10) === 1),
      true,
      newlyPager
    );
    await processCatalog(
      "cinemana_newly_series",
      "series",
      "أحدث الإضافات - مسلسلات",
      "Newly Added Series",
      "🆕",
      newlyCombined.filter(x => parseInt(x && x.kind, 10) === 2),
      true,
      newlyPager
    );
  }

  // 4.4 Static Movie & Series Categories from CinemanaProvider.kt
  const staticSections = [
    {
      id: "cinemana_mov_upload_desc",
      type: "movie",
      arTitle: "أفلام - تاريخ الرفع - الأحدث",
      enTitle: "Movies - Latest Uploaded",
      emoji: "🎬",
      url: `${CINEMANA_API}/video/V/2?videoKind=1&langNb=&itemsPerPage=30&pageNumber=@PAGE@&level=0&sortParam=desc`
    },
    {
      id: "cinemana_mov_release_desc",
      type: "movie",
      arTitle: "أفلام - تاريخ الإصدار - الأحدث",
      enTitle: "Movies - Newest Release",
      emoji: "🗓️",
      url: `${CINEMANA_API}/video/V/2?videoKind=1&langNb=&itemsPerPage=30&pageNumber=@PAGE@&level=0&sortParam=r_desc`
    },
    {
      id: "cinemana_mov_views_desc",
      type: "movie",
      arTitle: "أفلام - الأكثر مشاهدة",
      enTitle: "Movies - Most Viewed",
      emoji: "🔥",
      url: `${CINEMANA_API}/video/V/2?videoKind=1&langNb=&itemsPerPage=30&pageNumber=@PAGE@&level=0&sortParam=views_desc`
    },
    {
      id: "cinemana_mov_stars_desc",
      type: "movie",
      arTitle: "أفلام - أعلى تقييم IMDb",
      enTitle: "Movies - Top IMDb Rated",
      emoji: "⭐",
      url: `${CINEMANA_API}/video/V/2?videoKind=1&langNb=&itemsPerPage=30&pageNumber=@PAGE@&level=0&sortParam=stars_desc`
    },
    {
      id: "cinemana_ser_upload_desc",
      type: "series",
      arTitle: "مسلسلات - تاريخ الرفع - الأحدث",
      enTitle: "Series - Latest Uploaded",
      emoji: "📺",
      url: `${CINEMANA_API}/video/V/2?videoKind=2&langNb=&itemsPerPage=30&pageNumber=@PAGE@&level=0&sortParam=desc`
    },
    {
      id: "cinemana_ser_release_desc",
      type: "series",
      arTitle: "مسلسلات - تاريخ الإصدار - الأحدث",
      enTitle: "Series - Newest Release",
      emoji: "🗓️",
      url: `${CINEMANA_API}/video/V/2?videoKind=2&langNb=&itemsPerPage=30&pageNumber=@PAGE@&level=0&sortParam=r_desc`
    },
    {
      id: "cinemana_ser_views_desc",
      type: "series",
      arTitle: "مسلسلات - الأكثر مشاهدة",
      enTitle: "Series - Most Viewed",
      emoji: "🔥",
      url: `${CINEMANA_API}/video/V/2?videoKind=2&langNb=&itemsPerPage=30&pageNumber=@PAGE@&level=0&sortParam=views_desc`
    },
    {
      id: "cinemana_ser_stars_desc",
      type: "series",
      arTitle: "مسلسلات - أعلى تقييم IMDb",
      enTitle: "Series - Top IMDb Rated",
      emoji: "⭐",
      url: `${CINEMANA_API}/video/V/2?videoKind=2&langNb=&itemsPerPage=30&pageNumber=@PAGE@&level=0&sortParam=stars_desc`
    }
  ];

  seedData.staticSections = seedData.staticSections || {};
  for (const sec of staticSections) {
    let items = null;
    if (isCinemanaOnline) {
      await sleep(200);
      items = await fetchJson(sec.url.replace("@PAGE@", "0"), 5000);
      if (Array.isArray(items) && items.length > 0) {
        seedData.staticSections[sec.id] = items;
      }
    }
    if (!Array.isArray(items) || items.length === 0) {
      items = seedData.staticSections[sec.id] || [];
    }
    if (Array.isArray(items) && items.length > 0) {
      await processCatalog(sec.id, sec.type, sec.arTitle, sec.enTitle, sec.emoji, items, false,
        (n) => fetchJson(sec.url.replace("@PAGE@", String(n - 1)), 5000));
    }
  }

  // Always ensure our test direct item cine_3129755 has static meta/stream too
  customNbToBuild.set("3129755", "movie");

  // 4.5 Build static meta & stream files for non-IMDb items (`cine_{nb}`)
  // Incremental: items whose meta file already exists are skipped, except those on a first page
  // (new episodes appear there). At most MAX_BUILDS_PER_RUN items are built per run; the rest follow next run.
  const MAX_BUILDS_PER_RUN = parseInt(process.env.MAX_BUILDS_PER_RUN || "150", 10);
  const buildQueue = [];
  for (const [nb, type] of customNbToBuild.entries()) {
    const metaFile = path.join(ADDON_DIR, "meta", type, `cine_${nb}.json`);
    const missing = !fs.existsSync(metaFile);
    if (missing || (isCinemanaOnline && latestCineNbs.has(nb))) buildQueue.push({ nb, type, missing });
  }
  buildQueue.sort((a, b) => Number(b.missing) - Number(a.missing));
  console.log(`🔍 Building static meta & stream files for ${Math.min(buildQueue.length, MAX_BUILDS_PER_RUN)} of ${buildQueue.length} queued Cinemana items (${customNbToBuild.size} total)...`);
  for (const { nb, type } of buildQueue.slice(0, MAX_BUILDS_PER_RUN)) {
    await buildCustomItemMetaAndStreams(nb, type, cinemanaLogoUrl, isCinemanaOnline, seedData);
  }

  // Persist updated seed data if we fetched new data from Cinemana
  if (isCinemanaOnline) {
    writeJson(SEED_PATH, seedData, false);
    console.log("💾 Updated data/cinemana-seed.json with fresh Cinemana API snapshot");
  }

  // 4.6 Scrape Priority #2..#42 Providers (CEE, 3isk, AlooyTv, Akwam, and the rest)
  const { scrapeAllExtraCatalogs, LOGOS } = require("./scrape-extra-catalogs.js");
  const extraData = await scrapeAllExtraCatalogs(isLocalOnly
    ? { providerKeys: [...LOCAL_ONLY_SOURCES].filter((source) => source !== "cinemana"), includeCee: true, skipCsxRefresh: true }
    : isCiSync
      ? { excludedProviderKeys: ["cee"] }
      : {});
  Object.assign(healthReport, extraData.health);

  const allExtraCatalogs = [
    ...extraData.ceeCatalogs,
    ...extraData.eishkCatalogs,
    ...extraData.alooyCatalogs,
    ...extraData.akwamCatalogs,
    ...extraData.remainingCatalogs
  ];

  for (const cat of allExtraCatalogs) {
    if (cat.idPrefix) cat.metas = store.dedupe(groupEpisodeItems(cat));
    // Episode grouping turns episode-like titles into series; a movie row must only hold movies.
    if (cat.type === "movie" && Array.isArray(cat.metas)) cat.metas = cat.metas.filter((m) => !m || m.type !== "series");
  }

  const restoreProviders = isLocalOnly
    ? [...new Set(Object.keys(PROVIDER_NAMES).map(canonicalSourceId))]
    : isCiSync
      ? ["cee", "egydeadca"]
      : [];
  for (const provider of restoreProviders) {
    for (const type of ["movie", "series"]) {
      const hasFreshRows = [...rowMeta.entries()].some(([catalogId, meta]) => {
        const row = rowItems.get(catalogId);
        return canonicalSourceId(meta.provider) === provider && row && row.type === type && row.metas.length > 0;
      });
      if (hasFreshRows) continue;
      const isMovie = type === "movie";
      const id = `src_${provider.replace(/[^a-z0-9]/gi, "").toLowerCase()}_${isMovie ? "movies" : "series"}`;
      if (rowItems.has(id)) continue;
      const metas = readPagedCatalog(type, id);
      if (!metas.length) continue;
      rowItems.set(id, { type, metas });
      rowMeta.set(id, { provider, logo: LOGOS[provider] || cinemanaLogoUrl });
      preservedOnlyRows.add(id);
    }
  }

  const expectedMetaFiles = new Set();
  const homeProviders = new Set();
  const providerFolders = new Map(); // providerKey -> folders (one Nuvio collection per source)
  const epJobs = [];
  const customItems = [];
  let metaTotal = 0;
  const metaFileId = (id) => store.asciiId(id);

  for (const cat of allExtraCatalogs) {
    if (!cat || !Array.isArray(cat.metas) || cat.metas.length === 0) continue;
    const englishName = cat.enTitle || cat.arTitle;
    const firstRowOfProvider = !homeProviders.has(cat.providerKey);
    homeProviders.add(cat.providerKey);
    catalogDefinitions.push({
      type: cat.type,
      id: cat.id,
      name: englishName,
      pageSize: PAGE_SIZE,
      extra: [{ name: "skip", isRequired: false }],
      showInHome: firstRowOfProvider
    });

    store.writePagedCatalog(cat.type, cat.id, cat.metas);
    rowItems.set(cat.id, { type: cat.type, metas: cat.metas });
    rowMeta.set(cat.id, { provider: cat.providerKey, logo: cat.logo || cinemanaLogoUrl });

    // Static meta files so Nuvio can open the detail view. File name == the id Nuvio requests
    // (only characters that are illegal in file names are replaced; "%" is kept for percent-encoded slugs).
    metaTotal += cat.metas.length;
    cat.metas.forEach((m, idx) => {
      if (!m || !m.id || /^tt\d+/.test(m.id)) return;
      const safeId = metaFileId(m.id);
      const metaPath = path.join(ADDON_DIR, "meta", m.type, `${safeId}.json`);
      expectedMetaFiles.add(metaPath);
      if (cat.idPrefix) customItems.push({ m, cat, metaPath });
      let existing = null;
      try { existing = JSON.parse(fs.readFileSync(metaPath, "utf8")).meta; } catch (_) {}
      const metaObj = {
        id: m.id,
        type: m.type,
        name: m.name,
        poster: m.poster,
        posterShape: "poster",
        background: m.background || m.poster,
        landscapePoster: m.landscapePoster || m.poster,
        logo: cat.logo || cinemanaLogoUrl,
        description: m.description || m.name,
        releaseInfo: m.releaseInfo,
        imdbRating: m.imdbRating,
        ...(m.website ? { website: m.website } : {})
      };
      const scrapedWebsite = existing && existing.website;
      const scrapedFromHome = scrapedWebsite && (() => {
        try { return /^\/(?:main|home|index\.(?:php|html?))?\/?$/i.test(new URL(scrapedWebsite).pathname); } catch (_) { return false; }
      })();
      const { hasIncompleteEpisodes } = require("./lib/episodes.js");
      const scraped = !scrapedFromHome && existing && existing.episodesScraped && Array.isArray(existing.videos) && existing.videos.length > 0;
      const epParserCurrent = existing && existing.epParserV >= 6 && !hasIncompleteEpisodes(existing.videos);
      if (m.type === "series") {
        const hasListedEpisodes = Array.isArray(m.videos) && m.videos.length > 0;
        const combined = [
          ...(Array.isArray(m.videos) ? m.videos : []),
          ...(scraped ? existing.videos : []),
        ];
        const sortedVideos = sortAndDedupeVideos(combined);
        const videosIncomplete = hasIncompleteEpisodes(sortedVideos);
        metaObj.videos = sortedVideos.length
          ? sortedVideos
          : [{ id: `${m.id}_s1e1`, title: "Episode 1", season: 1, episode: 1, thumbnail: m.poster }];
        if (scraped) { metaObj.episodesScraped = true; metaObj.website = existing.website; if (existing.epParserV) metaObj.epParserV = existing.epParserV; }
        if (hasListedEpisodes && !videosIncomplete) { metaObj.episodesScraped = true; metaObj.epParserV = 6; }
        const epPriority = videosIncomplete ? 0 : ((scraped && !epParserCurrent) ? 0 : (!scraped ? 1 : 2));
        if (cat.idPrefix && !cat.noResolve && (videosIncomplete || (!hasListedEpisodes && (!scraped || !epParserCurrent || idx < PAGE_SIZE)))) {
          epJobs.push({ m, cat, metaPath, metaObj, scraped: scraped && epParserCurrent && !videosIncomplete, epPriority });
        }
      }
      writeJson(metaPath, { meta: metaObj }, false);
    });

    const info = {
      id: cat.id,
      type: cat.type,
      name: englishName,
      arTitle: cat.arTitle,
      enTitle: cat.enTitle,
      emoji: cat.emoji || "🎬",
      logo: cat.logo || cinemanaLogoUrl,
      coverImage: (cat.metas[0] && cat.metas[0].poster) || cat.logo || cinemanaLogoUrl,
      heroBackdrop: (cat.metas[0] && cat.metas[0].background) || (cat.metas[0] && cat.metas[0].poster) || cat.logo || cinemanaLogoUrl,
      count: cat.metas.length
    };
    catalogDataMap.set(`${cat.type}/${cat.id}`, info);
    console.log(`   📦 Extra Catalog [${cat.type}] ${cat.id} (${englishName}): ${cat.metas.length} items`);

    const pName = PROVIDER_NAMES[cat.providerKey] || "";
    const stripped = pName ? String(info.enTitle).replace(new RegExp("^" + pName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s+", "i"), "") : info.enTitle;
    const tabTitle = stripped && stripped.length > 2 ? stripped : info.enTitle;
    const folderObj = {
      id: `folder-${info.id}`,
      title: tabTitle,
      name: tabTitle,
      coverImageUrl: info.coverImage,
      focusGifEnabled: true,
      coverEmoji: info.emoji,
      tileShape: "POSTER",
      hideTitle: false,
      heroBackdropUrl: info.heroBackdrop,
      titleLogoUrl: info.logo,
      sources: [{ provider: "addon", addonId: ADDON_ID, type: info.type, catalogId: info.id }],
      catalogSources: [{ addonId: ADDON_ID, type: info.type, catalogId: info.id }]
    };

    if (!providerFolders.has(cat.providerKey)) providerFolders.set(cat.providerKey, { emoji: info.emoji, folders: [] });
    providerFolders.get(cat.providerKey).folders.push(folderObj);
  }

  // 4.6b Episode lists: scrape the series page of custom-id series so Nuvio shows every episode.
  //      New series first, then refresh the newest rows (new episodes). Bounded per run.
  {
    const { extractEpisodes, nextEpisodesPage, hasIncompleteEpisodes: hasIncompleteEps, findParentSeriesUrl } = require("./lib/episodes.js");
    const { alooyDomain } = require("./scrape-extra-catalogs.js");
    const MAX_EP_FETCH = parseInt(process.env.MAX_EPISODE_FETCHES || "120", 10);
    // state: remember failures so dead sources / items do not starve the queue
    const EP_STATE_FILE = path.join(ROOT_DIR, "data", "episode-state.json");
    let epState = {};
    try { epState = JSON.parse(fs.readFileSync(EP_STATE_FILE, "utf8")); } catch (_) {}
    const nowMs = Date.now(), RETRY_MS = 6 * 3600 * 1000;
    const seenJob = new Set();
    const eligible = epJobs
      .filter(j => !seenJob.has(j.m.id) && seenJob.add(j.m.id))
      .filter(j => j.epPriority === 0 || !(epState[j.m.id] && nowMs - epState[j.m.id] < RETRY_MS))
      .sort((x, y) => (x.epPriority - y.epPriority));
    // interleave providers (round-robin) so every source gets a share of the budget
    const byProv = new Map();
    for (const j of eligible) { const k = j.cat.idPrefix; if (!byProv.has(k)) byProv.set(k, []); byProv.get(k).push(j); }
    const jobs = [];
    for (let i = 0; jobs.length < MAX_EP_FETCH; i++) {
      let any = false;
      for (const list of byProv.values()) if (list[i]) { any = true; jobs.push(list[i]); if (jobs.length >= MAX_EP_FETCH) break; }
      if (!any) break;
    }
    let scrapedNow = 0, noEpisodes = 0, unreachable = 0;
    let cursor = 0;
    async function fetchHtml(url) {
      try {
        const res = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*" }, redirect: "follow", signal: AbortSignal.timeout(9000) });
        if (!res.ok) return null;
        const finalUrl = res.url || url;
        try {
          if (/^\/(?:main|home|index\.(?:php|html?))?\/?$/i.test(new URL(finalUrl).pathname)) return null;
        } catch (_) {}
        return { text: await res.text(), url: finalUrl };
      } catch (_) { return null; }
    }
    async function worker() {
      while (cursor < jobs.length) {
        const job = jobs[cursor++];
        const { m, cat } = job;
        let slug = m.id.slice(cat.idPrefix.length + 1).split(":")[0].replace(/__/g, "/");
        slug = store.decodeIdSlug(slug);
        const candidates = [];
        if (m.website && /^https?:\/\//i.test(m.website)) candidates.push(m.website);
        if (Array.isArray(m.videos)) {
          for (let vi = m.videos.length - 1; vi >= 0; vi--) {
            const eu = m.videos[vi] && m.videos[vi].episodeUrl;
            if (eu && /^https?:\/\//i.test(eu) && !candidates.includes(eu)) candidates.push(eu);
          }
        }
        for (const b of (cat.bases || [])) {
          const root = (b === "@alooy" ? await alooyDomain() : b).replace(/\/+$/, "");
          const target = cat.idPrefix === "alooy" ? `${root}/watch/${slug.replace(/\.html$/, "")}.html` : `${root}/${slug}`;
          if (!candidates.includes(target)) candidates.push(target);
          if (cat.idPrefix === "3isk") {
            const cleanSlug = slug.replace(/^\/+|\/+$/g, "");
            if (!cleanSlug.includes("/")) {
              const showTargets = [
                `${root}/watch/tvshows/serie-${cleanSlug}/`,
                `${root}/diziler/${cleanSlug}/`
              ];
              for (const st of showTargets) if (!candidates.includes(st)) candidates.push(st);
            }
          }
        }
        let page = null;
        for (const target of candidates) {
          page = await fetchHtml(target); if (page) break;
        }
        if (!page) { unreachable++; epState[m.id] = Date.now(); continue; }
        // For 3isk episode pages, follow the parent show link (/watch/tvshows/ or /diziler/) to get all seasons & episodes
        if (cat.idPrefix === "3isk" && !/\/(?:watch\/tvshows|diziler|series)\//i.test(page.url)) {
          const parentM = page.text.match(/<a[^>]*href=["'](https?:\/\/[^"']*\/(?:watch\/tvshows|diziler)\/[^"']+)["']/i);
          if (parentM && parentM[1]) {
            const parentPage = await fetchHtml(parentM[1]);
            if (parentPage) page = parentPage;
          }
        }
        const origin = new URL(page.url).origin;
        const epOpts = { selfUrl: page.url, seriesTitle: m.name };
        let episodes = extractEpisodes(page.text, origin, epOpts);
        // If we landed on an episode page with only 1-2 episodes, follow the parent series page to get all episodes
        if (hasIncompleteEps(episodes)) {
          const parentUrl = findParentSeriesUrl(page.text, page.url, m.name);
          if (parentUrl && parentUrl !== page.url) {
            const parentPage = await fetchHtml(parentUrl);
            if (parentPage) {
              const pOrigin = new URL(parentPage.url).origin;
              const pEps = extractEpisodes(parentPage.text, pOrigin, { selfUrl: parentPage.url, seriesTitle: m.name });
              if (pEps.length > 0) {
                const byKey = new Map();
                for (const e of [...episodes, ...pEps]) byKey.set(`${e.season}:${e.episode}`, e);
                episodes = [...byKey.values()].sort((a, b) => (a.season - b.season) || (a.episode - b.episode));
                page = parentPage;
              }
            }
          }
        }
        // For MySeed (/selary/<series>/), episodes live on season sub-pages (/selary/<series>-الموسم-.../)
        if (cat.idPrefix === "myseed" && episodes.length === 0) {
          const cleanSelf = page.url.split("#")[0].replace(/\/+$/, "");
          const seasonLinks = [...new Set(
            [...page.text.matchAll(/href=["']([^"'#]+)["']/gi)]
              .map(mm => { try { return new URL(mm[1], origin).href.split("#")[0]; } catch (_) { return ""; } })
              .filter(u => u && u.startsWith(cleanSelf + "-") && /\/selary\//i.test(u))
          )];
          if (seasonLinks.length > 0) {
            const combinedEps = [];
            for (const sl of seasonLinks.slice(0, 12)) {
              const sPage = await fetchHtml(sl);
              if (!sPage) continue;
              const sEps = extractEpisodes(sPage.text, origin, { selfUrl: sPage.url, seriesTitle: `${m.name} ${decodeURIComponent(sl)}` });
              for (const se of sEps) combinedEps.push(se);
            }
            if (combinedEps.length > 0) episodes = sortAndDedupeVideos(combinedEps);
          }
        }
        // For RamoFlix TV pages, episodes are loaded from TMDB
        if (cat.idPrefix === "ramoflix" && episodes.length === 0) {
          const tmdbM = page.text.match(/data-load-embed=["'](\d+)["']/i) || page.text.match(/"tm"\s*:\s*"(\d+)"/i);
          if (tmdbM && tmdbM[1]) {
            const tmdbKey = process.env.TMDB_API_KEY || "8265bd1679663a7ea12ac168da84d2e8";
            const tvDetails = await fetchJson(`https://api.themoviedb.org/3/tv/${tmdbM[1]}?api_key=${tmdbKey}`, 6000);
            if (tvDetails && Array.isArray(tvDetails.seasons)) {
              const tmdbEps = [];
              for (const sn of tvDetails.seasons) {
                if (!sn || sn.season_number <= 0) continue;
                const sData = await fetchJson(`https://api.themoviedb.org/3/tv/${tmdbM[1]}/season/${sn.season_number}?api_key=${tmdbKey}`, 6000);
                if (!sData || !Array.isArray(sData.episodes)) continue;
                for (const ep of sData.episodes) {
                  tmdbEps.push({
                    season: sn.season_number,
                    episode: ep.episode_number,
                    title: ep.name || `الحلقة ${ep.episode_number} | Episode ${ep.episode_number}`,
                    url: `${page.url}#s${sn.season_number}e${ep.episode_number}`
                  });
                }
              }
              if (tmdbEps.length > 0) episodes = tmdbEps;
            }
          }
        }
        let next = nextEpisodesPage(page.text, origin), guard = 0, allHtml = page.text;
        while (next && guard++ < 10) {
          const more = await fetchHtml(next);
          if (!more) break;
          allHtml += "\n" + more.text;
          next = nextEpisodesPage(more.text, origin);
        }
        if (guard > 0) episodes = extractEpisodes(allHtml, origin, epOpts);
        if (episodes.length === 0) { noEpisodes++; epState[m.id] = Date.now(); continue; }
        delete epState[m.id];
        const existingValid = Array.isArray(job.metaObj.videos) ? job.metaObj.videos.filter(v => v && v.episodeUrl) : [];
        const mergedVideos = sortAndDedupeVideos([
          ...episodes.map(e => ({ id: `${m.id}:${e.season}:${e.episode}`, title: e.title, season: e.season, episode: e.episode, thumbnail: m.poster, episodeUrl: e.url })),
          ...existingValid
        ]);
        const metaObj = Object.assign({}, job.metaObj, {
          website: page.url,
          episodesScraped: true,
          epParserV: 6,
          videos: mergedVideos
        });
        if (writeJson(job.metaPath, { meta: metaObj }, false)) scrapedNow++;
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker));
    // 4.6c Stream files for custom-id items: Nuvio only lists an addon for streams if it answers /stream/<type>/<id>.json.
    //      We return the exact episode/movie page (externalUrl) so the item is playable/openable from the source site.
    {
      const streamExpected = new Set();
      const baseCache = new Map();
      async function firstBase(cat) {
        const b = (cat.bases || [])[0];
        if (!b) return null;
        if (b === "@alooy") { if (!baseCache.has(b)) baseCache.set(b, await alooyDomain()); return baseCache.get(b); }
        return b;
      }
      // keep valid, non-expired, non-IP-bound direct streams resolved earlier (expired / IP-locked links
      // are dropped so Nuvio's live JS Plugin fetches a fresh link on the user's own device/IP instead of mpv error -13).
      const embedsFilter = require("./lib/embeds.js");
      const keepStatic = (x) => x && embedsFilter.isValidStreamUrl(x.url) && !embedsFilter.isExpired(x.url) && !embedsFilter.isIpBound(x.url);
      const mk = (name, url, label, file) => {
        let direct = [];
        try { direct = (JSON.parse(fs.readFileSync(file, "utf8")).streams || []).filter(keepStatic); } catch (_) {}
        if (!direct.length) { // migrate links resolved under the legacy "<id>_sNeM" file name
          try { direct = (JSON.parse(fs.readFileSync(file.replace(/:(\d+):(\d+)\.json$/, "_s$1e$2.json"), "utf8")).streams || []).filter(keepStatic); } catch (_) {}
        }
        return { streams: direct }; // in-app playable links only (no external browser)
      };
      const resolveJobs = [];
      let streamFiles = 0;
      for (const { m, cat, metaPath } of customItems) {
        if (cat.noResolve) continue; // browse-only sources (no direct in-app links)
        let meta; try { meta = JSON.parse(fs.readFileSync(metaPath, "utf8")).meta; } catch (_) { continue; }
        const slug = store.decodeIdSlug(m.id.slice(cat.idPrefix.length + 1).split(":")[0].replace(/__/g, "/"));
        const base = await firstBase(cat);
        let pageUrl = meta.website || (base ? (cat.idPrefix === "alooy" ? `${base.replace(/\/+$/, "")}/watch/${slug.replace(/\.html$/, "")}.html` : `${base.replace(/\/+$/, "")}/${slug}`) : null);
        const provName = PROVIDER_NAMES[cat.providerKey] || cat.providerKey || cat.idPrefix;
        if (!pageUrl) continue;
        if (m.type === "movie") {
          const f = path.join(ADDON_DIR, "stream", "movie", `${m.id}.json`);
          streamExpected.add(f);
          if (writeJson(f, mk(`${provName} (open source page)`, pageUrl, `${m.name} • ${provName}`, f), false)) streamFiles++;
          resolveJobs.push({ file: f, prefix: cat.idPrefix, id: m.id, type: "movie", season: null, episode: null, label: m.name, provName, pageUrl });
        } else if (Array.isArray(meta.videos)) {
          let changed = false;
          for (const v of meta.videos) {
            const nid = `${m.id}:${v.season}:${v.episode}`;
            if (v.id !== nid) { v.id = nid; changed = true; }
            const f = path.join(ADDON_DIR, "stream", "series", `${nid}.json`);
            streamExpected.add(f);
            if (writeJson(f, mk(`${provName} (open episode page)`, v.episodeUrl || pageUrl, `${m.name} S${v.season}E${v.episode} • ${provName}`, f), false)) streamFiles++;
            if (meta.episodesScraped) resolveJobs.push({ file: f, prefix: cat.idPrefix, id: m.id, type: "tv", season: v.season, episode: v.episode, label: `${m.name} S${v.season}E${v.episode}`, provName, pageUrl: v.episodeUrl || null });
          }
          if (changed) writeJson(metaPath, { meta }, false);
        }
      }
      if (!isLocalOnly) {
        for (const type of ["movie", "series"]) {
          const dir = path.join(ADDON_DIR, "stream", type);
          if (!fs.existsSync(dir)) continue;
          for (const f of fs.readdirSync(dir)) {
            if (isLocalOnlySourceId(f) && isCiSync) continue;
            if (/^tt\d+/.test(f)) continue; // IMDb stream files are managed after IMDb enrichment (4.6e)
            const full = path.join(dir, f);
            if (!streamExpected.has(full)) { try { fs.unlinkSync(full); } catch (_) {} }
          }
        }
      }
      console.log(`▶️  Stream files for custom sources: ${streamExpected.size} (${streamFiles} written)`);

      // 4.6d Resolve direct, in-app playable video links with the source's own provider plugin
      //      (same code Nuvio runs). Bounded per run; new items first, then refresh links older than 2 days.
      const STREAM_STATE_FILE = path.join(ROOT_DIR, "data", "stream-state.json");
      let sState = {};
      try { sState = JSON.parse(fs.readFileSync(STREAM_STATE_FILE, "utf8")); } catch (_) {}
      for (const k of Object.keys(sState)) {
        if (isLocalOnly && !isLocalOnlySourceId(path.basename(k))) continue;
        const nk = k.replace(/_s(\d+)e(\d+)\.json$/, ":$1:$2.json");
        if (nk !== k) { sState[nk] = sState[k]; delete sState[k]; }
      }
      const MAX_RES = parseInt(process.env.MAX_STREAM_RESOLVES || "700", 10);
      const DEADLINE = Date.now() + parseInt(process.env.STREAM_RESOLVE_MS || "480000", 10);
      const PROVIDER_FILE = { alooy: "alooytv", animephoenix: "anime-phoenix" };
      const embeds = require("./lib/embeds.js");
      const RESOLVER_V = 5; // bump when stream resolution improves, so earlier failures are retried at once
      const provCache = new Map();
      function loadProvider(prefix) {
        if (provCache.has(prefix)) return provCache.get(prefix);
        let mod = null;
        try { mod = require(path.join(ROOT_DIR, "providers", `${PROVIDER_FILE[prefix] || prefix}.js`)); } catch (_) {}
        provCache.set(prefix, mod && typeof mod.getStreams === "function" ? mod : null);
        return provCache.get(prefix);
      }
      const keyOf = (j) => path.relative(ADDON_DIR, j.file);
      const due = (j) => {
        const st = sState[keyOf(j)];
        if (!st) return 0;
        if (!st.ok && st.v !== RESOLVER_V) return 0;              // resolver improved since the last failure: retry now                                   // never tried: highest priority
        if (st.ok && st.liveOnly) return (Date.now() - st.t > 24 * 3600000) ? 2 : -1; // IP-bound: resolved live by Nuvio JS Plugin
        if (st.ok && Date.now() - st.t > (st.exp ? 1 * 3600000 : 2 * 86400000)) return 1; // refresh (signed links expire fast)
        if (!st.ok && Date.now() - st.t > 12 * 3600000) return 2;  // retry failures later
        return -1;
      };
      const byP = new Map();
      for (const j of resolveJobs) {
        const d = due(j); if (d < 0 || (!loadProvider(j.prefix) && !j.pageUrl)) continue;
        if (!byP.has(j.prefix)) byP.set(j.prefix, [[], [], []]);
        byP.get(j.prefix)[d].push(j);
      }
      const queue = [];
      for (let tier = 0; tier < 3; tier++) {
        const lists = [...byP.values()].map(t => t[tier]);
        for (let i = 0; queue.length < MAX_RES; i++) {
          let any = false;
          for (const l of lists) if (l[i]) { any = true; queue.push(l[i]); if (queue.length >= MAX_RES) break; }
          if (!any) break;
        }
      }
      const withTimeout = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
      let rc = 0, resolvedOk = 0, resolvedNone = 0;
      const failWhy = {};
      async function resWorker() {
        while (rc < queue.length && Date.now() < DEADLINE) {
          const j = queue[rc++];
          const prov = loadProvider(j.prefix);
          let list = null;
          if (prov) { try { list = await withTimeout(prov.getStreams(j.id, j.type, j.season, j.episode), 30000); } catch (_) { list = null; } }
          // fallback: follow the page's embedded players (iframes, server lists, packed JS) to the media file
          if ((!Array.isArray(list) || !list.some(x => x && x.url)) && j.pageUrl) {
            try {
              const found = await withTimeout(embeds.resolvePage(j.pageUrl), 40000);
              list = (found || []).map((x, i) => ({ name: `${j.provName}${x.host ? " • " + x.host.replace(/^www\./, "").split(".")[0] : ""}`, title: `${j.label} • ${/\.m3u8/i.test(x.url) ? "HLS" : "MP4"} ${i + 1}`, url: x.url, headers: x.headers }));
            } catch (_) {}
          }
          const validList = (Array.isArray(list) ? list : []).filter(x => x && embeds.isValidStreamUrl(x.url));
          const encodeHeaderValue = (v) => {
            const s = String(v || "");
            let out = "";
            for (let i = 0; i < s.length; i++) {
              const code = s.charCodeAt(i);
              if (code < 0x20 || code === 0x7f) continue;
              if (code <= 0x7e) { out += s[i]; continue; }
              let run = "";
              while (i < s.length && s.charCodeAt(i) > 0x7f) { run += s[i]; i++; }
              i--;
              out += encodeURIComponent(run).toUpperCase();
            }
            return out;
          };
          const direct = validList.filter(x => !embeds.isExpired(x.url) && !embeds.isIpBound(x.url)).slice(0, 8).map(x => {
            const hdr = x.headers && typeof x.headers === "object" ? Object.assign({}, x.headers) : null;
            if (hdr) {
              for (const k of Object.keys(hdr)) {
                if (typeof hdr[k] === "string") hdr[k] = encodeHeaderValue(hdr[k]);
              }
            }
            if (hdr && hdr.Referer && !hdr.Origin) {
              try { hdr.Origin = encodeHeaderValue(new URL(hdr.Referer).origin); } catch (_) {}
            }
            const out = { name: x.name || `${j.provName}`, title: x.title || j.label, url: x.url };
            if (x.subtitles && x.subtitles.length) out.subtitles = x.subtitles;
            out.behaviorHints = Object.assign({ notWebReady: true, bingeGroup: `arabic-nuvio-${j.prefix}` }, hdr ? { proxyHeaders: { request: hdr } } : {});
            return out;
          });
          const liveOnly = direct.length === 0 && validList.length > 0;
          if (direct.length) { writeJson(j.file, { streams: direct }, false); resolvedOk++; }
          else if (liveOnly) {
            // Item is playable via live Nuvio JS Plugin, but its CDN tokens are IP-bound or already expired;
            // keep addon/stream empty so Nuvio always uses the fresh live plugin stream instead of mpv error -13.
            writeJson(j.file, { streams: [] }, false);
            resolvedOk++;
          } else {
            resolvedNone++;
            const why = (j.pageUrl && embeds.lastReason.get(j.pageUrl)) || (j.pageUrl ? "plugin-empty" : "no-page-url");
            failWhy[j.prefix] = failWhy[j.prefix] || {};
            failWhy[j.prefix][why] = (failWhy[j.prefix][why] || 0) + 1;
          }
          sState[keyOf(j)] = {
            t: Date.now(),
            ok: direct.length > 0 || liveOnly,
            ...(liveOnly ? { liveOnly: true } : {}),
            exp: liveOnly || direct.some(x => embeds.isExpiring(x.url)),
            v: RESOLVER_V
          };
        }
      }
      await Promise.all(Array.from({ length: 14 }, resWorker));
      for (const k of Object.keys(sState)) {
        if (isLocalOnly || (isCiSync && isLocalOnlySourceId(path.basename(k)))) continue;
        if (!streamExpected.has(path.join(ADDON_DIR, k))) delete sState[k];
      }
      try { fs.writeFileSync(STREAM_STATE_FILE, JSON.stringify(sState)); } catch (_) {}
      console.log(`🎬 Direct streams: ${rc} resolved via provider plugins (${resolvedOk} playable, ${resolvedNone} without links), ${queue.length} queued`);
      healthReport._streams = { attempted: rc, playable: resolvedOk, none: resolvedNone, failures: failWhy };
    }

    for (const k of Object.keys(epState)) {
      if (isLocalOnly && !isLocalOnlySourceId(k)) continue;
      if (nowMs - epState[k] > 7 * 86400000) delete epState[k];
    }
    try { fs.writeFileSync(EP_STATE_FILE, JSON.stringify(epState)); } catch (_) {}
    console.log(`🎞️  Episodes: ${jobs.length} series checked (${scrapedNow} updated, ${noEpisodes} without episode links, ${unreachable} unreachable)`);
    healthReport._episodes = { checked: jobs.length, updated: scrapedNow, noEpisodes, unreachable };

    // drop meta files left over from the old (broken) file naming
    if (!isLocalOnly) {
      for (const type of ["movie", "series"]) {
        const dir = path.join(ADDON_DIR, "meta", type);
        if (!fs.existsSync(dir)) continue;
        for (const f of fs.readdirSync(dir)) {
          if (isLocalOnlySourceId(f) && isCiSync) continue;
          if (!/^(?:3isk|alooy|akwam|lodynet|krmzy|eseek|aia2tv|5tv|aflaam|shahidwbas|tuniflix|anim3rb|anime4up|animerco|witanime|animephoenix|replaymatch|bollyflix|moviesdrive)_/.test(f)) continue;
          const full = path.join(dir, f);
          if (!expectedMetaFiles.has(full)) { try { fs.unlinkSync(full); } catch (_) {} }
        }
      }
    }
  }

  // 4.6d IMDb ID Resolution & Cinemeta Metadata Enrichment across all rows
  const sourceToImdb = new Map(); // custom source id -> IMDb id it was linked to
  {
    const imdbBudget = { remaining: parseInt(process.env.MAX_IMDB_LOOKUPS || "120", 10), tmdbRemaining: parseInt(process.env.MAX_TMDB_ID_LOOKUPS || "400", 10) };
    const tailBudget = { remaining: 0, get tmdbRemaining() { return imdbBudget.tmdbRemaining; }, set tmdbRemaining(v) { imdbBudget.tmdbRemaining = v; } };
    let totalEnriched = 0;
    for (const [rid, r] of rowItems.entries()) {
      if (preservedOnlyRows.has(rid)) continue;
      const head = r.metas.slice(0, PAGE_SIZE);
      const tail = r.metas.slice(PAGE_SIZE);
      const enrichedHead = await imdb.enrichItems(head, imdbBudget, sourceToImdb);
      const enrichedTail = tail.length > 0 ? await imdb.enrichItems(tail, tailBudget, sourceToImdb) : [];
      r.metas = store.dedupe([...enrichedHead, ...enrichedTail]).filter((m) => !m || !r.type || m.type === r.type);
      for (const m of r.metas) {
        if (/^tt\d+$/i.test(m.id)) {
          totalEnriched++;
          const cm = imdb.getCachedMeta(m.id, m.type);
          if (cm) {
            const metaPath = path.join(ADDON_DIR, "meta", m.type, `${m.id}.json`);
            writeJson(metaPath, { meta: cm }, false);
          }
        }
      }
    }
    imdb.saveCache();
    console.log(`   🎬 IMDb enrichment: ${totalEnriched} IMDb-linked items across ${rowItems.size} rows (lookups left in budget: ${imdbBudget.remaining})`);
  }

  // 4.6e Serve the source's own playable links under the IMDb id too, so an IMDb-linked movie gets the
  //      Arabic source links from this addon *and* the results of every other plugin/addon in Nuvio.
  {
    const movieDir = path.join(ADDON_DIR, "stream", "movie");
    const readDirect = (file) => {
      try { return (JSON.parse(fs.readFileSync(file, "utf8")).streams || []).filter(x => x && typeof x.url === "string" && /^https?:\/\//.test(x.url)); } catch (_) { return []; }
    };
    const merged = new Map(); // tt -> streams
    for (const [srcId, tt] of sourceToImdb.entries()) {
      if (/^tt\d+/.test(srcId)) continue;
      const direct = readDirect(path.join(movieDir, `${srcId}.json`));
      if (!direct.length) continue;
      const list = merged.get(tt) || [];
      for (const s of direct) if (!list.some(x => x.url === s.url)) list.push(s);
      merged.set(tt, list);
    }
    const written = new Set();
    for (const [tt, list] of merged.entries()) {
      const f = path.join(movieDir, `${tt}.json`);
      written.add(f);
      writeJson(f, { streams: list.slice(0, 16) }, false);
    }
    // drop IMDb stream files that are neither refreshed this run nor used by any catalog any more
    if (!isLocalOnly && fs.existsSync(movieDir)) {
      const inCatalogs = new Set();
      for (const r of rowItems.values()) for (const m of r.metas) if (m && /^tt\d+$/.test(m.id)) inCatalogs.add(m.id);
      for (const f of fs.readdirSync(movieDir)) {
        const mm = f.match(/^(tt\d+)\.json$/);
        if (!mm) continue;
        const full = path.join(movieDir, f);
        if (!written.has(full) && !inCatalogs.has(mm[1])) { try { fs.unlinkSync(full); } catch (_) {} }
      }
    }
    console.log(`   🔗 IMDb stream files with source links: ${merged.size}`);
  }

  // 4.6f Never list a title that cannot play. Custom-id items (only this addon answers for them) are kept only
  //      when a stream file with at least one playable link exists; IMDb-linked items stay (every plugin and
  //      addon in Nuvio can answer for them). This removes "None of them returned streams" for catalog items.
  const playable = buildPlayableIndex();
  {
    let hidden = 0;
    const perSource = {};
    for (const r of rowItems.values()) {
      const before = r.metas.length;
      r.metas = r.metas
        .filter((m) => {
          if (isJunkCatalogItem(m)) return false;
          const ok = isPlayableItem(m, playable);
          if (!ok && m && m.id) { const p = String(m.id).split("_")[0]; perSource[p] = (perSource[p] || 0) + 1; }
          return ok;
        })
        .map((m) => {
          const cleaned = sanitizeDisplayTitle(m.name);
          if (cleaned && cleaned !== m.name) return Object.assign({}, m, { name: cleaned });
          return m;
        });
      hidden += before - r.metas.length;
    }
    console.log(`   🚫 Hidden ${hidden} catalog items without playable streams ${JSON.stringify(perSource)}`);
    healthReport._unplayableHidden = perSource;
  }

  // 4.7 Global Discovery Rows (all sources combined, de-duplicated across sources)
  const LATEST_ROW = /(latest|newly|recent|upload_desc|movies|series)/;
  const EPISODE_ROW = /(latest_episodes|newly_series|latest_series|qdrama|3isk|lodynet|krmzy|shahidwbas)/;
  const TRENDING_ROW = /(popular|views_desc|banner|featured|stars_desc|latest)/;
  const latestInfos = [];

  const roundRobinMix = (rowsList, maxPerRow = 60, limit = 300) => {
    const mixed = [];
    for (let rank = 0; rank < maxPerRow; rank++) {
      for (const metas of rowsList) if (metas[rank]) mixed.push(metas[rank]);
    }
    return store.dedupe(mixed).slice(0, limit);
  };

  // 3) Latest Movies & 4) Latest Series
  for (const [type, id, enTitle, arTitle, emoji] of [
    ["movie", "arabic_latest_movies", "Latest Movies", "أحدث الأفلام", "🎬"],
    ["series", "arabic_latest_series", "Latest Series", "أحدث المسلسلات", "📺"]
  ]) {
    const rows = [...rowItems.entries()].filter(([rid, r]) => r.type === type && LATEST_ROW.test(rid)).map(([, r]) => r.metas);
    const metas = roundRobinMix(rows, 60, 300);
    if (metas.length === 0) continue;
    catalogDefinitions.push({ type, id, name: enTitle, pageSize: PAGE_SIZE, extra: [{ name: "skip", isRequired: false }], showInHome: true });
    store.writePagedCatalog(type, id, metas);
    latestInfos.push({ id, type, enTitle, arTitle, emoji, coverImage: metas[0].poster, heroBackdrop: metas[0].background || metas[0].poster, count: metas.length });
    console.log(`   📦 Global [${type}] ${id}: ${metas.length} items from ${rows.length} rows`);
  }

  // 4.8 One pair of rows per source: latest movies + latest series.
  // Every row holds PAGE_SIZE (50) posters per page and older pages load as the user scrolls back (skip=N).
  {
    const groups = new Map();
    for (const [rid, r] of rowItems.entries()) {
      const rm = rowMeta.get(rid);
      if (!rm) continue;
      const provider = canonicalSourceId(rm.provider);
      const k = `${provider}|${r.type}`;
      if (!groups.has(k)) groups.set(k, { provider, type: r.type, logo: rm.logo, rows: [] });
      groups.get(k).rows.push(r.metas);
    }

    for (const provider of new Set(Object.keys(PROVIDER_NAMES).map(canonicalSourceId))) {
      const logo = provider === "cinemana" ? cinemanaLogoUrl : (LOGOS[provider] || cinemanaLogoUrl);
      for (const type of ["movie", "series"]) {
        const k = `${provider}|${type}`;
        if (!groups.has(k)) groups.set(k, { provider, type, logo, rows: [] });
      }
    }

    const provOrder = [];
    for (const g of groups.values()) if (!provOrder.includes(g.provider)) provOrder.push(g.provider);
    const ordered = [...groups.values()].sort((a, b) => provOrder.indexOf(a.provider) - provOrder.indexOf(b.provider) || (a.type === "movie" ? -1 : 1) - (b.type === "movie" ? -1 : 1));

    const keepIds = new Set(latestInfos.map(i => i.id));
    const keepDefs = catalogDefinitions.filter(d => keepIds.has(d.id));
    catalogDefinitions.length = 0;
    catalogDefinitions.push(...keepDefs);
    providerFolders.clear();
    const newIds = new Set();
    for (const g of ordered) {
      const longest = g.rows.length ? Math.max(...g.rows.map(r => r.length)) : 0;
      const mixed = [];
      for (let rank = 0; rank < longest; rank++) for (const metas of g.rows) if (metas[rank]) mixed.push(metas[rank]);
      let metas = store.dedupe(mixed);
      const isMovie = g.type === "movie";
      const id = `src_${g.provider.replace(/[^a-z0-9]/gi, "").toLowerCase()}_${isMovie ? "movies" : "series"}`;
      if (metas.length === 0) metas = readPagedCatalog(g.type, id);
      metas = metas.filter(m => isPlayableItem(m, playable));
      if (metas.length === 0) continue; // no playable titles: no row and no empty folder in the collections
      const isLandscape = g.provider === "qdrama" || g.provider === "krmzy" || (g.provider === "egybet" && g.type === "series");
      if (isLandscape) {
        metas = metas.map((m) => Object.assign({}, m, { posterShape: "landscape", background: m.background || m.landscapePoster || m.poster }));
      }
      const pName = PROVIDER_NAMES[g.provider] || g.provider;
      const tabTitle = isMovie ? "Latest Movies" : "Latest Series";
      const emoji = isMovie ? "🎬" : "📺";
      newIds.add(id);
      catalogDefinitions.push({ type: g.type, id, name: `${pName} — ${tabTitle}`, pageSize: PAGE_SIZE, extra: [{ name: "skip", isRequired: false }], showInHome: !HIDDEN_HOME_PROVIDERS.has(g.provider) });
      store.writePagedCatalog(g.type, id, metas);
      const cover = (metas.find(m => m.poster) || {}).poster || g.logo;
      const backdrop = (metas[0] && (metas[0].background || metas[0].poster)) || cover;
      if (!providerFolders.has(g.provider)) providerFolders.set(g.provider, { emoji, folders: [] });
      providerFolders.get(g.provider).folders.push({
        id: `folder-${id}`, title: tabTitle, name: tabTitle, coverImageUrl: cover, focusGifEnabled: true, coverEmoji: emoji,
        tileShape: isLandscape ? "LANDSCAPE" : "POSTER", hideTitle: false, heroBackdropUrl: backdrop, titleLogoUrl: g.logo,
        sources: [{ provider: "addon", addonId: ADDON_ID, type: g.type, catalogId: id }],
        catalogSources: [{ addonId: ADDON_ID, type: g.type, catalogId: id }]
      });
      console.log(`   📦 Source row [${g.type}] ${id}: ${metas.length} items from ${g.rows.length} list(s)`);
    }
    // drop the old per-category catalog files (they are no longer listed in the manifest)
    const keepAll = new Set([...keepIds, ...newIds]);
    if (!isLocalOnly) {
      for (const type of ["movie", "series"]) {
        const dir = path.join(ADDON_DIR, "catalog", type);
        if (!fs.existsSync(dir)) continue;
        for (const f of fs.readdirSync(dir)) {
          if (keepAll.has(f.replace(/\.json$/, ""))) continue;
          try { fs.rmSync(path.join(dir, f), { recursive: true, force: true }); } catch (_) {}
        }
      }
    }
  }

  // 5. Write addon/manifest.json
  if (isLocalOnly) {
    const generatedDefinitionIds = new Set(catalogDefinitions.map(def => `${def.type}/${def.id}`));
    const priorDefinitions = (existingAddonManifest.catalogs || []).filter(def =>
      !generatedDefinitionIds.has(`${def.type}/${def.id}`) &&
      !def.id.startsWith("src_") &&
      !def.id.startsWith("arabic_")
    );
    const priorGlobalDefinitions = (existingAddonManifest.catalogs || []).filter(def =>
      def.id.startsWith("arabic_") && !generatedDefinitionIds.has(`${def.type}/${def.id}`)
    );
    catalogDefinitions.push(...priorDefinitions, ...priorGlobalDefinitions);
  }
  for (let i = catalogDefinitions.length - 1; i >= 0; i--) {
    const def = catalogDefinitions[i];
    const filePath = path.join(ADDON_DIR, "catalog", def.type, `${def.id}.json`);
    if (!fs.existsSync(filePath)) store.writePagedCatalog(def.type, def.id, []);
    const page = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!Array.isArray(page.metas) || page.metas.length === 0) catalogDefinitions.splice(i, 1);
  }

  const firstBannerPoster = (catalogDataMap.get("movie/cinemana_banner_movies") || {}).heroBackdrop || cinemanaLogoUrl;
  const supportedPrefixes = [
    "tt", "cine_", "cee_", "3isk_", "alooy_", "akwam_",
    "lodynet_", "krmzy_", "eseek_", "aia2tv_",
    "5tv_", "aflaam_", "shahidwbas_", "tuniflix_",
    "anim3rb_", "anime4up_", "animerco_", "witanime_", "animephoenix_",
    "replaymatch_", "bollyflix_", "moviesdrive_",
    "aflamstream_", "egybet_", "tukcima_",
    "faselhd2_", "egydeadca_", "qdrama_", "myseed_",
    "flixmomo_", "ramoflix_", "cinebymom_", "egybeest_"
  ];
  const addonManifest = {
    id: ADDON_ID,
    name: "Arabic Nuvio",
    version: "2.1.0",
    description: "Shabakaty Cinemana, CEE, 3isk, AlooyTv, Akwam & 36+ Arabic Movie, Series, Anime & Live TV Catalogs",
    logo: ADDON_LOGO_URL,
    background: firstBannerPoster,
    language: "ar",
    types: ["movie", "series"],
    idPrefixes: supportedPrefixes,
    resources: [
      "catalog",
      {
        name: "meta",
        types: ["movie", "series"],
        idPrefixes: supportedPrefixes
      },
      {
        name: "stream",
        types: ["movie", "series"],
        idPrefixes: supportedPrefixes
      }
    ],
    catalogs: catalogDefinitions,
    behaviorHints: {
      configurable: false,
      configurationRequired: false
    },
  };
  writeJson(path.join(ADDON_DIR, "manifest.json"), addonManifest);
  writeJson(path.join(ROOT_DIR, "data", "health.json"), { sources: healthReport });
  console.log(`✅ Wrote addon/manifest.json with ${catalogDefinitions.length} catalogs`);

  // 5b. Build split, ultra-slim addon/search-index-{movie,series}.json across ALL pages of every catalog
  //     (drops description & redundant fields -> ~75% smaller payload, parsed once & cached in Worker RAM)
  {
    for (const indexType of ["movie", "series"]) {
      const list = [];
      const seen = new Set();
      for (const cat of catalogDefinitions) {
        if (!cat || cat.type !== indexType) continue;
        const items = readPagedCatalog(cat.type, cat.id);
        for (const m of items) {
          if (!m || !m.id || !m.name || seen.has(m.id)) continue;
          seen.add(m.id);
          const isImdbId = /^tt\d+$/i.test(m.id);
          const entry = { id: m.id, name: m.name };
          if (m.poster && !(isImdbId && /metahub\.space\/poster\/small\/tt\d+\/img$/i.test(m.poster))) {
            entry.poster = m.poster;
          }
          if (m.releaseInfo) entry.releaseInfo = m.releaseInfo;
          if (m.imdb_id && (!isImdbId || m.imdb_id.toLowerCase() !== m.id.toLowerCase())) {
            entry.imdb_id = m.imdb_id;
          }
          if (m.website) entry.website = m.website;
          list.push(entry);
        }
      }
      writeJson(path.join(ADDON_DIR, `search-index-${indexType}.json`), { items: list }, false);
      console.log(`🔎 Wrote addon/search-index-${indexType}.json (${list.length} items)`);
    }
    // Replace legacy combined search-index.json with a tiny pointer stub so old 16.5 MB file is cleaned up
    writeJson(path.join(ADDON_DIR, "search-index.json"), { v: 2, split: true }, false);
  }

  // 6. Build nuvio-collections.json sequenced into distinctive, easy-to-browse Category Collections
  const usedCollectionPosters = new Set();
  function pickDistinctMedia(metas, fallback) {
    const list = Array.isArray(metas) ? metas : [];
    let picked = list.find(m => m && m.poster && !usedCollectionPosters.has(m.poster));
    if (!picked) picked = list.find(m => m && m.poster);
    if (picked && picked.poster) usedCollectionPosters.add(picked.poster);
    const coverImage = (picked && picked.poster) || fallback || cinemanaLogoUrl;
    const heroBackdrop = (picked && (picked.background || picked.poster)) || coverImage;
    return { coverImage, heroBackdrop };
  }

  function makeFolder(catInfo, tileShape = "POSTER") {
    if (!catInfo) return null;
    const catMetas = readPagedCatalog(catInfo.type, catInfo.id);
    const media = pickDistinctMedia(catMetas, catInfo.coverImage || cinemanaLogoUrl);
    return {
      id: `folder-${catInfo.id}`,
      title: catInfo.enTitle,
      name: catInfo.enTitle,
      coverImageUrl: media.coverImage,
      focusGifEnabled: true,
      coverEmoji: catInfo.emoji || "🎬",
      tileShape: tileShape,
      hideTitle: false,
      heroBackdropUrl: media.heroBackdrop,
      titleLogoUrl: catInfo.logo || ADDON_LOGO_URL,
      sources: [
        {
          provider: "addon",
          addonId: ADDON_ID,
          type: catInfo.type,
          catalogId: catInfo.id
        }
      ],
      catalogSources: [
        {
          addonId: ADDON_ID,
          type: catInfo.type,
          catalogId: catInfo.id
        }
      ]
    };
  }

  const CATEGORY_GROUPS = [
    {
      id: "arabic-movies-collection",
      title: "Arabic & Translated Movies",
      pinToTop: true,
      providers: new Set(["akwam", "aflaam", "shahidwbas", "myseed", "egybet", "tuniflix", "aflamstream", "faselhd2", "egydeadca", "flixmomo", "ramoflix", "cinebymom", "egybeest", "cinemana", "cee"]),
      types: new Set(["movie"])
    },
    {
      id: "arabic-series-collection",
      title: "Arabic & Translated Series",
      pinToTop: false,
      providers: new Set(["akwam", "aflaam", "shahidwbas", "myseed", "egybet", "aflamstream", "faselhd2", "5tv", "egydeadca", "flixmomo", "ramoflix", "cinebymom", "egybeest", "cinemana", "cee"]),
      types: new Set(["series"])
    },
    {
      id: "turkish-drama-collection",
      title: "Turkish Drama",
      pinToTop: false,
      providers: new Set(["3isk", "alooytv", "krmzy", "eseek", "lodynet"]),
      types: new Set(["movie", "series"])
    },
    {
      id: "asian-drama-collection",
      title: "Korean & Asian Drama",
      pinToTop: false,
      providers: new Set(["aia2tv", "qdrama"]),
      types: new Set(["movie", "series"])
    },
    {
      id: "anime-hub-collection",
      title: "Anime Hub",
      pinToTop: false,
      providers: new Set(["anim3rb", "anime4up", "animerco", "witanime", "anime-phoenix"]),
      types: new Set(["movie", "series"])
    },
    {
      id: "bollywood-international-collection",
      title: "Bollywood & International",
      pinToTop: false,
      providers: new Set(["bollyflix", "moviesdrive"]),
      types: new Set(["movie", "series"])
    },
    {
      id: "sports-replays-collection",
      title: "Sports & Football Replays",
      pinToTop: false,
      providers: new Set(["replaymatch"]),
      types: new Set(["movie", "series"])
    }
  ];

  const categoryCollections = [];
  for (const grp of CATEGORY_GROUPS) {
    const folders = [];
    for (const [provKey, v] of providerFolders.entries()) {
      if (!grp.providers.has(provKey)) continue;
      for (const f of v.folders) {
        const src = (f.sources && f.sources[0]) || {};
        if (!grp.types.has(src.type)) continue;
        const pName = PROVIDER_NAMES[provKey] || provKey;
        const catMetas = readPagedCatalog(src.type, src.catalogId);
        const media = pickDistinctMedia(catMetas, f.coverImageUrl);
        const tabLabel = `${pName} — ${f.title.replace(/^Latest\s+/i, "")}`;
        folders.push({
          ...f,
          title: tabLabel,
          name: tabLabel,
          coverImageUrl: media.coverImage,
          heroBackdropUrl: media.heroBackdrop
        });
      }
    }
    if (folders.length === 0) continue;
    categoryCollections.push({
      id: grp.id,
      title: grp.title,
      name: grp.title,
      backdropImageUrl: folders[0].heroBackdropUrl || cinemanaLogoUrl,
      pinToTop: grp.pinToTop,
      focusGlowEnabled: true,
      viewMode: "TABBED_GRID",
      showAllTab: folders.length > 1,
      folders
    });
  }

  let nuvioCollections = [
    {
      id: "arabic-latest-all-collection",
      title: "Latest & Trending — All Sources",
      name: "Latest & Trending — All Sources",
      backdropImageUrl: (latestInfos[0] && latestInfos[0].heroBackdrop) || cinemanaLogoUrl,
      pinToTop: true,
      focusGlowEnabled: true,
      viewMode: "TABBED_GRID",
      showAllTab: true,
      folders: latestInfos.map(i => makeFolder(i, "POSTER"))
    },
    ...categoryCollections
  ].filter(c => c.folders.length > 0);

  if (isLocalOnly) {
    const affectedCollectionIds = new Set([
      "arabic-latest-all-collection",
      ...[...LOCAL_ONLY_SOURCES].map(provider => `${provider}-collection`)
    ]);
    const generatedById = new Map(nuvioCollections.map(collection => [collection.id, collection]));
    const merged = existingCollections.map(collection => {
      if (!affectedCollectionIds.has(collection.id)) return collection;
      return generatedById.get(collection.id) || collection;
    });
    const existingIds = new Set(merged.map(collection => collection.id));
    for (const collection of nuvioCollections) {
      if (affectedCollectionIds.has(collection.id) && !existingIds.has(collection.id)) merged.push(collection);
    }
    nuvioCollections = merged;
  }

  writeJson(path.join(ROOT_DIR, "nuvio-collections.json"), nuvioCollections);
  console.log(`✅ Wrote nuvio-collections.json with ${nuvioCollections.length} collections and ${nuvioCollections.reduce((s, c) => s + c.folders.length, 0)} folders`);

  // Automatically mirror all updated files to C:\Users\SSH\Documents\GitHub\Arabic-Nuvio when present locally
  try {
    const { mirrorToGitHubRepo } = require("./deploy-to-github-dir.js");
    mirrorToGitHubRepo();
  } catch (err) {
    // Ignore when running in GitHub Actions or without deploy helper
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error("❌ Sync failed:", err);
    process.exit(1);
  });
}

module.exports = {
  normalizeCanonicalSlug,
  extractEpisodeMetadata,
  sortAndDedupeVideos,
  canonicalSourceId,
  isEpisodeLevelMetaId,
};
