/**
 * Arabic Nuvio — High-Priority All-Source Unified Nuvio JS Provider
 * Repository: https://github.com/SafaaSalam/Arabic-Nuvio
 *
 * Searches ALL sources concurrently with zero-waterfall pipelining and groups
 * every verified link under ONE single "Arabic Nuvio" tab:
 *  - Shabakaty Cinemana (🇮🇶 all MP4 qualities up to 4K + Arabic/English subtitles)
 *  - CEE Buzz (🇮🇶 all MP4 qualities + Arabic/English subtitles)
 *  - VixSrc / Cineby.mom / FlixMomo (1080p HLS multi-audio + subtitles)
 *  - Direct Parallel Arabic Scrapers: EgyBeest, Akwam, MySeed, 3isk, RamoFlix,
 *    FaselHD, MyCima, Shahid4U, Aflaam, LodyNet, Krmzy, EgyBet
 *  - Arabic Nuvio Live Addon Worker (all 45+ synced Arabic catalogs simultaneously)
 *
 * Compatible with:
 * - NuvioTV (QuickJS 1.0.5)
 * - NuvioMobile (QuickJS 1.0.15)
 */

var PROVIDER_ID = "arabic-nuvio";
var PROVIDER_NAME = "Arabic Nuvio";
var DEFAULT_WORKER_URL = "https://arabic-nuvio-addon.arabic-nuvio.workers.dev";
var DEFAULT_CINEMANA_URL = "https://cinemana.shabakaty.cc";
var DEFAULT_CEE_URL = "https://cee.buzz";
var DEFAULT_VIXSRC_URL = "https://vixsrc.to";
var DEFAULT_TMDB_API_KEY = "8265bd1679663a7ea12ac168da84d2e8";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

var STREAM_CACHE = {};
var META_CACHE = {};
var SHABAKATY_NB_CACHE = {};
var SHABAKATY_SEASON_CACHE = {};
var DEAD_PROVIDERS_CACHE = { t: 0, map: {}, inFlight: false };
var HOST_HEALTH = {}; // host -> { fails: number, openUntil: number }

function isHostDead(url) {
  var h = extractHostname(url);
  if (!h) return false;
  var rec = HOST_HEALTH[h];
  if (!rec) return false;
  if (rec.openUntil && Date.now() < rec.openUntil) return true;
  if (rec.openUntil && Date.now() >= rec.openUntil) {
    rec.openUntil = 0;
    rec.fails = 0;
  }
  return false;
}

function recordHostStatus(url, ok) {
  var h = extractHostname(url);
  if (!h || h.indexOf("themoviedb.org") !== -1 || h.indexOf("workers.dev") !== -1) return;
  if (ok) {
    delete HOST_HEALTH[h];
    return;
  }
  var rec = HOST_HEALTH[h] || { fails: 0, openUntil: 0 };
  rec.fails += 1;
  if (rec.fails >= 2) rec.openUntil = Date.now() + 180000;
  HOST_HEALTH[h] = rec;
}

var IRAQ_ONLY_PROVIDERS = { cinemana: true, cee: true };

// Non-blocking: returns cached dead-provider map immediately and refreshes asynchronously
// after a brief delay so the first 500ms of sockets are 100% dedicated to stream resolution.
function getDeadProvidersMapSync() {
  var now = Date.now();
  if (!DEAD_PROVIDERS_CACHE.inFlight && (!DEAD_PROVIDERS_CACHE.t || (now - DEAD_PROVIDERS_CACHE.t) >= 300000)) {
    DEAD_PROVIDERS_CACHE.inFlight = true;
    var kick = function () {
      safeJsonFetch(getWorkerBase() + "/status.json", { timeoutMs: 2500 }).then(function (data) {
        var map = {};
        if (data && Array.isArray(data.deadProviders)) {
          for (var i = 0; i < data.deadProviders.length; i++) {
            var id = String(data.deadProviders[i] || "").toLowerCase();
            if (id && !IRAQ_ONLY_PROVIDERS[id]) map[id] = true;
          }
        }
        DEAD_PROVIDERS_CACHE.t = Date.now();
        DEAD_PROVIDERS_CACHE.map = map;
        DEAD_PROVIDERS_CACHE.inFlight = false;
      }).catch(function () {
        DEAD_PROVIDERS_CACHE.inFlight = false;
      });
    };
    if (HAS_TIMERS) safeSetTimeout(kick, 1200);
    else kick();
  }
  return DEAD_PROVIDERS_CACHE.map || {};
}

// Highest-priority direct Arabic site (queried first alongside Cinemana & CEE)
var MYSEED_SITE = { label: "MySeed", domains: ["https://myseed.sbs", "https://m.myseed.tv"], search: "/find/?word={q}", prio: 110 };

// Additional direct Arabic CMS sites searched in parallel alongside Cinemana, CEE, MySeed, VixSrc, EgyBeest, Akwam, RamoFlix & Worker
var DIRECT_CMS_SITES = [
  { label: "QDrama", domains: ["https://w4.q-drama.com", "https://hd.q-drama.com", "https://w3.q-drama.com"], search: "/search.php?keywords={q}", prio: 86 },
  { label: "3isk", domains: ["https://3shq.net", "https://3isko.com", "https://3iskk.xyz"], search: "/?s={q}", prio: 85 },
  { label: "Krmzy", domains: ["https://krmzi.org", "https://krmzy.cam"], search: "/?s={q}", prio: 82 },
  { label: "Eseek", domains: ["https://qeseh.net"], search: "/?s={q}", prio: 82 },
  { label: "Asia2TV", domains: ["https://ww2.asia2tv.pw"], search: "/?s={q}", prio: 80 },
  { label: "Anime4Up", domains: ["https://animee4up.com", "https://w1.anime4up.rest"], search: "/?search_param=animes&s={q}", prio: 79 },
  { label: "Animerco", domains: ["https://jet.animerco.org", "https://gat.animerco.org", "https://eva.animerco.org"], search: "/?s={q}", prio: 79 },
  { label: "FaselHD", domains: ["https://web12306x.faselhdx.life", "https://web11118x.faselhdx.life"], search: "/?s={q}", prio: 86 },
  { label: "EgySeed", domains: ["https://egyseed.org"], search: "/?s={q}", prio: 84 },
  { label: "ShoofLive", domains: ["https://shooflive.vip", "https://shooflive.watch"], search: "/search/?keywords={q}", prio: 85 }
];

// Quick fallback sites queried only if Tier 1 + Worker + VixSrc return 0 streams.
// Single primary domain per site to avoid saturating Nuvio Android/TV OkHttp pool.
var ZERO_RESULT_FALLBACK_SITES = [
  { label: "3isk", domains: ["https://3shq.net"], search: "/?s={q}", prio: 85, maxTitles: 2 },
  { label: "Krmzy", domains: ["https://krmzi.org"], search: "/?s={q}", prio: 82, maxTitles: 2 },
  { label: "Eseek", domains: ["https://qeseh.net"], search: "/?s={q}", prio: 82, maxTitles: 2 },
  { label: "MySeed", domains: ["https://myseed.sbs"], search: "/find/?word={q}", prio: 110, maxTitles: 2 }
];

function getSettings() {
  var s = (typeof globalThis !== "undefined" && globalThis.SCRAPER_SETTINGS) ? globalThis.SCRAPER_SETTINGS : {};
  return s || {};
}

function getTmdbKey() {
  if (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY && String(globalThis.TMDB_API_KEY).trim()) {
    return String(globalThis.TMDB_API_KEY).trim();
  }
  return DEFAULT_TMDB_API_KEY;
}

function getWorkerBase() {
  var s = getSettings();
  var u = (s.workerUrl && String(s.workerUrl).trim()) ? String(s.workerUrl).trim() : DEFAULT_WORKER_URL;
  return u.replace(/\/+$/, "");
}

// ASCII-safe header encoder (0x20..0x7E) so OkHttp/ExoPlayer never throws IllegalArgumentException.
function encodeHeaderUrl(url) {
  var s = String(url || "");
  if (!s) return s;
  var out = "";
  for (var i = 0; i < s.length; i++) {
    var code = s.charCodeAt(i);
    if (code < 0x20 || code === 0x7F) continue;
    if (code <= 0x7E) {
      out += s.charAt(i);
      continue;
    }
    var run = "";
    while (i < s.length && s.charCodeAt(i) > 0x7F) {
      run += s.charAt(i);
      i++;
    }
    i--;
    out += encodeURIComponent(run).toUpperCase();
  }
  return out;
}

function safeHeaders(extraHeaders) {
  var headers = Object.assign({}, extraHeaders || {});
  for (var key in headers) {
    if (!Object.prototype.hasOwnProperty.call(headers, key)) continue;
    if (typeof headers[key] === "string") {
      headers[key] = encodeHeaderUrl(headers[key]);
    }
  }
  return headers;
}

function safeDecode(s) {
  try { return decodeURIComponent(String(s || "")); } catch (e) { return String(s || ""); }
}

var HAS_TIMERS = (typeof setTimeout === "function" && typeof clearTimeout === "function");

function safeSetTimeout(fn, ms) {
  if (!HAS_TIMERS) return null;
  try { return setTimeout(fn, ms); } catch (e) { return null; }
}

function safeClearTimeout(id) {
  if (!HAS_TIMERS || id == null) return;
  try { clearTimeout(id); } catch (e) {}
}

function withPromiseTimeout(promise, ms, label) {
  return new Promise(function (resolve, reject) {
    var settled = false;
    var timer = safeSetTimeout(function () {
      if (!settled) { settled = true; reject(new Error(label || "Timeout")); }
    }, ms);
    Promise.resolve(promise).then(function (val) {
      if (!settled) { settled = true; safeClearTimeout(timer); resolve(val); }
    }, function (err) {
      if (!settled) { settled = true; safeClearTimeout(timer); reject(err); }
    });
  });
}

function isResponseOk(res) {
  if (!res) return false;
  if (typeof res.ok === "boolean") return res.ok;
  return typeof res.status === "number" && res.status >= 200 && res.status < 300;
}

function fetchWithTimeout(url, options, timeoutMs) {
  if (isHostDead(url)) return Promise.reject(new Error("CircuitOpen"));
  var safeUrl = encodeHeaderUrl(url);
  var ms = timeoutMs || 4800;
  return new Promise(function (resolve, reject) {
    var settled = false;
    var timer = safeSetTimeout(function () {
      if (!settled) { settled = true; recordHostStatus(url, false); reject(new Error("Timeout")); }
    }, ms);
    var p;
    try {
      p = Promise.resolve(fetch(safeUrl, options || {}));
    } catch (syncErr) {
      settled = true;
      safeClearTimeout(timer);
      recordHostStatus(url, false);
      reject(syncErr);
      return;
    }
    p.then(function (res) {
      if (!settled) {
        settled = true;
        safeClearTimeout(timer);
        if (isResponseOk(res)) recordHostStatus(url, true);
        else if (res && (res.status >= 500 || res.status === 403 || res.status === 429 || res.status === 0)) recordHostStatus(url, false);
        resolve(res);
      }
    }, function (err) {
      if (!settled) { settled = true; safeClearTimeout(timer); recordHostStatus(url, false); reject(err); }
    });
  });
}

async function safeJsonFetch(url, options) {
  try {
    var opts = options || {};
    var headers = safeHeaders(Object.assign({
      "User-Agent": USER_AGENT,
      "Accept": "application/json, text/plain, */*"
    }, opts.headers || {}));
    var reqOpts = {
      method: opts.method || "GET",
      headers: headers
    };
    if (opts.body != null) reqOpts.body = opts.body;
    var bodyTimeout = Math.min(opts.timeoutMs || 4800, 4800);
    var res = await fetchWithTimeout(url, reqOpts, opts.timeoutMs || 4800);
    if (!isResponseOk(res) || res.status === 0) return null;
    if (typeof res.json === "function") return await withPromiseTimeout(res.json(), bodyTimeout, "BodyTimeout");
    if (typeof res.text === "function") return JSON.parse(await withPromiseTimeout(res.text(), bodyTimeout, "BodyTimeout"));
    return null;
  } catch (e) {
    return null;
  }
}

async function safeTextFetch(url, options) {
  try {
    var opts = options || {};
    var headers = safeHeaders(Object.assign({
      "User-Agent": USER_AGENT,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
    }, opts.headers || {}));
    var reqOpts = {
      method: opts.method || "GET",
      headers: headers
    };
    if (opts.body != null) reqOpts.body = opts.body;
    var bodyTimeout = Math.min(opts.timeoutMs || 4500, 4500);
    var res = await fetchWithTimeout(url, reqOpts, opts.timeoutMs || 4500);
    if (!isResponseOk(res) || res.status === 0) return null;
    var cookie = "";
    try {
      if (res.headers && typeof res.headers.get === "function") {
        var sc = res.headers.get("set-cookie");
        if (sc) cookie = sc.split(",").map(function (c) { return c.trim().split(";")[0]; }).join("; ");
      }
    } catch (e2) {}
    return { text: await withPromiseTimeout(res.text(), bodyTimeout, "BodyTimeout"), url: res.url || url, cookie: cookie };
  } catch (e) {
    return null;
  }
}

// Waits for ALL concurrent sources up to maxMs without cutting off slower sources early.
function awaitAllWithin(promises, maxMs) {
  if (!promises || promises.length === 0) return Promise.resolve([]);
  var limit = maxMs || 20000;
  return new Promise(function (resolve) {
    var results = new Array(promises.length);
    var settled = 0;
    var done = false;
    function finish() {
      if (done) return;
      done = true;
      safeClearTimeout(hardTimer);
      var flat = [];
      for (var i = 0; i < results.length; i++) {
        if (Array.isArray(results[i])) {
          for (var j = 0; j < results[i].length; j++) flat.push(results[i][j]);
        }
      }
      resolve(flat);
    }
    var hardTimer = safeSetTimeout(finish, limit);
    for (var idx = 0; idx < promises.length; idx++) {
      (function (i) {
        Promise.resolve(promises[i]).then(function (val) {
          results[i] = Array.isArray(val) ? val : [];
          settled++;
          if (settled >= promises.length) finish();
        }, function () {
          results[i] = [];
          settled++;
          if (settled >= promises.length) finish();
        });
      })(idx);
    }
  });
}

// Smart deadline collector: returns immediately when all tasks settle, or shortly after
// the first playable streams arrive (graceMs), or even faster once fastCount streams are collected.
// This prevents a single slow/blocked provider (e.g. Cinemana outside Iraq or cold Worker) from
// stalling the UI on "Finding streams..." for 6-16 seconds.
function awaitAllWithSoftDeadline(promises, opts) {
  if (!promises || promises.length === 0) return Promise.resolve([]);
  var cfg = opts || {};
  var graceMs = cfg.graceMs != null ? cfg.graceMs : 1400;
  var fastCount = cfg.fastCount || 0;
  var fastGraceMs = cfg.fastGraceMs != null ? cfg.fastGraceMs : 450;
  var hardMs = cfg.hardMs || 5500;
  return new Promise(function (resolve) {
    var results = new Array(promises.length);
    var settled = 0;
    var totalCount = 0;
    var hasStreams = false;
    var fastArmed = false;
    var done = false;
    var graceTimer = null;

    function finish() {
      if (done) return;
      done = true;
      safeClearTimeout(hardTimer);
      safeClearTimeout(graceTimer);
      var flat = [];
      for (var i = 0; i < results.length; i++) {
        if (Array.isArray(results[i])) {
          for (var j = 0; j < results[i].length; j++) flat.push(results[i][j]);
        }
      }
      resolve(flat);
    }

    var hardTimer = safeSetTimeout(finish, hardMs);
    for (var idx = 0; idx < promises.length; idx++) {
      (function (i) {
        Promise.resolve(promises[i]).then(function (val) {
          var arr = Array.isArray(val) ? val : [];
          results[i] = arr;
          if (arr.length > 0) {
            totalCount += arr.length;
            if (!hasStreams) {
              hasStreams = true;
              if (!done) graceTimer = safeSetTimeout(finish, graceMs);
            }
            if (fastCount > 0 && totalCount >= fastCount && !fastArmed && !done) {
              fastArmed = true;
              safeClearTimeout(graceTimer);
              graceTimer = safeSetTimeout(finish, fastGraceMs);
            }
          }
          settled++;
          if (settled >= promises.length) finish();
        }, function () {
          results[i] = [];
          settled++;
          if (settled >= promises.length) finish();
        });
      })(idx);
    }
  });
}

// Races candidate domains in parallel and resolves with the first 200 OK HTML response.
function firstLivePage(urls, timeoutMs) {
  if (!urls || urls.length === 0) return Promise.resolve(null);
  if (urls.length === 1) return safeTextFetch(urls[0], { timeoutMs: timeoutMs || 7000 });
  return new Promise(function (resolve) {
    var pending = urls.length;
    var won = false;
    for (var i = 0; i < urls.length; i++) {
      (function (u) {
        safeTextFetch(u, { timeoutMs: timeoutMs || 7000 }).then(function (res) {
          if (!won && res && res.text) {
            won = true;
            resolve(res);
            return;
          }
          pending--;
          if (!won && pending <= 0) resolve(null);
        }).catch(function () {
          pending--;
          if (!won && pending <= 0) resolve(null);
        });
      })(urls[i]);
    }
  });
}

function providerTierRank(s) {
  var label = String((s && (s.name || s.title)) || "").toLowerCase();
  if (label.indexOf("cinemana") !== -1) return 3;
  if (/^\s*cee\b/.test(label) || label.indexOf("cee ") !== -1) return 2;
  if (label.indexOf("myseed") !== -1) return 1;
  return 0;
}

function qualityRank(q) {
  var s = String(q || "").toLowerCase();
  if (s.indexOf("2160") !== -1 || s.indexOf("4k") !== -1) return 2160;
  if (s.indexOf("1440") !== -1 || s.indexOf("2k") !== -1) return 1440;
  if (s.indexOf("1080") !== -1) return 1080;
  if (s.indexOf("720") !== -1) return 720;
  if (s.indexOf("480") !== -1) return 480;
  if (s.indexOf("360") !== -1) return 360;
  if (s.indexOf("240") !== -1) return 240;
  if (s.indexOf("auto") !== -1) return 700;
  return 600;
}

function detectQuality(text) {
  var s = String(text || "");
  if (/2160p|\b4k\b|uhd|3840x\d{3,4}/i.test(s)) return "2160p";
  if (/1440p|\b2k\b|2560x\d{3,4}/i.test(s)) return "1440p";
  if (/1080p|(?:^|[^0-9])1080(?=$|[^0-9])|fhd|full[\s._-]*hd|1920x\d{3,4}/i.test(s)) return "1080p";
  if (/720p|\bhd\b/i.test(s)) return "720p";
  if (/480p|\bsd\b/i.test(s)) return "480p";
  if (/360p/i.test(s)) return "360p";
  if (/320p/i.test(s)) return "320p";
  if (/240p/i.test(s)) return "240p";
  return "HD";
}

function normalizeArabicDigits(s) {
  return String(s || "")
    .replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
    .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); });
}

function normalizeTitle(s) {
  return normalizeArabicDigits(s)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
    .replace(/\u0649/g, "\u064A")
    .replace(/\u0629/g, "\u0647")
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, " ")
    .trim();
}

function stripBoilerplateTitle(raw) {
  var s = String(raw || "")
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, " ")
    .replace(/(?:^|[^a-z0-9])(?:19|20)\d{2}(?=$|[^a-z0-9])/g, " ")
    .replace(/\b(?:الموسم|موسم|الجزء|جزء|الحلقة|الحلقه|حلقة|حلقه)\s+\S+.*$/i, " ")
    .replace(/\b(?:s\d{1,2}[\s._-]*(?:eps?|e)\d{1,4}|season\s*\d{1,2}|episode\s*\d{1,4})\b.*$/i, " ");
  // No ES2018 lookbehind (?<!) so NuvioTV's QuickJS 1.0.5 parses this file without SyntaxError.
  var bpRe = /(^|[^a-z0-9\u0600-\u06ff])(?:film|films|movie|movies|series|tv|show|shows|selary|episode|episodes|watch|anime|مشاهدة|مشاهده|ومشاهدة|ومشاهده|تحميل|وتحميل|فيلم|افلام|أفلام|مسلسل|مسلسلات|انمي|أنمي|برنامج|مترجم|مترجمة|مترجمه|مدبلج|مدبلجة|مدبلجه|اون|أون|لاين|كامل|كاملة|كامله|جودة|جوده|بجودة|بجوده|عالية|عاليه|حصريا|حصرياً|مباشرة|مباشره|اجنبي|أجنبي|اجنبية|اجنبيه|الاجنبية|الأجنبية|عربي|عربية|عربيه|العربية|تركي|تركية|تركيه|التركية|هندي|هندية|هنديه|الهندية|كوري|كورية|كوريه|الكورية|اسيوي|آسيوي|اسيوية|اسيويه|الاسيوية|الآسيوية|hd|fhd|uhd|4k|1080p|720p|480p|360p|bluray|web-?dl|dvdrip|brrip|hdtv)(?=$|[^a-z0-9\u0600-\u06ff])/gi;
  var prev;
  var guard = 0;
  do {
    prev = s;
    s = s.replace(bpRe, "$1 ");
    guard++;
  } while (s !== prev && guard < 4);
  return s.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
}

function extractOrigin(u) {
  var m = String(u || "").match(/^(https?:\/\/[^/?#]+)/i);
  return m ? m[1] : "";
}

function extractHostname(u) {
  var m = String(u || "").match(/^https?:\/\/([^/?#:]+)/i);
  return m ? m[1].toLowerCase().replace(/^www\./, "") : "";
}

function absUrl(href, base) {
  var h = String(href || "").trim();
  if (!h) return "";
  if (/^https?:\/\//i.test(h)) return h;
  if (h.indexOf("//") === 0) return "https:" + h;
  var root = String(base || "").replace(/\/+$/, "");
  if (h.charAt(0) === "/") {
    var m = root.match(/^(https?:\/\/[^/]+)/i);
    return (m ? m[1] : root) + h;
  }
  return root + "/" + h;
}

function isJunkMedia(u) {
  var s = String(u || "");
  if (!/^https?:\/\//i.test(s)) return true;
  if (/trailer|promo|teaser|sample|preroll|vast|doubleclick|googlesyndication|youtube\.com|youtu\.be|media-imdb|\/uploads\/v\.mp4|#intent;|package=com\.mxtech/i.test(s)) return true;
  if (/^https?:\/\/[^/?#]+\.(?:mp4|m3u8)(?:[/?#]|$)/i.test(s)) return true;
  if (!/^https?:\/\/[^/?#]+\/[^?#]*\.(?:m3u8|mp4)(?:[?#]|$)/i.test(s)) {
    if (/\.(?:jpg|jpeg|png|webp|gif|svg|vtt|srt|css|js)(?:\?|$)/i.test(s)) return true;
    if (/^https?:\/\/[^/?#]+\/?(?:[?#]|$)/i.test(s)) return true;
  }
  if (/\.(?:jpg|jpeg|png|webp|gif|svg|vtt|srt|css|js)(?:\?|$)/i.test(s)) return true;
  return false;
}

// Dean Edwards packed-JS unpacker for XFileSharing / ArabHD / Vidmoly / FileMoon embeds
function unpackJs(html) {
  var out = "";
  var re = /eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?\}\(\s*(['"])((?:\\\1|(?!\1)[\s\S])*)\1\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])((?:\\\5|(?!\5)[\s\S])*)\5\.split\(['"]\|['"]\)/g;
  var m;
  var count = 0;
  while ((m = re.exec(html)) !== null && count < 4) {
    count++;
    var payload = m[2];
    var radix = parseInt(m[3], 10) || 36;
    var symtab = m[6].split("|");
    var encodeBase = function (num) {
      var chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
      if (num === 0) return "0";
      var s = "";
      var n = num;
      while (n > 0) { s = chars.charAt(n % radix) + s; n = Math.floor(n / radix); }
      return s;
    };
    var unp = payload;
    for (var ci = symtab.length - 1; ci >= 0; ci--) {
      if (symtab[ci]) {
        var tok = encodeBase(ci);
        unp = unp.replace(new RegExp("\\b" + tok + "\\b", "g"), symtab[ci]);
      }
    }
    out += "\n" + unp;
  }
  return out;
}

function extractDirectMediaFromHtml(html, refererUrl, sourceLabel, prio) {
  var combined = String(html || "") + unpackJs(String(html || ""));
  var out = [];
  var seen = {};
  var refOrigin = extractOrigin(refererUrl);
  var pushMedia = function (rawUrl, qHint) {
    if (!rawUrl) return;
    var mu = String(rawUrl).replace(/\\\//g, "/");
    if (seen[mu] || isJunkMedia(mu)) return;
    seen[mu] = true;
    var q = qHint ? detectQuality(qHint + " " + mu) : detectQuality(mu);
    var isHls = mu.toLowerCase().indexOf(".m3u8") !== -1;
    out.push({
      name: sourceLabel + " " + q,
      title: sourceLabel + " \u2022 " + q + " (" + (isHls ? "HLS" : "MP4") + ")",
      url: mu,
      quality: q,
      language: "ar",
      provider: PROVIDER_ID,
      type: isHls ? "hls" : "mp4",
      headers: safeHeaders(Object.assign({ "User-Agent": USER_AGENT, "Referer": refererUrl }, refOrigin ? { "Origin": refOrigin } : {})),
      subtitles: [],
      _priority: prio || 82
    });
  };
  var flRe = /\{[^{}]*file\s*:\s*["']([^"']+\.(?:m3u8|mp4)[^"']*)["'][^{}]*label\s*:\s*["']([^"']+)["'][^{}]*\}/gi;
  var fm;
  while ((fm = flRe.exec(combined)) !== null) pushMedia(fm[1], fm[2]);
  var lfRe = /\{[^{}]*label\s*:\s*["']([^"']+)["'][^{}]*file\s*:\s*["']([^"']+\.(?:m3u8|mp4)[^"']*)["'][^{}]*\}/gi;
  while ((fm = lfRe.exec(combined)) !== null) pushMedia(fm[2], fm[1]);
  var matches = combined.match(/https?:\/\/[^"'\\\s<>]+?\/[^"'\\\s<>]*\.(?:m3u8|mp4)(?:\?[^"'\\\s<>]*)?(?=$|["'\\\s<>])/gi) || [];
  for (var i = 0; i < matches.length; i++) {
    pushMedia(matches[i], "");
  }
  return out;
}

function collectEmbedUrls(html, pageUrl) {
  var list = [];
  var seen = {};
  var add = function (raw) {
    if (!raw) return;
    var u = absUrl(String(raw).replace(/\\\//g, "/"), pageUrl);
    if (!/^https?:\/\//i.test(u) || seen[u]) return;
    if (/youtube\.com|youtu\.be|facebook\.com|twitter\.com|instagram\.com|googletagmanager|doubleclick|google\.com|wp-content\/uploads|\.(?:jpg|jpeg|png|webp|gif|svg|css|js)(?:\?|$)/i.test(u)) return;
    seen[u] = true;
    list.push(u);
  };
  var ifrRe = /<iframe[^>]*?\b(?:data-src|src)=["']([^"']+)["']/gi;
  var m;
  while ((m = ifrRe.exec(html)) !== null) add(m[1]);
  var dataRe = /\b(?:data-embed|data-url|data-link|data-src|data-iframe|data-video)=["'](https?:\/\/[^"']+)["']/gi;
  while ((m = dataRe.exec(html)) !== null) add(m[1]);
  return list;
}

async function expandHlsStreamVariants(item) {
  if (!item || !item.url || item.type !== "hls") return [item];
  var ref = (item.headers && item.headers.Referer) || "";
  var res = await safeTextFetch(item.url, { headers: ref ? { Referer: ref } : {}, timeoutMs: 3800 });
  if (!res || !res.text || res.text.indexOf("#EXT-X-STREAM-INF") === -1) return [item];
  var lines = res.text.split(/\r?\n/);
  var base = res.url || item.url;
  var variants = [];
  var seenQ = {};
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (line.indexOf("#EXT-X-STREAM-INF:") !== 0) continue;
    var nextUri = "";
    for (var j = i + 1; j < lines.length; j++) {
      var c = lines[j].trim();
      if (c && c.charAt(0) !== "#") { nextUri = c; i = j; break; }
    }
    if (!nextUri) continue;
    var resM = line.match(/RESOLUTION=(\d+)x(\d+)/i);
    var bwM = line.match(/BANDWIDTH=(\d+)/i);
    var q = "720p";
    if (resM) {
      var w = parseInt(resM[1], 10);
      var h = parseInt(resM[2], 10);
      q = (w >= 3600 || h >= 2000) ? "2160p"
        : (w >= 2400 || h >= 1300) ? "1440p"
        : (w >= 1800 || h >= 1000) ? "1080p"
        : (w >= 1200 || h >= 700) ? "720p"
        : (w >= 780 || h >= 460) ? "480p"
        : "360p";
    } else if (bwM) {
      var b = parseInt(bwM[1], 10);
      q = b >= 2500000 ? "1080p" : (b >= 1000000 ? "720p" : (b >= 500000 ? "480p" : "360p"));
    }
    var absUri = absUrl(nextUri, base);
    if (!absUri || seenQ[q]) continue;
    seenQ[q] = true;
    var baseLabel = String(item.title || item.name || "").replace(/\s*\u2022\s*(?:Auto|HD|2160p|1440p|1080p|720p|480p|360p|320p|240p)(?:\s*\((?:HLS|MP4)\))?.*$/i, "").trim();
    var srcPrefix = String(item.name || "").replace(/\s+(?:Auto|2160p|1440p|1080p|720p|480p|360p|320p|240p|HD)$/i, "").trim();
    variants.push({
      name: srcPrefix + " " + q,
      title: (baseLabel || srcPrefix) + " \u2022 " + q + " (HLS)",
      url: absUri,
      quality: q,
      language: item.language || "ar",
      provider: item.provider || PROVIDER_ID,
      type: "hls",
      headers: item.headers,
      subtitles: item.subtitles || [],
      _priority: item._priority || 82
    });
  }
  if (variants.length > 1) {
    var autoBase = String(item.title || item.name || "").replace(/\s*\u2022\s*(?:Auto|HD|2160p|1440p|1080p|720p|480p|360p|320p|240p)(?:\s*\((?:HLS|MP4)\))?.*$/i, "").trim();
    var autoPrefix = String(item.name || "").replace(/\s+(?:Auto|2160p|1440p|1080p|720p|480p|360p|320p|240p|HD)$/i, "").trim();
    variants.push(Object.assign({}, item, {
      name: autoPrefix + " Auto",
      title: (autoBase || autoPrefix) + " \u2022 Auto (HLS)",
      quality: "Auto"
    }));
  }
  return variants.length > 0 ? variants : [item];
}

function decodeVoeJsonPayload(html) {
  var m = String(html || "").match(/<script[^>]*type=["']application\/json["'][^>]*>\s*\[\s*"([^"]{40,})"\s*\]\s*<\/script>/i);
  if (!m || !m[1]) return null;
  try {
    var step = m[1].replace(/[a-zA-Z]/g, function (c) {
      var base = c <= "Z" ? 65 : 97;
      return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
    });
    step = step.replace(/(@\$|\^\^|~@|%\?|\*~|!!|#&)/g, "");
    var b1 = typeof atob === "function" ? atob(step) : "";
    if (!b1) return null;
    var shifted = "";
    for (var i = 0; i < b1.length; i++) shifted += String.fromCharCode(b1.charCodeAt(i) - 3);
    var rev = shifted.split("").reverse().join("");
    var jsonStr = typeof atob === "function" ? atob(rev) : "";
    if (!jsonStr) return null;
    return JSON.parse(jsonStr);
  } catch (e) {
    return null;
  }
}

async function resolveEmbedToStreams(embUrl, refererUrl, sourceLabel, serverIdx, prio, allowHop) {
  var er = await safeTextFetch(embUrl, { headers: { Referer: refererUrl }, timeoutMs: 4200 });
  if (!er || !er.text) return [];
  var finalEmb = er.url || embUrl;
  var embText = er.text;
  var srvLabel = typeof serverIdx === "number" ? ("Server " + serverIdx) : String(serverIdx || "Server");
  // Voe JS redirect + obfuscated JSON payload
  if (embText.length < 2500 && /window\.location\.href\s*=\s*['"]https?:\/\/[^'"]+\/e\/[^'"]+['"]/i.test(embText)) {
    var vrM = embText.match(/window\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/i);
    if (vrM && vrM[1] && vrM[1] !== finalEmb) {
      var vr = await safeTextFetch(vrM[1], { headers: { Referer: finalEmb }, timeoutMs: 4500 });
      if (vr && vr.text) {
        finalEmb = vr.url || vrM[1];
        embText = vr.text;
      }
    }
  }
  if (/<script[^>]*type=["']application\/json["'][^>]*>\s*\[\s*"[^"]{40,}"\s*\]/i.test(embText)) {
    var voeData = decodeVoeJsonPayload(embText);
    if (voeData && (voeData.source || voeData.direct_access_url)) {
      var voeRefOrigin = extractOrigin(finalEmb);
      var voeHdrs = safeHeaders(Object.assign({ "User-Agent": USER_AGENT, "Referer": finalEmb }, voeRefOrigin ? { "Origin": voeRefOrigin } : {}));
      var voeItems = [];
      if (voeData.source && !isJunkMedia(voeData.source)) {
        var vq = detectQuality(voeData.source);
        voeItems.push({
          name: sourceLabel + " " + vq,
          title: sourceLabel + " \u2022 " + srvLabel + " \u2022 " + vq + " (HLS)",
          url: voeData.source,
          quality: vq,
          language: "ar",
          provider: PROVIDER_ID,
          type: "hls",
          headers: voeHdrs,
          subtitles: [],
          _priority: prio || 82
        });
      }
      if (voeData.direct_access_url && !isJunkMedia(voeData.direct_access_url)) {
        var mdq = detectQuality(voeData.direct_access_url);
        voeItems.push({
          name: sourceLabel + " " + mdq,
          title: sourceLabel + " \u2022 " + srvLabel + " \u2022 " + mdq + " (MP4)",
          url: voeData.direct_access_url,
          quality: mdq,
          language: "ar",
          provider: PROVIDER_ID,
          type: "mp4",
          headers: voeHdrs,
          subtitles: [],
          _priority: prio || 82
        });
      }
      if (voeItems.length > 0) {
        var voeExpanded = await Promise.all(voeItems.map(function (x) {
          return x.type === "hls" ? expandHlsStreamVariants(x) : Promise.resolve([x]);
        }));
        var voeFlat = [];
        for (var vi = 0; vi < voeExpanded.length; vi++) {
          for (var vj = 0; vj < voeExpanded[vi].length; vj++) voeFlat.push(voeExpanded[vi][vj]);
        }
        return voeFlat;
      }
    }
  }
  // ShoofLive player wrapper (shooof.online/play/... or shooof.online/albaplayer/...) with JSON server list
  if (allowHop !== false && /shooof\.online\/(?:play|albaplayer)\//i.test(finalEmb)) {
    var spM = er.text.match(/<script[^>]*id=["']sp-data["'][^>]*>([\s\S]*?)<\/script>/i);
    var spServers = [];
    if (spM && spM[1]) {
      try {
        var spJson = JSON.parse(spM[1]);
        if (spJson && Array.isArray(spJson.servers)) {
          for (var si = 0; si < spJson.servers.length; si++) {
            var sv = spJson.servers[si];
            if (sv && sv.src && /^https?:\/\//i.test(sv.src)) {
              spServers.push({ url: String(sv.src).replace(/\\\//g, "/"), name: String(sv.name || ("Server " + (si + 1))) });
            }
          }
        }
      } catch (e) {}
    }
    if (spServers.length > 0) {
      var rankSp = function (sv) {
        var n = (String(sv.name || "") + " " + String(sv.url || "")).toLowerCase();
        if (n.indexOf("cdnplus") !== -1) return 3;
        if (n.indexOf("voe") !== -1) return 2;
        if (n.indexOf("anafast") !== -1 || n.indexOf("vidspeed") !== -1) return 1;
        return 0;
      };
      spServers.sort(function (a, b) { return rankSp(b) - rankSp(a); });
      var spResolved = await awaitAllWithin(spServers.slice(0, 10).map(function (sv, idx) {
        return resolveEmbedToStreams(sv.url, finalEmb, sourceLabel, sv.name || (idx + 1), prio, false);
      }), 7000);
      return spResolved;
    }
  }
  // DoodStream /pass_md5/ support
  var doodM = er.text.match(/\/pass_md5\/[^'"\s]+/);
  if (doodM) {
    try {
      var orig = extractOrigin(finalEmb);
      if (!orig) throw new Error("No origin");
      var db = await safeTextFetch(orig + doodM[0], { headers: { Referer: finalEmb }, timeoutMs: 3800 });
      if (db && /^https?:\/\//i.test(db.text.trim())) {
        var tok = doodM[0].split("/").pop();
        var dUrl = db.text.trim() + "a9B8c7D6e5?token=" + tok + "&expiry=" + Date.now();
        return [{
          name: sourceLabel + " 720p",
          title: sourceLabel + " \u2022 Server " + serverIdx + " (MP4)",
          url: dUrl,
          quality: "720p",
          language: "ar",
          provider: PROVIDER_ID,
          type: "mp4",
          headers: safeHeaders({ "User-Agent": USER_AGENT, "Referer": orig + "/" }),
          subtitles: [],
          _priority: prio || 82
        }];
      }
    } catch (e) {}
  }
  var found = extractDirectMediaFromHtml(embText, finalEmb, sourceLabel, prio);
  for (var i = 0; i < found.length; i++) {
    found[i].title = sourceLabel + " \u2022 " + srvLabel + " \u2022 " + found[i].quality + " (" + (found[i].type === "hls" ? "HLS" : "MP4") + ")";
  }
  if (found.some(function (x) { return x && x.type === "hls"; })) {
    var expandedLists = await Promise.all(found.map(function (x) {
      return x && x.type === "hls" ? expandHlsStreamVariants(x) : Promise.resolve([x]);
    }));
    var flat = [];
    for (var ei = 0; ei < expandedLists.length; ei++) {
      for (var ej = 0; ej < expandedLists[ei].length; ej++) flat.push(expandedLists[ei][ej]);
    }
    return flat;
  }
  return found;
}

function parseInputId(rawId, mediaType, season, episode) {
  var s = String(rawId || "").trim();
  var baseId = s;
  var sn = season != null ? parseInt(season, 10) : null;
  var ep = episode != null ? parseInt(episode, 10) : null;
  var parts = s.split(":");
  if (parts.length >= 4 && /^(?:tmdb|imdb|tvdb)$/i.test(parts[0])) {
    baseId = parts[0] + ":" + parts[1];
    if (sn == null || isNaN(sn)) sn = parseInt(parts[2], 10);
    if (ep == null || isNaN(ep)) ep = parseInt(parts[3], 10);
  } else if (parts.length >= 3 && /^\d+$/.test(parts[1]) && /^\d+$/.test(parts[2])) {
    baseId = parts[0];
    if (sn == null || isNaN(sn)) sn = parseInt(parts[1], 10);
    if (ep == null || isNaN(ep)) ep = parseInt(parts[2], 10);
  } else {
    var m = s.match(/^(.*)_s(\d+)e(\d+)$/i);
    if (m) {
      baseId = m[1];
      if (sn == null || isNaN(sn)) sn = parseInt(m[2], 10);
      if (ep == null || isNaN(ep)) ep = parseInt(m[3], 10);
    }
  }
  var normType = (mediaType === "movie" || mediaType === "film") ? "movie" : "tv";
  return { rawId: s, baseId: baseId, type: normType, stremioType: normType === "movie" ? "movie" : "series", season: sn, episode: ep };
}

async function resolveTmdbMetadata(parsed) {
  var key = getTmdbKey();
  var id = parsed.baseId;
  var epType = parsed.type === "movie" ? "movie" : "tv";
  var metaCacheKey = epType + ":" + id;
  var cachedMeta = META_CACHE[metaCacheKey];
  if (cachedMeta && (Date.now() - cachedMeta.t) < 1800000) {
    return cachedMeta.val;
  }
  var saveMeta = function (val) {
    if (val && (val.imdbId || val.tmdbId || (val.titles && val.titles.length > 0))) {
      META_CACHE[metaCacheKey] = { t: Date.now(), val: val };
    }
    return val;
  };
  var out = { imdbId: null, tmdbId: null, originalTitle: null, arabicTitle: null, titles: [], year: null };
  var seenNorm = {};
  var addTitle = function (t) {
    var v = String(t || "").trim();
    if (!v) return;
    var nk = normalizeTitle(stripBoilerplateTitle(v)) || normalizeTitle(v);
    if (!nk || seenNorm[nk]) return;
    seenNorm[nk] = true;
    out.titles.push(v);
  };
  var imdbM = id.match(/^(?:imdb:)?(tt\d+)$/i);
  if (imdbM) {
    out.imdbId = imdbM[1].toLowerCase();
    var pair = await Promise.all([
      safeJsonFetch("https://api.themoviedb.org/3/find/" + encodeURIComponent(out.imdbId) + "?api_key=" + key + "&external_source=imdb_id", { timeoutMs: 3600 }),
      safeJsonFetch("https://api.themoviedb.org/3/find/" + encodeURIComponent(out.imdbId) + "?api_key=" + key + "&external_source=imdb_id&language=ar", { timeoutMs: 3600 })
    ]);
    var listEn = pair[0] && (parsed.type === "movie" ? pair[0].movie_results : pair[0].tv_results);
    var listAr = pair[1] && (parsed.type === "movie" ? pair[1].movie_results : pair[1].tv_results);
    var hit = (listEn && listEn[0]) || (listAr && listAr[0]);
    var hitAr = listAr && listAr[0];
    if (hit) {
      out.tmdbId = String(hit.id);
      out.originalTitle = hit.original_title || hit.original_name || hit.title || hit.name || null;
      addTitle(hit.title || hit.name);
      addTitle(hit.original_title || hit.original_name);
      var rd = hit.release_date || hit.first_air_date || "";
      var ym = rd.match(/^(\d{4})/);
      if (ym) out.year = ym[1];
    }
    if (hitAr) {
      if (!out.tmdbId && hitAr.id) out.tmdbId = String(hitAr.id);
      out.arabicTitle = hitAr.title || hitAr.name || null;
      addTitle(out.arabicTitle);
    }
    // Fallback to Cinemeta if TMDB returned no titles for this IMDb ID
    if (out.titles.length === 0) {
      var cmType = parsed.type === "movie" ? "movie" : "series";
      var cm = await safeJsonFetch("https://v3-cinemeta.strem.io/meta/" + cmType + "/" + encodeURIComponent(out.imdbId) + ".json", { timeoutMs: 3000 });
      if (cm && cm.meta && cm.meta.name) {
        out.originalTitle = out.originalTitle || String(cm.meta.name).trim();
        addTitle(cm.meta.name);
        if (!out.year && cm.meta.releaseInfo) {
          var cmYm = String(cm.meta.releaseInfo).match(/\b((?:19|20)\d{2})\b/);
          if (cmYm) out.year = cmYm[1];
        }
      }
    }
    return saveMeta(out);
  }
  var tvdbM = id.match(/^tvdb:(\d+)$/i);
  if (tvdbM) {
    var tvdbId = tvdbM[1];
    var tvdbPair = await Promise.all([
      safeJsonFetch("https://api.themoviedb.org/3/find/" + encodeURIComponent(tvdbId) + "?api_key=" + key + "&external_source=tvdb_id", { timeoutMs: 3600 }),
      safeJsonFetch("https://api.themoviedb.org/3/find/" + encodeURIComponent(tvdbId) + "?api_key=" + key + "&external_source=tvdb_id&language=ar", { timeoutMs: 3600 })
    ]);
    var tvdbEnList = tvdbPair[0] && (parsed.type === "movie" ? tvdbPair[0].movie_results : tvdbPair[0].tv_results);
    var tvdbArList = tvdbPair[1] && (parsed.type === "movie" ? tvdbPair[1].movie_results : tvdbPair[1].tv_results);
    var tvdbHit = (tvdbEnList && tvdbEnList[0]) || (tvdbArList && tvdbArList[0]);
    var tvdbHitAr = tvdbArList && tvdbArList[0];
    if (tvdbHit) {
      out.tmdbId = String(tvdbHit.id);
      out.originalTitle = tvdbHit.original_title || tvdbHit.original_name || tvdbHit.title || tvdbHit.name || null;
      addTitle(tvdbHit.title || tvdbHit.name);
      addTitle(tvdbHit.original_title || tvdbHit.original_name);
      var tvdbRd = tvdbHit.release_date || tvdbHit.first_air_date || "";
      var tvdbYm = tvdbRd.match(/^(\d{4})/);
      if (tvdbYm) out.year = tvdbYm[1];
    }
    if (tvdbHitAr) {
      if (!out.tmdbId && tvdbHitAr.id) out.tmdbId = String(tvdbHitAr.id);
      out.arabicTitle = tvdbHitAr.title || tvdbHitAr.name || null;
      addTitle(out.arabicTitle);
    }
    if (out.tmdbId) {
      var tvdbExt = await safeJsonFetch("https://api.themoviedb.org/3/" + epType + "/" + out.tmdbId + "/external_ids?api_key=" + key, { timeoutMs: 3000 });
      if (tvdbExt && tvdbExt.imdb_id) out.imdbId = String(tvdbExt.imdb_id).toLowerCase();
    }
    // Fallback when TMDB has no mapping for a TVDB ID (e.g. Xperience + TVDB setups on Android)
    if (!out.tmdbId && out.titles.length === 0) {
      var tvdbMeta = await safeJsonFetch(getWorkerBase() + "/meta/" + parsed.stremioType + "/" + encodeURIComponent(id) + ".json", { timeoutMs: 3000 });
      if (tvdbMeta && tvdbMeta.meta) {
        if (tvdbMeta.meta.imdb_id && /^tt\d+$/i.test(String(tvdbMeta.meta.imdb_id))) {
          out.imdbId = String(tvdbMeta.meta.imdb_id).toLowerCase();
        }
        if (tvdbMeta.meta.name) addTitle(stripBoilerplateTitle(tvdbMeta.meta.name) || tvdbMeta.meta.name);
        if (!out.year && tvdbMeta.meta.releaseInfo) {
          var tYm = String(tvdbMeta.meta.releaseInfo).match(/\b((?:19|20)\d{2})\b/);
          if (tYm) out.year = tYm[1];
        }
      }
      if (out.titles.length === 0 && out.imdbId) {
        var tvdbCmType = parsed.type === "movie" ? "movie" : "series";
        var tvdbCm = await safeJsonFetch("https://v3-cinemeta.strem.io/meta/" + tvdbCmType + "/" + encodeURIComponent(out.imdbId) + ".json", { timeoutMs: 2800 });
        if (tvdbCm && tvdbCm.meta && tvdbCm.meta.name) addTitle(tvdbCm.meta.name);
      }
    }
    return saveMeta(out);
  }
  var tmdbM = id.match(/^(?:tmdb:|cinebymom_)?(\d+)$/i);
  if (tmdbM) {
    out.tmdbId = tmdbM[1];
    // Single HTTP roundtrip returns English, Original, IMDb ID, AND Arabic translation together
    var det = await safeJsonFetch(
      "https://api.themoviedb.org/3/" + epType + "/" + out.tmdbId + "?api_key=" + key + "&append_to_response=external_ids,translations",
      { timeoutMs: 3600 }
    );
    if (det) {
      if (det.external_ids && det.external_ids.imdb_id) out.imdbId = det.external_ids.imdb_id;
      else if (det.imdb_id) out.imdbId = det.imdb_id;
      out.originalTitle = det.original_title || det.original_name || det.title || det.name || null;
      addTitle(det.title || det.name);
      addTitle(det.original_title || det.original_name);
      var rd2 = det.release_date || det.first_air_date || "";
      var ym2 = rd2.match(/^(\d{4})/);
      if (ym2) out.year = ym2[1];
      if (det.translations && Array.isArray(det.translations.translations)) {
        for (var tri = 0; tri < det.translations.translations.length; tri++) {
          var tr = det.translations.translations[tri];
          if (tr && tr.iso_639_1 === "ar" && tr.data) {
            var arVal = tr.data.title || tr.data.name;
            if (arVal && String(arVal).trim()) {
              if (!out.arabicTitle) out.arabicTitle = String(arVal).trim();
              addTitle(arVal);
            }
          }
        }
      }
    }
    return saveMeta(out);
  }

  // Custom Arabic catalog IDs (eseek_, 3isk_, alooy_, akwam_, myseed_, krmzy_, qdrama_, egybeest_, ...)
  // Resolve meta from the Worker so Cinemana, CEE, and MySeed are searched directly on the user's Iraqi IP
  // alongside all Worker streams.
  if (id.indexOf("cine_") !== 0 && id.indexOf("cee_") !== 0) {
    try {
      var metaJson = await safeJsonFetch(
        getWorkerBase() + "/meta/" + parsed.stremioType + "/" + encodeURIComponent(id) + ".json",
        { timeoutMs: 4500 }
      );
      var meta = metaJson && metaJson.meta;
      if (meta) {
        if (meta.imdb_id && /^tt\d+$/i.test(String(meta.imdb_id))) {
          out.imdbId = String(meta.imdb_id).toLowerCase();
        }
        if (meta.releaseInfo) {
          var mym = String(meta.releaseInfo).match(/\b((?:19|20)\d{2})\b/);
          if (mym) out.year = mym[1];
        }
        if (meta.name) {
          var rawName = String(meta.name).trim();
          var splitNames = rawName.split(/\s*[|\/]\s*/);
          for (var sni = 0; sni < splitNames.length; sni++) {
            addTitle(stripBoilerplateTitle(splitNames[sni]) || splitNames[sni]);
          }
          addTitle(stripBoilerplateTitle(rawName) || rawName);
        }
      }
    } catch (me) {}

    // Fallback: decode title from slug (e.g. 3isk_~d9~85~d8~b3..., alooy_al-nasab, eseek_clarus-tasak-bu-deniz)
    if (out.titles.length === 0 && id.indexOf("_") !== -1) {
      var slugPart = id.slice(id.indexOf("_") + 1).replace(/~([0-9a-fA-F]{2})/g, "%$1");
      var decodedSlug = safeDecode(slugPart).replace(/__/g, " ").replace(/[-_]+/g, " ").trim();
      var cleanedSlug = stripBoilerplateTitle(decodedSlug);
      if (cleanedSlug && cleanedSlug.length >= 2) addTitle(cleanedSlug);
    }

    // If the addon meta gave us an IMDb ID, enrich with English + Arabic titles and TMDB ID
    if (out.imdbId) {
      try {
        var extPair = await Promise.all([
          safeJsonFetch("https://api.themoviedb.org/3/find/" + encodeURIComponent(out.imdbId) + "?api_key=" + key + "&external_source=imdb_id", { timeoutMs: 4500 }),
          safeJsonFetch("https://api.themoviedb.org/3/find/" + encodeURIComponent(out.imdbId) + "?api_key=" + key + "&external_source=imdb_id&language=ar", { timeoutMs: 4500 })
        ]);
        var extEn = extPair[0] && (parsed.type === "movie" ? extPair[0].movie_results : extPair[0].tv_results);
        var extAr = extPair[1] && (parsed.type === "movie" ? extPair[1].movie_results : extPair[1].tv_results);
        var eHit = (extEn && extEn[0]) || (extAr && extAr[0]);
        var eHitAr = extAr && extAr[0];
        if (eHit) {
          out.tmdbId = String(eHit.id);
          out.originalTitle = eHit.original_title || eHit.original_name || eHit.title || eHit.name || null;
          addTitle(eHit.title || eHit.name);
          addTitle(eHit.original_title || eHit.original_name);
          if (!out.year) {
            var erd = eHit.release_date || eHit.first_air_date || "";
            var eym = erd.match(/^(\d{4})/);
            if (eym) out.year = eym[1];
          }
        }
        if (eHitAr) {
          if (!out.tmdbId && eHitAr.id) out.tmdbId = String(eHitAr.id);
          out.arabicTitle = eHitAr.title || eHitAr.name || null;
          addTitle(out.arabicTitle);
        }
      } catch (te) {}
    }
  }
  return saveMeta(out);
}

function levenshteinSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  var m = a.length;
  var n = b.length;
  var maxLen = Math.max(m, n);
  var minLen = Math.min(m, n);
  if (maxLen === 0 || minLen / maxLen < 0.55) return 0;
  var prev = new Array(n + 1);
  var curr = new Array(n + 1);
  for (var j = 0; j <= n; j++) prev[j] = j;
  for (var i = 1; i <= m; i++) {
    curr[0] = i;
    var ca = a.charCodeAt(i - 1);
    for (var k = 1; k <= n; k++) {
      var cost = ca === b.charCodeAt(k - 1) ? 0 : 1;
      curr[k] = Math.min(prev[k] + 1, curr[k - 1] + 1, prev[k - 1] + cost);
    }
    var tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return 1 - prev[n] / maxLen;
}

function tokenSimilarity(a, b) {
  var aTokens = a.split(/\s+/).filter(function (w) { return w.length >= 2; });
  var bTokens = b.split(/\s+/).filter(function (w) { return w.length >= 2; });
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  var bMap = {};
  for (var j = 0; j < bTokens.length; j++) bMap[bTokens[j]] = true;
  var hits = 0;
  for (var i = 0; i < aTokens.length; i++) {
    if (bMap[aTokens[i]]) hits++;
  }
  return hits === 0 ? 0 : (2 * hits) / (aTokens.length + bTokens.length);
}

function getScore(candidateTitle, query) {
  var tl = normalizeTitle(stripBoilerplateTitle(candidateTitle));
  var ql = normalizeTitle(stripBoilerplateTitle(query));
  if (!tl || !ql) return 0;
  if (tl === ql) return 100;
  var padT = " " + tl + " ";
  var padQ = " " + ql + " ";
  if (padT.indexOf(padQ) !== -1 || padQ.indexOf(padT) !== -1) {
    var ratio = Math.min(tl.length, ql.length) / Math.max(tl.length, ql.length);
    if (ratio >= 0.72) return 80 + Math.round(ratio * 15);
  }
  var qTokens = ql.split(/\s+/).filter(function (w) { return w.length >= 2; });
  var tTokens = tl.split(/\s+/).filter(function (w) { return w.length >= 2; });
  if (qTokens.length >= 2) {
    var allHit = true;
    for (var i = 0; i < qTokens.length; i++) {
      if (tTokens.indexOf(qTokens[i]) === -1) { allHit = false; break; }
    }
    var cov = qTokens.length / Math.max(qTokens.length, tTokens.length);
    if (allHit && cov >= 0.65) {
      return 75 + Math.round(cov * 13);
    }
  }
  var dice = tokenSimilarity(tl, ql);
  if (dice >= 0.72) return 65 + Math.round(dice * 20);
  var lev = levenshteinSimilarity(tl, ql);
  if (lev >= 0.78) return 62 + Math.round(lev * 28);
  return 0;
}

// Strict title + year + media-type validator so wrong movies/series are never returned
function scoreStrictCandidate(candText, candUrl, metaInfo, parsed) {
  var decoded = safeDecode(candUrl);
  var combined = candText + " " + decoded;
  if (parsed.type === "movie") {
    if (/\/(?:series|selary|episode|episodes|seasons|tvshows|diziler)\//i.test(decoded)) return 0;
    if (/(?:الحلقة|الحلقه|\bepisode\s*\d|\bs\d{1,2}e\d{1,3}\b)/i.test(combined)) return 0;
  }
  if (metaInfo.year) {
    var ym = combined.match(/\b((?:19|20)\d{2})\b/);
    if (ym && Math.abs(parseInt(ym[1], 10) - parseInt(metaInfo.year, 10)) > 1) return 0;
  }
  var pathForScore = decoded.replace(/^https?:\/\/[^/]+/i, " ").replace(/\/(?:film|movie|movies|series|tv|show|shows|selary|episode|episodes|watch|anime)\//gi, " ").replace(/[-_]+/g, " ");
  var best = 0;
  for (var i = 0; i < metaInfo.titles.length; i++) {
    var sc = Math.max(getScore(candText, metaInfo.titles[i]), getScore(pathForScore, metaInfo.titles[i]));
    if (sc > best) best = sc;
  }
  if (best >= 75 && metaInfo.year) {
    var ym2 = combined.match(/\b((?:19|20)\d{2})\b/);
    if (ym2 && parseInt(ym2[1], 10) === parseInt(metaInfo.year, 10)) best += 15;
  }
  return best >= 75 ? best : 0;
}

function findBestSearchLink(html, baseOrigin, metaInfo, parsed) {
  var re = /<a\b[^>]*?href=["'](https?:\/\/[^"'#]+|\/[^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  var bestUrl = null;
  var bestScore = 0;
  var host = extractHostname(baseOrigin);
  var m;
  while ((m = re.exec(html)) !== null) {
    var u = absUrl(m[1], baseOrigin);
    if (!u) continue;
    var uh = extractHostname(u);
    if (!uh) continue;
    if (host && uh.split(".").slice(-2).join(".") !== host.split(".").slice(-2).join(".")) continue;
    if (/\/(?:category|tag|genre|actor|cast|director|year|page|search|login|register|wp-admin|wp-content|author|feed)(?:\/|\?|$)/i.test(u)) continue;
    var txt = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    var sc = scoreStrictCandidate(txt, u, metaInfo, parsed);
    if (sc > bestScore) {
      bestScore = sc;
      bestUrl = u;
    }
  }
  return bestUrl;
}

function findMatchingEpisodeUrl(html, pageUrl, season, episode) {
  var wantEp = parseInt(episode, 10);
  var wantSn = parseInt(season, 10) || 1;
  if (isNaN(wantEp)) return null;
  var host = extractHostname(pageUrl);
  var epRe = /(?:الحلقة|الحلقه|حلقة|حلقه|episodes?|eps|ep)[\s\-_.:/#]*0*(\d{1,4})(?!\d)/i;
  var sxRe = /(?:^|[^a-z])s0*(\d{1,2})[\s._-]*(?:eps?|e)0*(\d{1,4})(?!\d)/i;
  var snRe = /(?:الموسم|موسم|الجزء|جزء|season)[\s\-_.:/]*0*(\d{1,2})(?!\d)/i;
  var re = /<a\b[^>]*?href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  var fallback = null;
  var m;
  while ((m = re.exec(html)) !== null) {
    var u = absUrl(m[1], pageUrl);
    if (!u) continue;
    var uh = extractHostname(u);
    if (!uh) continue;
    if (host && uh.split(".").slice(-2).join(".") !== host.split(".").slice(-2).join(".")) continue;
    var pathStr = safeDecode(u).replace(/^https?:\/\/[^/]+/i, "");
    var txt = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    var ep = null;
    var sn = null;
    var sx = pathStr.match(sxRe) || txt.match(sxRe);
    if (sx) { sn = parseInt(sx[1], 10); ep = parseInt(sx[2], 10); }
    if (ep === null) {
      var em = txt.match(epRe) || pathStr.match(epRe);
      if (em) ep = parseInt(em[1], 10);
    }
    if (ep !== wantEp) continue;
    if (sn === null) {
      var sm = pathStr.match(snRe) || txt.match(snRe);
      sn = sm ? parseInt(sm[1], 10) : 1;
    }
    if (sn === wantSn) return u;
    if (!fallback) fallback = u;
  }
  return fallback;
}

// 1. Direct Shabakaty Cinemana / CEE resolver (Iraqi local IP: all qualities up to 4K + Arabic/English subs)
async function resolveShabakaty(baseUrl, sourceLabel, parsed, metaInfo, directNb) {
  try {
    var apiV2 = baseUrl.replace(/\/+$/, "") + "/api/android";
    var nb = directNb || null;
    var nbCacheKey = !nb ? (baseUrl + ":" + parsed.type + ":" + (metaInfo.imdbId || metaInfo.tmdbId || (metaInfo.titles && metaInfo.titles[0]) || "")) : "";
    if (!nb && nbCacheKey && SHABAKATY_NB_CACHE[nbCacheKey] && (Date.now() - SHABAKATY_NB_CACHE[nbCacheKey].t) < 1800000) {
      nb = SHABAKATY_NB_CACHE[nbCacheKey].nb;
    }
    if (!nb) {
      var kindFilter = parsed.type === "movie" ? "movies" : "series";
      var expectedKind = parsed.type === "movie" ? 1 : 2;
      var queries = [];
      for (var qi = 0; qi < metaInfo.titles.length && queries.length < 3; qi++) {
        if (metaInfo.titles[qi] && queries.indexOf(metaInfo.titles[qi]) === -1) queries.push(metaInfo.titles[qi]);
      }
      if (queries.length === 0 && metaInfo.imdbId) queries.push(metaInfo.imdbId);
      if (queries.length === 0) return [];

      var curYear = new Date().getFullYear();
      var scoreList = function (list, qStr) {
        var best = null;
        var bestSc = -999;
        if (!Array.isArray(list)) return { picked: null, score: -999 };
        for (var li = 0; li < list.length; li++) {
          var it = list[li];
          if (!it || !it.nb) continue;
          var itKind = parseInt(it.kind, 10);
          if (itKind && itKind !== expectedKind) continue;
          if (metaInfo.imdbId && String(it.imdbUrlRef || "").toLowerCase().indexOf(metaInfo.imdbId.toLowerCase()) !== -1) {
            return { picked: it, score: 999 };
          }
          if (metaInfo.year && it.year && Math.abs(parseInt(it.year, 10) - parseInt(metaInfo.year, 10)) > 1) {
            continue;
          }
          var sc = Math.max(getScore(it.en_title, qStr), getScore(it.ar_title, qStr), getScore(it.other_title, qStr));
          if (sc >= 75 && metaInfo.year && it.year && parseInt(it.year, 10) === parseInt(metaInfo.year, 10)) {
            sc += 25;
          }
          if (sc > bestSc) { bestSc = sc; best = it; }
        }
        return { picked: best, score: bestSc };
      };

      // Race search queries: resolve immediately as soon as ANY query gets an exact IMDb or >=95 match!
      var winner = await new Promise(function (resolve) {
        var pending = queries.length;
        var settled = false;
        var bestSoFar = { picked: null, score: -999 };
        for (var i = 0; i < queries.length; i++) {
          (function (q) {
            var enc = encodeURIComponent(q);
            safeJsonFetch(
              apiV2 + "/AdvancedSearch?level=0&videoTitle=" + enc + "&staffTitle=" + enc + "&year=1900," + curYear + "&page=0&type=" + kindFilter + "&itemsPerPage=12",
              { headers: { Referer: baseUrl + "/" }, timeoutMs: 3200 }
            ).then(function (list) {
              var res = scoreList(list, q);
              if (res.score > bestSoFar.score) bestSoFar = res;
              if (!settled && res.picked && res.score >= 95) {
                settled = true;
                resolve(res);
                return;
              }
              pending--;
              if (!settled && pending <= 0) {
                settled = true;
                resolve(bestSoFar);
              }
            }).catch(function () {
              pending--;
              if (!settled && pending <= 0) {
                settled = true;
                resolve(bestSoFar);
              }
            });
          })(queries[i]);
        }
      });

      if (!winner || !winner.picked || !winner.picked.nb || winner.score < 75) return [];
      nb = String(winner.picked.nb);
      if (nbCacheKey) SHABAKATY_NB_CACHE[nbCacheKey] = { t: Date.now(), nb: nb };
    }

    var videoNb = nb;
    if (parsed.type !== "movie" && parsed.episode != null) {
      var snCacheKey = baseUrl + ":" + nb;
      var snHit = SHABAKATY_SEASON_CACHE[snCacheKey];
      var eps = (snHit && (Date.now() - snHit.t) < 900000) ? snHit.eps : null;
      if (!eps) {
        eps = await safeJsonFetch(apiV2 + "/videoSeason/id/" + encodeURIComponent(nb), { headers: { Referer: baseUrl + "/" }, timeoutMs: 2800 });
        if (Array.isArray(eps) && eps.length > 0) {
          SHABAKATY_SEASON_CACHE[snCacheKey] = { t: Date.now(), eps: eps };
        }
      }
      if (!Array.isArray(eps) || eps.length === 0) return [];
      var wantS = Number(parsed.season || 1);
      var wantE = Number(parsed.episode);
      var epHit = null;
      for (var ei = 0; ei < eps.length; ei++) {
        var eObj = eps[ei];
        var eNum = Number(eObj.episodeNummer != null ? eObj.episodeNummer : (eObj.episodeNumber != null ? eObj.episodeNumber : eObj.episode));
        var sNum = Number(eObj.season != null ? eObj.season : 1);
        if (eNum === wantE && sNum === wantS) { epHit = eObj; break; }
        if (!epHit && wantS === 1 && eNum === wantE) epHit = eObj;
      }
      if (!epHit || !epHit.nb) return [];
      videoNb = String(epHit.nb);
    }

    var pair = await Promise.all([
      safeJsonFetch(apiV2 + "/transcoddedFiles/id/" + encodeURIComponent(videoNb), { headers: { Referer: baseUrl + "/" }, timeoutMs: 2800 }),
      safeJsonFetch(apiV2 + "/translationFiles/id/" + encodeURIComponent(videoNb), { headers: { Referer: baseUrl + "/" }, timeoutMs: 1600 })
    ]);
    var files = pair[0];
    var trans = pair[1];
    if (!Array.isArray(files) || files.length === 0) return [];

    var subtitles = [];
    var seenSub = {};
    var rawSubs = (trans && Array.isArray(trans.translations)) ? trans.translations : (Array.isArray(trans) ? trans : []);
    for (var sbi = 0; sbi < rawSubs.length; sbi++) {
      var sb = rawSubs[sbi];
      var sUrl = sb && sb.file ? String(sb.file).trim() : "";
      if (!sUrl || seenSub[sUrl]) continue;
      seenSub[sUrl] = true;
      var sLang = String(sb.type || sb.name || "ar").toLowerCase().indexOf("ar") !== -1 ? "ar" : String(sb.type || "en");
      subtitles.push({ id: sourceLabel + "-sub-" + sbi, url: sUrl, lang: sLang, language: sLang });
    }

    var out = [];
    for (var fi = 0; fi < files.length; fi++) {
      var f = files[fi];
      if (!f || !f.videoUrl) continue;
      var q = String(f.resolution || "720p").replace(/^(\d+)$/, "$1p");
      var container = String(f.container || "mp4").toUpperCase();
      var vUrl = String(f.videoUrl);
      var isHls = vUrl.toLowerCase().indexOf(".m3u8") !== -1;
      out.push({
        name: sourceLabel + " " + q,
        title: sourceLabel + " \u2022 " + q + " (" + container + ")" + (subtitles.length ? " [CC]" : ""),
        url: vUrl,
        quality: q,
        language: "ar",
        provider: PROVIDER_ID,
        type: isHls ? "hls" : "mp4",
        headers: safeHeaders({ "User-Agent": USER_AGENT, "Referer": baseUrl + "/" }),
        subtitles: subtitles,
        _priority: sourceLabel.toLowerCase().indexOf("cinemana") !== -1 ? 120 : 115
      });
    }
    return out;
  } catch (e) {
    return [];
  }
}

// 2. Direct VixSrc resolver (1080p HLS multi-audio + subtitles)
async function resolveVixSrc(tmdbId, parsed) {
  if (!tmdbId || !/^\d+$/.test(String(tmdbId))) return [];
  try {
    var base = DEFAULT_VIXSRC_URL;
    var apiPath = parsed.type === "movie" ? "movie/" + tmdbId : "tv/" + tmdbId + "/" + (parsed.season || 1) + "/" + (parsed.episode || 1);
    var api = await safeJsonFetch(base + "/api/" + apiPath, { headers: { Referer: base + "/" }, timeoutMs: 3600 });
    if (!api || !api.src) return [];
    var embed = await safeTextFetch(base + api.src, { headers: { Referer: base + "/" }, timeoutMs: 3600 });
    if (!embed || !embed.text) return [];
    var token = embed.text.match(/'token':\s*'([^']+)'/);
    var expires = embed.text.match(/'expires':\s*'([^']+)'/);
    var pl = embed.text.match(/url:\s*'(https?:\/\/[^']+\/playlist\/[^']+)'/);
    if (!token || !expires || !pl) return [];
    var sep = pl[1].indexOf("?") !== -1 ? "&" : "?";
    var master = pl[1] + sep + "token=" + token[1] + "&expires=" + expires[1];
    return [{
      name: "VixSrc 1080p",
      title: "VixSrc \u2022 CinebyMom \u2022 FlixMomo \u2022 1080p (HLS, multi-audio + subtitles)",
      url: master,
      quality: "1080p",
      language: "ar",
      provider: PROVIDER_ID,
      type: "hls",
      headers: safeHeaders({ "User-Agent": USER_AGENT, "Referer": base + "/", "Origin": base }),
      subtitles: [],
      _priority: 92
    }];
  } catch (e) {
    return [];
  }
}

// Searches multiple title variants (English, original, Arabic) across candidate domains in parallel
// so titles opened externally via IMDb/TMDB never miss Arabic-indexed sites.
async function searchVariantTarget(domains, pathTemplate, metaInfo, parsed, linkFinder, timeoutMs, maxTitles) {
  var rawTitles = (metaInfo && Array.isArray(metaInfo.titles)) ? metaInfo.titles : [];
  var arTitles = [];
  var otherTitles = [];
  for (var ti = 0; ti < rawTitles.length; ti++) {
    if (/[\u0600-\u06FF]/.test(rawTitles[ti])) arTitles.push(rawTitles[ti]);
    else otherTitles.push(rawTitles[ti]);
  }
  var titles = arTitles.concat(otherTitles).slice(0, maxTitles || 3);
  if (titles.length === 0) return null;
  var tries = await Promise.all(titles.map(function (q) {
    var urls = domains.map(function (d) {
      return d.replace(/\/+$/, "") + pathTemplate.replace("{q}", encodeURIComponent(q));
    });
    return firstLivePage(urls, timeoutMs || 7000).then(function (sr) {
      if (!sr || !sr.text) return null;
      var base = extractOrigin(sr.url);
      if (!base) return null;
      var target = linkFinder ? linkFinder(sr.text, base) : findBestSearchLink(sr.text, base, metaInfo, parsed);
      return target ? { base: base, target: target } : null;
    }).catch(function () { return null; });
  }));
  for (var i = 0; i < tries.length; i++) {
    if (tries[i] && tries[i].target) return tries[i];
  }
  return null;
}

// 3. Direct EgyBeest resolver (search -> CSRF /watch/resolve across all mirror tokens in parallel)
async function resolveEgyBeestDirect(parsed, metaInfo) {
  try {
    if (!metaInfo.titles || metaInfo.titles.length === 0) return [];
    var hit = await searchVariantTarget(
      ["https://ayjybist.net", "https://egybeest.com"],
      "/search?s={q}",
      metaInfo,
      parsed,
      null,
      4500
    );
    if (!hit) return [];
    var base = hit.base;
    var target = hit.target;
    var pr = await safeTextFetch(target, { headers: { Referer: base + "/" }, timeoutMs: 4800 });
    if (!pr || !pr.text) return [];
    if (parsed.type !== "movie" && parsed.episode != null) {
      var epUrl = findMatchingEpisodeUrl(pr.text, pr.url || target, parsed.season, parsed.episode);
      if (epUrl && epUrl !== target) {
        pr = await safeTextFetch(epUrl, { headers: { Referer: target }, timeoutMs: 4800 });
        if (!pr || !pr.text) return [];
      }
    }
    var watchHtml = pr.text;
    var watchUrl = pr.url || target;
    var cookie = pr.cookie || "";
    if (watchHtml.indexOf("watchResolveKey") === -1) {
      var wm = watchHtml.match(/<a[^>]*href=["'](https?:\/\/[^"']*\/watch\/[^"'?#]+)["']/i);
      if (wm && wm[1]) {
        var wr = await safeTextFetch(wm[1], { headers: { Referer: watchUrl }, timeoutMs: 4500 });
        if (wr && wr.text) {
          watchHtml = wr.text;
          watchUrl = wr.url || wm[1];
          if (wr.cookie) cookie = wr.cookie;
        }
      }
    }
    var keyM = watchHtml.match(/const\s+watchResolveKey\s*=\s*"([^"]+)"/);
    var csrfM = watchHtml.match(/const\s+csrfToken\s*=\s*"([^"]+)"/);
    if (!keyM || !csrfM) return extractDirectMediaFromHtml(watchHtml, watchUrl, "EgyBeest", 88);
    var resolveM = watchHtml.match(/const\s+resolveUrl\s*=\s*"([^"]+)"/);
    var resolveEndpoint = resolveM ? resolveM[1].replace(/\\\//g, "/") : (base + "/watch/resolve");
    var tokens = [];
    var tokRe = /data-token="([^"]+)"/g;
    var tm;
    while ((tm = tokRe.exec(watchHtml)) !== null && tokens.length < 8) {
      if (tokens.indexOf(tm[1]) === -1) tokens.push(tm[1]);
    }
    var postHdrs = Object.assign({
      "Content-Type": "application/json",
      "X-CSRF-TOKEN": csrfM[1],
      "X-Requested-With": "XMLHttpRequest",
      "Referer": watchUrl,
      "Origin": base
    }, cookie ? { "Cookie": cookie } : {});

    return await awaitAllWithin(tokens.map(function (tok, idx) {
      return safeJsonFetch(resolveEndpoint, {
        method: "POST",
        headers: postHdrs,
        body: JSON.stringify({ key: keyM[1], token: tok }),
        timeoutMs: 4200
      }).then(function (j) {
        if (!j || !j.url) return [];
        var mu = absUrl(j.url, base);
        return safeTextFetch(mu, { headers: Object.assign({ Referer: watchUrl }, cookie ? { Cookie: cookie } : {}), timeoutMs: 4200 }).then(function (mr) {
          if (!mr || !mr.text) return [];
          var ifr = mr.text.match(/<iframe[^>]*src=["']([^"']+)["']/i);
          if (!ifr || !ifr[1]) return [];
          return resolveEmbedToStreams(absUrl(ifr[1], mr.url || mu), mr.url || mu, "EgyBeest", idx + 1, 88);
        });
      });
    }), 5500);
  } catch (e) {
    return [];
  }
}

// 4. Direct RamoFlix resolver (search -> all Servers JSON + iframe embeds in parallel)
async function resolveRamoFlixDirect(parsed, metaInfo) {
  try {
    if (!metaInfo.titles || metaInfo.titles.length === 0) return [];
    var hit = await searchVariantTarget(
      ["https://ramoflix.org"],
      "/?s={q}",
      metaInfo,
      parsed,
      null,
      4500
    );
    if (!hit) return [];
    var base = hit.base;
    var target = hit.target;
    var pr = await safeTextFetch(target, { headers: { Referer: base + "/" }, timeoutMs: 4800 });
    if (!pr || !pr.text) return [];
    if (parsed.type !== "movie" && parsed.episode != null) {
      var epUrl = findMatchingEpisodeUrl(pr.text, pr.url || target, parsed.season, parsed.episode);
      if (epUrl && epUrl !== target) {
        pr = await safeTextFetch(epUrl, { headers: { Referer: target }, timeoutMs: 4800 });
        if (!pr || !pr.text) return [];
        target = pr.url || epUrl;
      }
    }
    var embeds = [];
    var srvM = pr.text.match(/var\s+Servers\s*=\s*(\{[\s\S]*?\});/i);
    if (srvM) {
      try {
        var obj = JSON.parse(srvM[1]);
        for (var k in obj) {
          if (obj[k] && /^https?:\/\//i.test(obj[k])) embeds.push(obj[k]);
        }
      } catch (e) {}
    }
    var extraEmbeds = collectEmbedUrls(pr.text, target);
    for (var ei = 0; ei < extraEmbeds.length; ei++) {
      if (embeds.indexOf(extraEmbeds[ei]) === -1) embeds.push(extraEmbeds[ei]);
    }
    return await awaitAllWithin(embeds.slice(0, 8).map(function (emb, idx) {
      return resolveEmbedToStreams(emb, target, "RamoFlix", idx + 1, 84);
    }), 5200);
  } catch (e) {
    return [];
  }
}

// 5. Direct Akwam resolver (parallel domain probe -> strict match -> all watch/download qualities)
async function resolveAkwamDirect(parsed, metaInfo) {
  try {
    if (!metaInfo.titles || metaInfo.titles.length === 0) return [];
    var wantSeg = parsed.type === "movie" ? "/movie/" : "/series/";
    var hit = await searchVariantTarget(
      ["https://akwam.ss"],
      "/search?q={q}",
      metaInfo,
      parsed,
      function (html) {
        var linkRe = /<a\b[^>]*?href=["'](https?:\/\/[^"']+\/(?:movie|series)\/\d+\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
        var found = null;
        var bestSc = 0;
        var m;
        while ((m = linkRe.exec(html)) !== null) {
          if (m[1].indexOf(wantSeg) === -1) continue;
          var txt = m[2].replace(/<[^>]+>/g, " ").trim();
          var sc = scoreStrictCandidate(txt, m[1], metaInfo, parsed);
          if (sc > bestSc) { bestSc = sc; found = m[1]; }
        }
        return found;
      },
      4500
    );
    if (!hit) return [];
    var base = hit.base;
    var target = hit.target;
    var pr = await safeTextFetch(target, { headers: { Referer: base + "/" }, timeoutMs: 4800 });
    if (!pr || !pr.text) return [];
    var watchUrl = target;
    if (parsed.type !== "movie" && parsed.episode != null) {
      var epUrl = findMatchingEpisodeUrl(pr.text, pr.url || target, parsed.season, parsed.episode);
      if (!epUrl) return [];
      watchUrl = epUrl;
      pr = await safeTextFetch(watchUrl, { headers: { Referer: target }, timeoutMs: 4800 });
      if (!pr || !pr.text) return [];
    }
    var watchLinks = [];
    var wlRe = /href=["'](https?:\/\/[^"']*\/(?:watch|link)\/\d+[^"']*)["']/gi;
    var wm;
    while ((wm = wlRe.exec(pr.text)) !== null && watchLinks.length < 8) {
      if (watchLinks.indexOf(wm[1]) === -1) watchLinks.push(wm[1]);
    }
    var pages = await Promise.all(watchLinks.map(function (wl) {
      return safeTextFetch(wl, { headers: { Referer: watchUrl }, timeoutMs: 4500 });
    }));
    var out = [];
    for (var pi = 0; pi < pages.length; pi++) {
      var pg = pages[pi];
      if (!pg || !pg.text) continue;
      var found = extractDirectMediaFromHtml(pg.text, pg.url || base + "/", "Akwam", 87);
      for (var fi = 0; fi < found.length; fi++) {
        if (found[fi] && found[fi].url && /^https:\/\/[^/]*(?:dl365s\.com|downet\.net)\//i.test(found[fi].url)) {
          found[fi].url = found[fi].url.replace(/^https:\/\//i, "http://");
        }
        out.push(found[fi]);
      }
    }
    return out;
  } catch (e) {
    return [];
  }
}

// 6. Generic parallel Arabic CMS resolver (MySeed, 3isk, FaselHD, MyCima, Shahid4U, Aflaam, Krmzy, LodyNet, EgyBet)
async function resolveGenericArabicSite(site, parsed, metaInfo) {
  try {
    if (!metaInfo.titles || metaInfo.titles.length === 0) return [];
    var hit = await searchVariantTarget(site.domains, site.search, metaInfo, parsed, null, site.searchTimeoutMs || 3200, site.maxTitles || 3);
    if (!hit) return [];
    var base = hit.base;
    var target = hit.target;
    var pr = await safeTextFetch(target, { headers: { Referer: base + "/" }, timeoutMs: 3200 });
    if (!pr || !pr.text) return [];
    var pageUrl = pr.url || target;
    if (parsed.type !== "movie" && parsed.episode != null) {
      var pathDecoded = safeDecode(pageUrl);
      var alreadyEp = new RegExp("(?:الحلقة|الحلقه|حلقة|حلقه|episodes?|eps|ep)[\\s\\-_.:/#]*0*" + parsed.episode + "(?!\\d)", "i").test(pathDecoded);
      if (!alreadyEp) {
        var epUrl = findMatchingEpisodeUrl(pr.text, pageUrl, parsed.season, parsed.episode);
        if (!epUrl) return [];
        pr = await safeTextFetch(epUrl, { headers: { Referer: pageUrl }, timeoutMs: 3200 });
        if (!pr || !pr.text) return [];
        pageUrl = pr.url || epUrl;
      }
    }
    var html = pr.text;
    // Follow /watch/, /servers/, or ?do=watch sub-page if present (MySeed, Aflaam, 3isk, Shahid4U, ShoofLive...)
    var wLinkM = html.match(/<a[^>]*href=["'](https?:\/\/[^"']*\/(?:watch|servers)\/[^"'?#]*|[^"']*do=watch[^"']*)["']/i);
    if (wLinkM && wLinkM[1]) {
      var wUrl = absUrl(wLinkM[1], pageUrl);
      if (wUrl && wUrl !== pageUrl) {
        var wr = await safeTextFetch(wUrl, { headers: { Referer: pageUrl }, timeoutMs: 3000 });
        if (wr && wr.text) {
          html = wr.text + "\n" + html;
          pageUrl = wr.url || wUrl;
        }
      }
    }
    var direct = extractDirectMediaFromHtml(html, pageUrl, site.label, site.prio);
    if (direct.some(function (x) { return x && x.type === "hls"; })) {
      var dExpanded = await Promise.all(direct.map(function (x) {
        return x && x.type === "hls" ? expandHlsStreamVariants(x) : Promise.resolve([x]);
      }));
      var dFlat = [];
      for (var di = 0; di < dExpanded.length; di++) {
        for (var dj = 0; dj < dExpanded[di].length; dj++) dFlat.push(dExpanded[di][dj]);
      }
      direct = dFlat;
    }
    var embeds = collectEmbedUrls(html, pageUrl);
    var embedStreams = embeds.length > 0
      ? await awaitAllWithSoftDeadline(embeds.slice(0, 6).map(function (emb, idx) {
          return resolveEmbedToStreams(emb, pageUrl, site.label, idx + 1, site.prio);
        }), { graceMs: 700, fastCount: 3, fastGraceMs: 300, hardMs: 3500 })
      : [];
    return direct.concat(embedStreams);
  } catch (e) {
    return [];
  }
}

function normalizeWorkerStream(st, idxBase) {
  if (!st || !st.url) return null;
  var reqHdrs = (st.behaviorHints && st.behaviorHints.proxyHeaders && st.behaviorHints.proxyHeaders.request) || st.headers || {};
  var q = detectQuality((st.name || "") + " " + (st.title || "") + " " + st.url);
  var isHls = String(st.url).toLowerCase().indexOf(".m3u8") !== -1;
  var cleanName = String(st.name || "Arabic Nuvio").replace(/\s+-\s+/g, " ").trim();
  var cleanTitle = String(st.title || cleanName).trim();
  var subs = [];
  if (Array.isArray(st.subtitles)) {
    for (var si = 0; si < st.subtitles.length; si++) {
      var sub = st.subtitles[si];
      if (!sub || !sub.url) continue;
      subs.push({
        id: sub.id || ("worker-sub-" + (idxBase || 0) + "-" + si),
        url: sub.url,
        lang: sub.lang || sub.language || "ar",
        language: sub.lang || sub.language || "ar"
      });
    }
  }
  var lowerName = cleanName.toLowerCase();
  var workerPrio = lowerName.indexOf("cinemana") !== -1 ? 120
    : (/^\s*cee\b/.test(lowerName) || lowerName.indexOf("cee ") !== -1) ? 115
    : lowerName.indexOf("myseed") !== -1 ? 110
    : 85;
  return {
    name: cleanName,
    title: cleanTitle,
    url: String(st.url),
    quality: q,
    language: "ar",
    provider: PROVIDER_ID,
    type: isHls ? "hls" : "mp4",
    headers: safeHeaders(Object.assign({ "User-Agent": USER_AGENT }, reqHdrs)),
    subtitles: subs,
    _priority: workerPrio
  };
}

// 7. Arabic Nuvio Live Addon Worker — searches ALL synced catalogs simultaneously at edge speed.
// When the runtime supports ReadableStream (getReader + TextDecoder) and a progress callback is provided,
// reads NDJSON batches progressively so fast links appear immediately while scanning continues.
async function resolveFromWorker(parsed, imdbOverride, onBatch, tmdbOverride) {
  try {
    var workerBase = getWorkerBase();
    var targetId = parsed.rawId;
    if (/^\d+$/.test(parsed.baseId)) {
      var idHead = imdbOverride || ("tmdb:" + parsed.baseId);
      targetId = parsed.type === "movie" ? idHead : (idHead + ":" + (parsed.season || 1) + ":" + (parsed.episode || 1));
    } else if (/^tvdb:\d+$/i.test(parsed.baseId)) {
      var tvdbHead = imdbOverride || (tmdbOverride ? ("tmdb:" + tmdbOverride) : parsed.baseId);
      targetId = parsed.type === "movie" ? tvdbHead : (tvdbHead + ":" + (parsed.season || 1) + ":" + (parsed.episode || 1));
    } else if (parsed.type !== "movie" && parsed.episode != null && targetId.indexOf(":") === -1 && !/_s\d+e\d+$/i.test(targetId)) {
      targetId = parsed.baseId + ":" + (parsed.season || 1) + ":" + parsed.episode;
    }

    var canStream = typeof onBatch === "function" && typeof TextDecoder !== "undefined";
    var basePath = workerBase + "/stream/" + parsed.stremioType + "/" + encodeURIComponent(targetId);
    var streamStart = Date.now();
    var streamBudgetMs = 4800;

    if (canStream) {
      var reader = null;
      var collected = [];
      try {
        var ndRes = await fetchWithTimeout(basePath + ".ndjson", {
          method: "GET",
          headers: safeHeaders({ "User-Agent": USER_AGENT, "Accept": "application/x-ndjson, application/json" })
        }, 4200);
        if (ndRes && ndRes.ok && ndRes.body && typeof ndRes.body.getReader === "function") {
          reader = ndRes.body.getReader();
          var decoder = new TextDecoder("utf-8");
          var buf = "";
          while (true) {
            var remaining = streamBudgetMs - (Date.now() - streamStart);
            if (remaining <= 150) {
              try { if (typeof reader.cancel === "function") reader.cancel(); } catch (ce) {}
              break;
            }
            var chunk = await withPromiseTimeout(reader.read(), Math.min(2500, remaining), "StreamReadTimeout");
            if (!chunk || chunk.done) break;
            buf += decoder.decode(chunk.value, { stream: true });
            var lines = buf.split(/\r?\n/);
            buf = lines.pop() || "";
            for (var li = 0; li < lines.length; li++) {
              var line = lines[li].trim();
              if (!line) continue;
              try {
                var evt = JSON.parse(line);
                if (evt && Array.isArray(evt.streams) && evt.streams.length > 0) {
                  var normBatch = [];
                  for (var bi = 0; bi < evt.streams.length; bi++) {
                    var item = normalizeWorkerStream(evt.streams[bi], collected.length + bi);
                    if (item) {
                      collected.push(item);
                      normBatch.push(item);
                    }
                  }
                  if (normBatch.length > 0) onBatch(evt.provider || "worker", normBatch);
                }
              } catch (pe) {}
            }
          }
          if (buf.trim()) {
            try {
              var lastEvt = JSON.parse(buf.trim());
              if (lastEvt && Array.isArray(lastEvt.streams) && lastEvt.streams.length > 0) {
                var lastBatch = [];
                for (var lbi = 0; lbi < lastEvt.streams.length; lbi++) {
                  var lItem = normalizeWorkerStream(lastEvt.streams[lbi], collected.length + lbi);
                  if (lItem) {
                    collected.push(lItem);
                    lastBatch.push(lItem);
                  }
                }
                if (lastBatch.length > 0) onBatch(lastEvt.provider || "worker", lastBatch);
              }
            } catch (pe2) {}
          }
          if (collected.length > 0) return collected;
        }
      } catch (se) {
        try { if (reader && typeof reader.cancel === "function") reader.cancel(); } catch (ce2) {}
        // Return partial results immediately instead of stalling on a second .json fetch
        if (collected.length > 0) return collected;
      }
    }

    var jsonTimeout = canStream ? Math.max(1500, streamBudgetMs - (Date.now() - streamStart)) : 4800;
    var data = await safeJsonFetch(basePath + ".json", { timeoutMs: jsonTimeout });
    var list = data && Array.isArray(data.streams) ? data.streams : [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var mapped = normalizeWorkerStream(list[i], i);
      if (mapped) out.push(mapped);
    }
    return out;
  } catch (e) {
    return [];
  }
}

async function getStreams(tmdbId, mediaType, season, episode, options) {
  try {
    var parsed = parseInputId(tmdbId, mediaType, season, episode);
    if (!parsed.baseId) return [];

    var opts = options || {};
    var progressCb = (typeof opts.onProgress === "function")
      ? opts.onProgress
      : (typeof opts.onBatch === "function")
        ? opts.onBatch
        : (typeof globalThis !== "undefined" && typeof globalThis.onStreamsProgress === "function")
          ? globalThis.onStreamsProgress
          : null;

    var cacheKey = parsed.stremioType + ":" + parsed.baseId + ":" + (parsed.season || "") + ":" + (parsed.episode || "");
    var cached = STREAM_CACHE[cacheKey];
    if (cached && (Date.now() - cached.t) < 120000) {
      if (progressCb && cached.streams.length > 0) {
        try { progressCb({ provider: "cache", streams: cached.streams, done: true }); } catch (e) {}
      }
      return cached.streams;
    }

    var emittedUrls = {};
    var emittedList = [];
    var finished = false;
    function formatPublicStream(s) {
      return {
        name: s.name,
        title: s.title,
        url: s.url,
        quality: s.quality,
        language: s.language || "ar",
        provider: PROVIDER_ID,
        type: s.type,
        headers: safeHeaders(s.headers),
        subtitles: s.subtitles || []
      };
    }

    function emitBatch(sourceLabel, rawList) {
      if (!Array.isArray(rawList) || rawList.length === 0) return rawList;
      if (finished) return rawList;
      var fresh = [];
      for (var i = 0; i < rawList.length; i++) {
        var item = rawList[i];
        if (!item || !item.url || emittedUrls[item.url] || isJunkMedia(item.url)) continue;
        emittedUrls[item.url] = true;
        var pub = formatPublicStream(item);
        emittedList.push(pub);
        fresh.push(pub);
      }
      if (fresh.length > 0 && progressCb) {
        try {
          progressCb({ provider: sourceLabel, streams: fresh, allStreams: emittedList.slice(), done: false });
        } catch (cbErr) {}
      }
      return rawList;
    }

    function track(label, promise) {
      return Promise.resolve(promise).then(function (res) {
        return emitBatch(label, Array.isArray(res) ? res : []);
      }).catch(function () {
        return [];
      });
    }

    var tasks = [];
    var isBareNumericTmdb = /^\d+$/.test(parsed.baseId);
    var isTvdbId = /^tvdb:\d+$/i.test(parsed.baseId);
    var deferWorkerForMeta = isBareNumericTmdb || isTvdbId;
    var earlyTmdbMatch = parsed.baseId.match(/^(?:tmdb:|cinebymom_)?(\d+)$/i);
    var vixLaunchedEarly = false;
    var deadMap = getDeadProvidersMapSync();
    function isDead(id) { return Boolean(deadMap && deadMap[String(id || "").toLowerCase()]); }

    // ZERO-WATERFALL TRACK A (t = 0ms): Immediately launch highest-priority direct IDs & Worker!
    if (parsed.baseId.indexOf("cine_") === 0 && !isDead("cinemana")) {
      var cNb = parsed.baseId.slice(5).replace(/^cinemana-/, "");
      tasks.push(track("cinemana", resolveShabakaty(DEFAULT_CINEMANA_URL, "Cinemana \uD83C\uDDEE\uD83C\uDDF6", parsed, { titles: [] }, cNb)));
    } else if (parsed.baseId.indexOf("cee_") === 0 && !isDead("cee")) {
      var eNb = parsed.baseId.slice(4).replace(/^cee-/, "");
      tasks.push(track("cee", resolveShabakaty(DEFAULT_CEE_URL, "CEE \uD83C\uDDEE\uD83C\uDDF6", parsed, { titles: [] }, eNb)));
    }
    if (!deferWorkerForMeta) {
      tasks.push(track("worker", resolveFromWorker(parsed, null, progressCb ? emitBatch : null)));
    }
    if (earlyTmdbMatch && !isDead("vixsrc")) {
      vixLaunchedEarly = true;
      tasks.push(track("vixsrc", resolveVixSrc(earlyTmdbMatch[1], parsed)));
    }

    // ZERO-WATERFALL TRACK B (t = 0ms): Fetch English + Arabic TMDB metadata, query Cinemana, CEE, and Worker in parallel,
    // returning promptly once playable streams arrive (without holding results hostage for slow/blocked sources).
    tasks.push(
      resolveTmdbMetadata(parsed).then(function (metaInfo) {
        var fanout = [];
        // Tier 1 (highest priority): Cinemana, CEE queried first
        if (parsed.baseId.indexOf("cine_") !== 0 && parsed.baseId.indexOf("cee_") !== 0 && (metaInfo.imdbId || metaInfo.titles.length > 0)) {
          if (!isDead("cinemana")) {
            fanout.push(track("cinemana", resolveShabakaty(DEFAULT_CINEMANA_URL, "Cinemana \uD83C\uDDEE\uD83C\uDDF6", parsed, metaInfo, null)));
          }
          if (!isDead("cee")) {
            fanout.push(track("cee", resolveShabakaty(DEFAULT_CEE_URL, "CEE \uD83C\uDDEE\uD83C\uDDF6", parsed, metaInfo, null)));
          }
        }
        var directCmsEnabled = Boolean(getSettings().directCmsFallback);
        if (directCmsEnabled && metaInfo.titles.length > 0 && HAS_TIMERS && !isDead("myseed")) {
          fanout.push(track("myseed", resolveGenericArabicSite(MYSEED_SITE, parsed, metaInfo)));
        }
        // Tier 2: Worker (handles MySeed + all 45+ Arabic catalogs + live sites in 1 call),
        // VixSrc, and optional direct client-side Arabic CMS scrapers (off by default to avoid
        // saturating Nuvio Android QuickJS/OkHttp with ~70 concurrent requests per lookup).
        if (deferWorkerForMeta) {
          fanout.push(track("worker", resolveFromWorker(parsed, metaInfo.imdbId, progressCb ? emitBatch : null, metaInfo.tmdbId)));
        }
        if (!vixLaunchedEarly && metaInfo.tmdbId && !isDead("vixsrc")) {
          fanout.push(track("vixsrc", resolveVixSrc(metaInfo.tmdbId, parsed)));
        }
        if (directCmsEnabled && HAS_TIMERS && metaInfo.titles.length > 0) {
          if (!isDead("akwam")) fanout.push(track("akwam", resolveAkwamDirect(parsed, metaInfo)));
          for (var si = 0; si < DIRECT_CMS_SITES.length; si++) {
            var cmsId = DIRECT_CMS_SITES[si].label.toLowerCase();
            if (!isDead(cmsId)) {
              fanout.push(track(cmsId, resolveGenericArabicSite(DIRECT_CMS_SITES[si], parsed, metaInfo)));
            }
          }
        }
        return awaitAllWithSoftDeadline(fanout, {
          graceMs: 850,
          fastCount: 5,
          fastGraceMs: 250,
          hardMs: 4200
        }).then(function (fanoutResult) {
          // If Tier 1 + Worker + VixSrc returned 0 streams, run a lightweight fallback (max 8 requests)
          // on 3isk/Krmzy/Eseek/MySeed so non-Cinemana dramas still resolve quickly.
          if (!directCmsEnabled && fanoutResult.length === 0 && emittedList.length === 0 && HAS_TIMERS && metaInfo.titles.length > 0) {
            var fbTasks = [];
            for (var fbi = 0; fbi < ZERO_RESULT_FALLBACK_SITES.length; fbi++) {
              var fbSite = ZERO_RESULT_FALLBACK_SITES[fbi];
              var fbId = fbSite.label.toLowerCase();
              if (!isDead(fbId)) {
                fbTasks.push(track(fbId, resolveGenericArabicSite(fbSite, parsed, metaInfo)));
              }
            }
            if (fbTasks.length > 0) {
              return awaitAllWithSoftDeadline(fbTasks, {
                graceMs: 650,
                fastCount: 3,
                fastGraceMs: 250,
                hardMs: 3600
              }).then(function (fbRes) {
                return fanoutResult.concat(fbRes);
              });
            }
          }
          return fanoutResult;
        });
      })
    );

    // Smart top-level deadline: returns ultra-fast once playable streams arrive from EITHER Track A or Track B
    var all = await awaitAllWithSoftDeadline(tasks, {
      graceMs: 950,
      fastCount: 5,
      fastGraceMs: 250,
      hardMs: 8200
    });
    finished = true;
    function buildSortedStreams(items) {
      var seen = {};
      var deduped = [];
      for (var i = 0; i < items.length; i++) {
        var item = items[i];
        if (!item || !item.url || seen[item.url] || isJunkMedia(item.url)) continue;
        seen[item.url] = true;
        deduped.push(item);
      }
      deduped.sort(function (a, b) {
        var tierDiff = providerTierRank(b) - providerTierRank(a);
        if (tierDiff !== 0) return tierDiff;
        var qDiff = qualityRank(b.quality) - qualityRank(a.quality);
        if (qDiff !== 0) return qDiff;
        return (b._priority || 0) - (a._priority || 0);
      });
      return deduped.map(formatPublicStream);
    }

    var finalStreams = buildSortedStreams(all);

    if (finalStreams.length > 0) {
      STREAM_CACHE[cacheKey] = { t: Date.now(), streams: finalStreams };
    }
    // Silently merge any late-finishing tasks into STREAM_CACHE for instant subsequent opens
    Promise.all(tasks.map(function (tp) { return Promise.resolve(tp).catch(function () { return []; }); })).then(function (lateGroups) {
      var mergedRaw = all.slice();
      for (var lg = 0; lg < lateGroups.length; lg++) {
        if (Array.isArray(lateGroups[lg])) {
          for (var li = 0; li < lateGroups[lg].length; li++) mergedRaw.push(lateGroups[lg][li]);
        }
      }
      var enriched = buildSortedStreams(mergedRaw);
      if (enriched.length > finalStreams.length) {
        STREAM_CACHE[cacheKey] = { t: Date.now(), streams: enriched };
      }
    }).catch(function () {});
    if (progressCb) {
      try { progressCb({ provider: "done", streams: [], allStreams: finalStreams, done: true }); } catch (e2) {}
    }
    return finalStreams;
  } catch (err) {
    console.error("[" + PROVIDER_NAME + "] getStreams error: " + (err && err.message ? err.message : err));
    return [];
  }
}

function onSettings() {
  return [
    { type: "header", label: "Arabic Nuvio Settings" },
    {
      type: "text",
      key: "workerUrl",
      label: "Arabic Nuvio Worker URL",
      placeholder: DEFAULT_WORKER_URL,
      defaultValue: DEFAULT_WORKER_URL
    },
    {
      type: "toggle",
      key: "directCmsFallback",
      label: "Enable direct CMS scraping (slower on mobile/TV)",
      defaultValue: false
    }
  ];
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams, onSettings: onSettings };
}
if (typeof globalThis !== "undefined") {
  globalThis.getStreams = getStreams;
  globalThis.onSettings = onSettings;
}
