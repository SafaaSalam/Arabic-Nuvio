/**
 * Arabic Nuvio — Unified All-in-One Nuvio JS Provider
 * Repository: https://github.com/SafaaSalam/Arabic-Nuvio
 *
 * Groups all Arabic playback sources under ONE single "Arabic Nuvio" group:
 *  - Shabakaty Cinemana (🇮🇶 direct MP4 up to 4K + Arabic/English subtitles)
 *  - CEE Buzz (🇮🇶 direct MP4 + Arabic/English subtitles)
 *  - VixSrc / Cineby.mom / FlixMomo (1080p HLS multi-audio + subtitles)
 *  - Direct Arabic Web Scrapers (Akwam, RamoFlix, EgyBeest)
 *  - Arabic Nuvio Live Addon Worker (MySeed, 3isk, AlooyTv, QDrama, EgyBet,
 *    Aflaam, ShahidWbas, Krmzy, LodyNet, Anime & 40+ synced sources)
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

function fetchWithTimeout(url, options, timeoutMs) {
  var safeUrl = encodeHeaderUrl(url);
  var ms = timeoutMs || 5000;
  return new Promise(function (resolve, reject) {
    var settled = false;
    var timer = setTimeout(function () {
      if (!settled) { settled = true; reject(new Error("Timeout")); }
    }, ms);
    Promise.resolve(fetch(safeUrl, options || {})).then(function (res) {
      if (!settled) { settled = true; clearTimeout(timer); resolve(res); }
    }).catch(function (err) {
      if (!settled) { settled = true; clearTimeout(timer); reject(err); }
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
    var res = await fetchWithTimeout(url, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body
    }, opts.timeoutMs || 5000);
    if (!res || !res.ok || res.status === 0) return null;
    return await res.json();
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
    var res = await fetchWithTimeout(url, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body
    }, opts.timeoutMs || 5000);
    if (!res || !res.ok || res.status === 0) return null;
    return { text: await res.text(), url: res.url || url };
  } catch (e) {
    return null;
  }
}

// Wait for ALL sources up to maxMs; only trigger early grace finish once minSources distinct
// sources have already returned streams (prevents one fast source like VixSrc from cutting off the rest).
function settleAllSources(promises, minSources, graceMs, maxMs) {
  if (!promises || promises.length === 0) return Promise.resolve([]);
  var need = minSources || 3;
  var gMs = graceMs || 2200;
  var mMs = maxMs || 8500;
  return new Promise(function (resolve) {
    var results = new Array(promises.length);
    var settled = 0;
    var sourcesWithHits = 0;
    var done = false;
    var graceTimer = null;
    function finish() {
      if (done) return;
      done = true;
      if (graceTimer) clearTimeout(graceTimer);
      clearTimeout(hardTimer);
      var flat = [];
      for (var i = 0; i < results.length; i++) {
        if (Array.isArray(results[i])) {
          for (var j = 0; j < results[i].length; j++) flat.push(results[i][j]);
        }
      }
      resolve(flat);
    }
    var hardTimer = setTimeout(finish, mMs);
    for (var idx = 0; idx < promises.length; idx++) {
      (function (i) {
        Promise.resolve(promises[i]).then(function (val) {
          results[i] = Array.isArray(val) ? val : [];
          if (results[i].length > 0) {
            sourcesWithHits++;
            if (sourcesWithHits >= need && !graceTimer && !done) {
              graceTimer = setTimeout(finish, gMs);
            }
          }
        }).catch(function () {
          results[i] = [];
        }).finally(function () {
          settled++;
          if (settled >= promises.length) finish();
        });
      })(idx);
    }
  });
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
  if (/2160p|\b4k\b|uhd/i.test(s)) return "2160p";
  if (/1440p|\b2k\b/i.test(s)) return "1440p";
  if (/1080p|fhd/i.test(s)) return "1080p";
  if (/720p|\bhd\b/i.test(s)) return "720p";
  if (/480p|\bsd\b/i.test(s)) return "480p";
  if (/360p/i.test(s)) return "360p";
  if (/240p/i.test(s)) return "240p";
  return "HD";
}

function normalizeTitle(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, " ").trim();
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

function parseInputId(rawId, mediaType, season, episode) {
  var s = String(rawId || "").trim();
  var baseId = s;
  var sn = season != null ? parseInt(season, 10) : null;
  var ep = episode != null ? parseInt(episode, 10) : null;
  var parts = s.split(":");
  if (parts.length >= 3 && /^\d+$/.test(parts[1]) && /^\d+$/.test(parts[2])) {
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
  var out = { imdbId: null, tmdbId: null, titles: [], year: null };
  var addTitle = function (t) {
    var v = String(t || "").trim();
    if (v && out.titles.indexOf(v) === -1) out.titles.push(v);
  };
  var id = parsed.baseId;
  var epType = parsed.type === "movie" ? "movie" : "tv";
  if (/^tt\d+$/i.test(id)) {
    out.imdbId = id;
    var pair = await Promise.all([
      safeJsonFetch("https://api.themoviedb.org/3/find/" + encodeURIComponent(id) + "?api_key=" + key + "&external_source=imdb_id", { timeoutMs: 3000 }),
      safeJsonFetch("https://api.themoviedb.org/3/find/" + encodeURIComponent(id) + "?api_key=" + key + "&external_source=imdb_id&language=ar", { timeoutMs: 3000 })
    ]);
    var listEn = pair[0] && (parsed.type === "movie" ? pair[0].movie_results : pair[0].tv_results);
    var listAr = pair[1] && (parsed.type === "movie" ? pair[1].movie_results : pair[1].tv_results);
    var hit = listEn && listEn[0];
    var hitAr = listAr && listAr[0];
    if (hit) {
      out.tmdbId = String(hit.id);
      addTitle(hit.title || hit.name);
      addTitle(hit.original_title || hit.original_name);
      var rd = hit.release_date || hit.first_air_date || "";
      var ym = rd.match(/^(\d{4})/);
      if (ym) out.year = ym[1];
    }
    if (hitAr) {
      if (!out.tmdbId && hitAr.id) out.tmdbId = String(hitAr.id);
      addTitle(hitAr.title || hitAr.name);
    }
    return out;
  }
  var tmdbM = id.match(/^(?:tmdb:|cinebymom_)?(\d+)$/i);
  if (tmdbM) {
    out.tmdbId = tmdbM[1];
    var detPair = await Promise.all([
      safeJsonFetch("https://api.themoviedb.org/3/" + epType + "/" + out.tmdbId + "?api_key=" + key + "&append_to_response=external_ids", { timeoutMs: 3000 }),
      safeJsonFetch("https://api.themoviedb.org/3/" + epType + "/" + out.tmdbId + "?api_key=" + key + "&language=ar", { timeoutMs: 3000 })
    ]);
    var det = detPair[0];
    var detAr = detPair[1];
    if (det) {
      if (det.external_ids && det.external_ids.imdb_id) out.imdbId = det.external_ids.imdb_id;
      else if (det.imdb_id) out.imdbId = det.imdb_id;
      addTitle(det.title || det.name);
      addTitle(det.original_title || det.original_name);
      var rd2 = det.release_date || det.first_air_date || "";
      var ym2 = rd2.match(/^(\d{4})/);
      if (ym2) out.year = ym2[1];
    }
    if (detAr) {
      addTitle(detAr.title || detAr.name);
    }
  }
  return out;
}

function getScore(candidateTitle, query) {
  var tl = normalizeTitle(candidateTitle);
  var ql = normalizeTitle(query);
  if (!tl || !ql) return 0;
  if (tl === ql) return 100;
  if (tl.indexOf(ql) === 0) return 80;
  if (tl.indexOf(ql) !== -1 || ql.indexOf(tl) !== -1) return 65;
  var tokens = ql.split(/\s+/).filter(function (w) { return w.length >= 2; });
  var hits = 0;
  for (var i = 0; i < tokens.length; i++) {
    if (tl.indexOf(tokens[i]) !== -1) hits++;
  }
  if (hits === 0) return 0;
  return 40 + hits * 8;
}

// Direct Shabakaty Cinemana / CEE resolver (works on Iraqi local IP with multi-quality MP4 + Arabic subs)
async function resolveShabakaty(baseUrl, sourceLabel, parsed, metaInfo, directNb) {
  try {
    var apiV2 = baseUrl.replace(/\/+$/, "") + "/api/android";
    var nb = directNb || null;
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
      var searchRes = await Promise.all(queries.map(function (q) {
        var enc = encodeURIComponent(q);
        return safeJsonFetch(
          apiV2 + "/AdvancedSearch?level=0&videoTitle=" + enc + "&staffTitle=" + enc + "&year=1900," + curYear + "&page=0&type=" + kindFilter + "&itemsPerPage=12",
          { headers: { Referer: baseUrl + "/" }, timeoutMs: 3600 }
        ).then(function (list) { return { query: q, list: list }; });
      }));

      var picked = null;
      var bestScore = -999;
      for (var si = 0; si < searchRes.length; si++) {
        var qStr = searchRes[si].query;
        var list = searchRes[si].list;
        if (!Array.isArray(list)) continue;
        for (var li = 0; li < list.length; li++) {
          var it = list[li];
          if (!it || !it.nb) continue;
          var itKind = parseInt(it.kind, 10);
          if (itKind && itKind !== expectedKind) continue;
          if (metaInfo.imdbId && String(it.imdbUrlRef || "").toLowerCase().indexOf(metaInfo.imdbId.toLowerCase()) !== -1) {
            picked = it;
            bestScore = 999;
            break;
          }
          var sc = Math.max(getScore(it.en_title, qStr), getScore(it.ar_title, qStr), getScore(it.other_title, qStr));
          if (sc > 0 && metaInfo.year && it.year) {
            var diff = Math.abs(parseInt(it.year, 10) - parseInt(metaInfo.year, 10));
            if (diff === 0) sc += 25;
            else if (diff === 1) sc += 10;
            else if (diff > 2) sc -= 25;
          }
          if (sc > bestScore) { bestScore = sc; picked = it; }
        }
        if (bestScore === 999) break;
      }
      if (!picked || !picked.nb || bestScore < 55) return [];
      nb = String(picked.nb);
    }

    var videoNb = nb;
    if (parsed.type !== "movie" && parsed.episode != null) {
      var eps = await safeJsonFetch(apiV2 + "/videoSeason/id/" + encodeURIComponent(nb), { headers: { Referer: baseUrl + "/" }, timeoutMs: 3200 });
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
      safeJsonFetch(apiV2 + "/transcoddedFiles/id/" + encodeURIComponent(videoNb), { headers: { Referer: baseUrl + "/" }, timeoutMs: 3500 }),
      safeJsonFetch(apiV2 + "/translationFiles/id/" + encodeURIComponent(videoNb), { headers: { Referer: baseUrl + "/" }, timeoutMs: 2600 })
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
        _priority: 100
      });
    }
    return out;
  } catch (e) {
    return [];
  }
}

// Direct VixSrc resolver (1080p HLS, multi-audio + Arabic/English subtitles)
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
      title: "VixSrc \u2022 1080p (HLS, multi-audio + subtitles)",
      url: master,
      quality: "1080p",
      language: "ar",
      provider: PROVIDER_ID,
      type: "hls",
      headers: safeHeaders({ "User-Agent": USER_AGENT, "Referer": base + "/", "Origin": base }),
      subtitles: [],
      _priority: 90
    }];
  } catch (e) {
    return [];
  }
}

// Direct RamoFlix resolver (fast WordPress search -> Servers object -> embed -> HLS/MP4)
async function resolveRamoFlixDirect(parsed, metaInfo) {
  try {
    if (!metaInfo.titles || metaInfo.titles.length === 0) return [];
    var base = "https://ramoflix.org";
    var q = metaInfo.titles[0];
    var sr = await safeTextFetch(base + "/?s=" + encodeURIComponent(q), { headers: { Referer: base + "/" }, timeoutMs: 3600 });
    if (!sr || !sr.text) return [];
    var linkRe = /<a\b[^>]*?href=["'](https?:\/\/[^"']*ramoflix[^"']+\/)["'][^>]*>([\s\S]*?)<\/a>/gi;
    var target = null;
    var bestSc = 0;
    var m;
    while ((m = linkRe.exec(sr.text)) !== null) {
      var u = m[1];
      if (/\/(?:category|tag|genre|page|wp-|author)\//i.test(u)) continue;
      var txt = m[2].replace(/<[^>]+>/g, " ").trim();
      var sc = Math.max(getScore(txt, q), getScore(decodeURIComponent(u), q));
      if (sc > bestSc) { bestSc = sc; target = u; }
    }
    if (!target || bestSc < 60) return [];
    var pr = await safeTextFetch(target, { headers: { Referer: base + "/" }, timeoutMs: 3800 });
    if (!pr || !pr.text) return [];
    var embeds = [];
    var srvM = pr.text.match(/var\s+Servers\s*=\s*(\{[\s\S]*?\});/i);
    if (srvM) {
      try {
        var obj = JSON.parse(srvM[1]);
        for (var k in obj) {
          if (obj[k] && /^https?:\/\//i.test(obj[k])) embeds.push({ label: k, url: obj[k] });
        }
      } catch (e) {}
    }
    var ifrRe = /<iframe[^>]*src=["'](https?:\/\/[^"']+)["']/gi;
    var im;
    while ((im = ifrRe.exec(pr.text)) !== null && embeds.length < 4) {
      if (!/youtube|google|facebook|twitter|ads/i.test(im[1])) embeds.push({ label: "Server", url: im[1] });
    }
    var out = [];
    var resolved = await Promise.all(embeds.slice(0, 3).map(function (emb) {
      return safeTextFetch(emb.url, { headers: { Referer: target }, timeoutMs: 3200 }).then(function (er) {
        if (!er || !er.text) return [];
        var media = er.text.match(/https?:\/\/[^"'\\\s<>]+?\.(?:m3u8|mp4)(?:\?[^"'\\\s<>]*)?/gi) || [];
        var list = [];
        for (var mi = 0; mi < media.length && list.length < 2; mi++) {
          var mu = media[mi].replace(/\\\//g, "/");
          if (/trailer|promo|sample|ads|v\.mp4/i.test(mu)) continue;
          var qLbl = detectQuality(mu);
          var isHls = mu.toLowerCase().indexOf(".m3u8") !== -1;
          var refOrigin = "";
          try { refOrigin = new URL(emb.url).origin; } catch (e) {}
          list.push({
            name: "RamoFlix " + qLbl,
            title: "RamoFlix \u2022 " + emb.label + " (" + (isHls ? "HLS" : "MP4") + ")",
            url: mu,
            quality: qLbl,
            language: "ar",
            provider: PROVIDER_ID,
            type: isHls ? "hls" : "mp4",
            headers: safeHeaders(Object.assign({ "User-Agent": USER_AGENT, "Referer": emb.url }, refOrigin ? { "Origin": refOrigin } : {})),
            subtitles: [],
            _priority: 82
          });
        }
        return list;
      });
    }));
    for (var ri = 0; ri < resolved.length; ri++) {
      for (var rj = 0; rj < resolved[ri].length; rj++) out.push(resolved[ri][rj]);
    }
    return out;
  } catch (e) {
    return [];
  }
}

// Direct Akwam resolver (fast search -> movie/episode -> direct MP4/HLS)
async function resolveAkwamDirect(parsed, metaInfo) {
  try {
    if (!metaInfo.titles || metaInfo.titles.length === 0) return [];
    var domains = ["https://akwam.ss", "https://akwam.live", "https://ak.sv"];
    var q = metaInfo.titles[0];
    var sr = null;
    var base = domains[0];
    for (var di = 0; di < domains.length; di++) {
      sr = await safeTextFetch(domains[di] + "/search?q=" + encodeURIComponent(q), { headers: { Referer: domains[di] + "/" }, timeoutMs: 2800 });
      if (sr && sr.text) { base = domains[di]; break; }
    }
    if (!sr || !sr.text) return [];
    var wantPath = parsed.type === "movie" ? "/movie/" : "/series/";
    var linkRe = /<a\b[^>]*?href=["'](https?:\/\/[^"']+\/(?:movie|series)\/\d+\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    var target = null;
    var bestSc = 0;
    var m;
    while ((m = linkRe.exec(sr.text)) !== null) {
      if (m[1].indexOf(wantPath) === -1) continue;
      var txt = m[2].replace(/<[^>]+>/g, " ").trim();
      var sc = Math.max(getScore(txt, q), getScore(decodeURIComponent(m[1]), q));
      if (sc > bestSc) { bestSc = sc; target = m[1]; }
    }
    if (!target || bestSc < 55) return [];
    var pr = await safeTextFetch(target, { headers: { Referer: base + "/" }, timeoutMs: 3400 });
    if (!pr || !pr.text) return [];
    var watchUrl = target;
    if (parsed.type !== "movie" && parsed.episode != null) {
      var epRe = new RegExp('<a\\b[^>]*?href=["\']([^"\']*\\/episode\\/\\d+\\/[^"\']+)["\'][^>]*>[\\s\\S]*?(?:الحلقة|حلقة|ep(?:isode)?)\\s*0*' + parsed.episode + '(?!\\d)', "i");
      var em = pr.text.match(epRe);
      if (em && em[1]) {
        watchUrl = absUrl(em[1], base);
        pr = await safeTextFetch(watchUrl, { headers: { Referer: target }, timeoutMs: 3400 });
        if (!pr || !pr.text) return [];
      }
    }
    var watchLinks = [];
    var wlRe = /href=["'](https?:\/\/[^"']*\/(?:watch|link)\/\d+[^"']*)["']/gi;
    var wm;
    while ((wm = wlRe.exec(pr.text)) !== null && watchLinks.length < 3) {
      if (watchLinks.indexOf(wm[1]) === -1) watchLinks.push(wm[1]);
    }
    var out = [];
    var pages = await Promise.all(watchLinks.map(function (wl) {
      return safeTextFetch(wl, { headers: { Referer: watchUrl }, timeoutMs: 3200 });
    }));
    for (var pi = 0; pi < pages.length; pi++) {
      var pg = pages[pi];
      if (!pg || !pg.text) continue;
      var media = pg.text.match(/https?:\/\/[^"'\\\s<>]+?\.(?:mp4|m3u8)(?:\?[^"'\\\s<>]*)?/gi) || [];
      for (var mi = 0; mi < media.length; mi++) {
        var mu = media[mi].replace(/\\\//g, "/");
        if (/trailer|promo|sample|ads|v\.mp4/i.test(mu)) continue;
        var qLbl = detectQuality(mu);
        var isHls = mu.toLowerCase().indexOf(".m3u8") !== -1;
        out.push({
          name: "Akwam " + qLbl,
          title: "Akwam \u2022 " + qLbl + " (" + (isHls ? "HLS" : "MP4") + ")",
          url: mu,
          quality: qLbl,
          language: "ar",
          provider: PROVIDER_ID,
          type: isHls ? "hls" : "mp4",
          headers: safeHeaders({ "User-Agent": USER_AGENT, "Referer": pg.url || base + "/" }),
          subtitles: [],
          _priority: 85
        });
      }
    }
    return out;
  } catch (e) {
    return [];
  }
}

// Arabic Nuvio Live Addon Worker — resolves MySeed, Akwam, 3isk, EgyBeest, AlooyTv, QDrama,
// RamoFlix, FlixMomo, EgyBet, Aflaam, ShahidWbas, Krmzy, LodyNet & cross-source fallbacks in one call
async function resolveFromWorker(parsed, metaInfo) {
  try {
    var workerBase = getWorkerBase();
    var targetId = parsed.rawId;
    if (/^\d+$/.test(parsed.baseId)) {
      var idHead = metaInfo.imdbId || ("tmdb:" + parsed.baseId);
      targetId = parsed.type === "movie" ? idHead : (idHead + ":" + (parsed.season || 1) + ":" + (parsed.episode || 1));
    } else if (parsed.type !== "movie" && parsed.episode != null && targetId.indexOf(":") === -1 && !/_s\d+e\d+$/i.test(targetId)) {
      targetId = parsed.baseId + ":" + (parsed.season || 1) + ":" + parsed.episode;
    }
    var data = await safeJsonFetch(
      workerBase + "/stream/" + parsed.stremioType + "/" + encodeURIComponent(targetId) + ".json",
      { timeoutMs: 7500 }
    );
    var list = data && Array.isArray(data.streams) ? data.streams : [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var st = list[i];
      if (!st || !st.url) continue;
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
            id: sub.id || ("worker-sub-" + si),
            url: sub.url,
            lang: sub.lang || sub.language || "ar",
            language: sub.lang || sub.language || "ar"
          });
        }
      }
      out.push({
        name: cleanName,
        title: cleanTitle,
        url: String(st.url),
        quality: q,
        language: "ar",
        provider: PROVIDER_ID,
        type: isHls ? "hls" : "mp4",
        headers: safeHeaders(Object.assign({ "User-Agent": USER_AGENT }, reqHdrs)),
        subtitles: subs,
        _priority: 80
      });
    }
    return out;
  } catch (e) {
    return [];
  }
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    var parsed = parseInputId(tmdbId, mediaType, season, episode);
    if (!parsed.baseId) return [];

    var cacheKey = parsed.stremioType + ":" + parsed.baseId + ":" + (parsed.season || "") + ":" + (parsed.episode || "");
    var cached = STREAM_CACHE[cacheKey];
    if (cached && (Date.now() - cached.t) < 120000) return cached.streams;

    var metaInfo = await resolveTmdbMetadata(parsed);
    var tasks = [];

    // 1. Direct Iraqi Local-IP sources (Cinemana + CEE)
    if (parsed.baseId.indexOf("cine_") === 0) {
      var cNb = parsed.baseId.slice(5).replace(/^cinemana-/, "");
      tasks.push(resolveShabakaty(DEFAULT_CINEMANA_URL, "Cinemana \uD83C\uDDEE\uD83C\uDDF6", parsed, metaInfo, cNb));
    } else if (parsed.baseId.indexOf("cee_") === 0) {
      var eNb = parsed.baseId.slice(4).replace(/^cee-/, "");
      tasks.push(resolveShabakaty(DEFAULT_CEE_URL, "CEE \uD83C\uDDEE\uD83C\uDDF6", parsed, metaInfo, eNb));
    } else if (metaInfo.imdbId || metaInfo.titles.length > 0) {
      tasks.push(resolveShabakaty(DEFAULT_CINEMANA_URL, "Cinemana \uD83C\uDDEE\uD83C\uDDF6", parsed, metaInfo, null));
      tasks.push(resolveShabakaty(DEFAULT_CEE_URL, "CEE \uD83C\uDDEE\uD83C\uDDF6", parsed, metaInfo, null));
    }

    // 2. Direct VixSrc (1080p HLS multi-audio + subtitles)
    if (metaInfo.tmdbId) {
      tasks.push(resolveVixSrc(metaInfo.tmdbId, parsed));
    }

    // 3. Direct Arabic web scrapers (Akwam + RamoFlix)
    if (metaInfo.titles.length > 0) {
      tasks.push(resolveAkwamDirect(parsed, metaInfo));
      tasks.push(resolveRamoFlixDirect(parsed, metaInfo));
    }

    // 4. Unified Arabic Nuvio Worker (40+ synced Arabic catalogs + cross-source fallbacks)
    tasks.push(resolveFromWorker(parsed, metaInfo));

    var all = await settleAllSources(tasks, 3, 2200, 8500);
    var seen = {};
    var deduped = [];
    for (var i = 0; i < all.length; i++) {
      var item = all[i];
      if (!item || !item.url || seen[item.url]) continue;
      seen[item.url] = true;
      deduped.push(item);
    }

    deduped.sort(function (a, b) {
      var qDiff = qualityRank(b.quality) - qualityRank(a.quality);
      if (qDiff !== 0) return qDiff;
      return (b._priority || 0) - (a._priority || 0);
    });

    var finalStreams = deduped.map(function (s) {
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
    });

    if (finalStreams.length > 0) {
      STREAM_CACHE[cacheKey] = { t: Date.now(), streams: finalStreams };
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
