/**
 * Bristege | برستيج - Nuvio JS Provider
 * Repository: https://github.com/SafaaSalam/Arabic-Nuvio
 *
 * Compatible with:
 * - NuvioTV (QuickJS 1.0.5)
 * - NuvioMobile (QuickJS 1.0.15)
 */

var DEFAULT_MAIN_URL = "https://brsteej.space";
var FALLBACK_URLS = ["https://brsteej.space", "https://brstej.cam", "https://hd1.brstej.com"];
var DOMAIN_CACHE = null;
var DOMAIN_PROBED = false;
var DEFAULT_TMDB_API_KEY = "8265bd1679663a7ea12ac168da84d2e8";
var PROVIDER_NAME = "Bristege | \u0628\u0631\u0633\u062a\u064a\u062c";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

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

function decodeIdSlug(slug) {
  var pct = String(slug).replace(/~([0-9a-fA-F]{2})/g, "%$1");
  try { return decodeURIComponent(pct); } catch (e) { return pct; }
}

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
  var ms = timeoutMs || 4500;
  return new Promise(function (resolve, reject) {
    var settled = false;
    var timer = setTimeout(function () { if (!settled) { settled = true; reject(new Error("Timeout")); } }, ms);
    Promise.resolve(fetch(url, options)).then(function (res) {
      if (!settled) { settled = true; clearTimeout(timer); resolve(res); }
    }).catch(function (err) {
      if (!settled) { settled = true; clearTimeout(timer); reject(err); }
    });
  });
}

async function safeTextFetch(url, options) {
  try {
    var opts = options || {};
    var headers = safeHeaders(Object.assign({
      "User-Agent": USER_AGENT,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "ar,en-US;q=0.9,en;q=0.8"
    }, opts.headers || {}));
    var res = await fetchWithTimeout(encodeHeaderUrl(url), {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body
    }, opts.timeoutMs || 4500);
    if (!res || !res.ok || res.status === 0) return null;
    var text = await res.text();
    return { text: text, url: res.url || url };
  } catch (e) {
    return null;
  }
}

async function safeJsonFetch(url) {
  try {
    var res = await fetchWithTimeout(encodeHeaderUrl(url), {
      method: "GET",
      headers: safeHeaders({ "User-Agent": USER_AGENT, "Accept": "application/json" })
    }, 4500);
    if (!res || !res.ok || res.status === 0) return null;
    return await res.json();
  } catch (e) {
    return null;
  }
}

function candidateUrls() {
  var list = [DEFAULT_MAIN_URL];
  for (var i = 0; i < FALLBACK_URLS.length; i++) {
    if (FALLBACK_URLS[i] && list.indexOf(FALLBACK_URLS[i]) === -1) list.push(FALLBACK_URLS[i]);
  }
  return list;
}

async function resolveMainUrl() {
  var s = getSettings();
  if (s.domain && String(s.domain).trim()) return String(s.domain).trim().replace(/\/+$/, "");
  if (DOMAIN_CACHE) return DOMAIN_CACHE;
  if (DOMAIN_PROBED) return DEFAULT_MAIN_URL.replace(/\/+$/, "");
  DOMAIN_PROBED = true;
  if (typeof fetch !== "function") return DEFAULT_MAIN_URL.replace(/\/+$/, "");
  var candidates = candidateUrls();
  var picked = await new Promise(function (resolve) {
    var fallback = null, settled = 0, done = false;
    var timer = setTimeout(function () { if (!done) { done = true; resolve(fallback || DEFAULT_MAIN_URL); } }, 1800);
    for (var i = 0; i < candidates.length; i++) {
      (function (c) {
        fetchWithTimeout(c, { method: "HEAD", headers: safeHeaders({ "User-Agent": USER_AGENT }) }, 1600)
          .then(function (res) {
            if (!res || res.status >= 500 || res.status === 404) return;
            if (res.status >= 200 && res.status < 400 && !done) {
              done = true;
              clearTimeout(timer);
              resolve(res.url ? String(res.url).replace(/^(https?:\/\/[^/?#]+).*$/i, "$1") : c);
            } else if (!fallback) {
              fallback = c;
            }
          })
          .catch(function () {})
          .finally(function () {
            settled++;
            if (settled >= candidates.length && !done) { done = true; clearTimeout(timer); resolve(fallback || DEFAULT_MAIN_URL); }
          });
      })(candidates[i]);
    }
  });
  DOMAIN_CACHE = String(picked || DEFAULT_MAIN_URL).replace(/\/+$/, "");
  return DOMAIN_CACHE;
}

function absUrl(href, base) {
  if (!href) return "";
  var h = String(href).trim();
  if (!h || h.indexOf("javascript:") === 0 || h.charAt(0) === "#") return "";
  if (/^https?:\/\//i.test(h)) return h;
  if (h.indexOf("//") === 0) return "https:" + h;
  var b = String(base || DEFAULT_MAIN_URL).replace(/\/+$/, "");
  var m = b.match(/^(https?:\/\/[^/?#]+)/i);
  var origin = m ? m[1] : DEFAULT_MAIN_URL;
  if (h.charAt(0) === "/") return origin + h;
  return origin + "/" + h.replace(/^\.\//, "");
}

function stripTags(s) {
  return String(s || "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, " ").trim();
}

function unpackDeanEdwards(packed) {
  var m = String(packed || "").match(/eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,\s*[dr]\s*\)\s*\{[\s\S]*?\}\s*\(\s*(['"])([\s\S]*?)\1\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])([\s\S]*?)\5\.split\(['"]\|['"]\)/i);
  if (!m) return "";
  var p = m[2];
  var a = parseInt(m[3], 10);
  var c = parseInt(m[4], 10);
  var k = m[6].split("|");
  if (!a || !c || !k.length) return "";
  var digits = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  function toBase(n, base) {
    if (n < base) return digits.charAt(n) || "";
    return toBase(Math.floor(n / base), base) + (digits.charAt(n % base) || "");
  }
  p = p.replace(/\\x([0-9a-fA-F]{2})/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); });
  var dict = {};
  for (var i = 0; i < c; i++) {
    var key = toBase(i, a);
    dict[key] = (i < k.length && k[i]) ? k[i] : key;
  }
  return p.replace(/\b[0-9a-zA-Z]+\b/g, function (w) {
    return Object.prototype.hasOwnProperty.call(dict, w) ? dict[w] : w;
  });
}

function detectQuality(url, ctx) {
  var hay = (String(ctx || "") + " " + String(url || "")).toLowerCase();
  if (/2160p|4k/.test(hay)) return "2160p";
  if (/1080p|fhd/.test(hay)) return "1080p";
  if (/720p|\bhd\b/.test(hay)) return "720p";
  if (/480p|\bsd\b/.test(hay)) return "480p";
  if (/360p/.test(hay)) return "360p";
  return "720p";
}

function extractMediaFromText(text, refUrl, serverLabel) {
  var out = [];
  var seen = {};
  function add(u, ctx) {
    var clean = String(u || "").replace(/\\\//g, "/").split(/&quot;|&#34;|&#x22;/i)[0].trim();
    if (!clean || !/^https?:\/\//i.test(clean) || seen[clean]) return;
    if (/\.(?:jpg|jpeg|png|webp|gif|svg|css|js|vtt|srt)(?:[?#]|$)/i.test(clean)) return;
    if (/\/(?:ads?|preroll|trailer|teaser|sample)\b|videoPreview|okcdn\.ru/i.test(clean)) return;
    seen[clean] = true;
    var isHls = clean.toLowerCase().indexOf(".m3u8") !== -1;
    var q = detectQuality(clean, ctx);
    out.push({
      name: PROVIDER_NAME + " - " + q,
      title: "Bristege \u2022 " + (serverLabel || "Server") + " (" + (isHls ? "HLS" : "MP4") + ")",
      url: clean,
      quality: q,
      language: "ar",
      provider: "bristege",
      type: isHls ? "hls" : "mp4",
      headers: safeHeaders({
        "User-Agent": USER_AGENT,
        "Referer": refUrl
      }),
      subtitles: []
    });
  }

  var srcRe = /<(?:source|video)[^>]*src=["']([^"']+\.(?:m3u8|mp4)[^"']*)["'][^>]*>/gi;
  var sm;
  while ((sm = srcRe.exec(text)) !== null) {
    add(sm[1], sm[0]);
  }

  var fileRe = /\{[^{}]*file\s*:\s*["']([^"']+\.(?:m3u8|mp4)[^"']*)["']([^{}]*)\}/gi;
  var fm;
  while ((fm = fileRe.exec(text)) !== null) {
    add(fm[1], fm[2]);
  }

  var directRe = /https?:\/\/[^\s"'<>\\]+\/[^\s"'<>\\]*\.(?:m3u8|mp4)[^\s"'<>\\]*/gi;
  var dm;
  while ((dm = directRe.exec(text)) !== null) {
    add(dm[0], "");
  }

  var evalRe = /eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,\s*[dr]\s*\)[\s\S]*?\.split\(['"]\|['"]\)[^)]*\)\s*\)/gi;
  var em;
  while ((em = evalRe.exec(text)) !== null) {
    var unpacked = unpackDeanEdwards(em[0]);
    if (!unpacked) continue;
    var um;
    var uRe = /https?:\/\/[^\s"'<>\\]+\/[^\s"'<>\\]*\.(?:m3u8|mp4)[^\s"'<>\\]*/gi;
    while ((um = uRe.exec(unpacked)) !== null) {
      add(um[0], unpacked.slice(Math.max(0, um.index - 40), um.index + um[0].length + 40));
    }
  }

  return out;
}

async function resolveTargetInfo(rawId, mediaType) {
  var idStr = String(rawId || "").trim();
  if (idStr.indexOf("bristege_") === 0 || idStr.indexOf("brstej_") === 0) {
    var prefixLen = idStr.indexOf("bristege_") === 0 ? 9 : 7;
    var slug = decodeIdSlug(idStr.slice(prefixLen).split(":")[0].replace(/__/g, "/"));
    return { customSlug: slug, titles: [] };
  }
  var normalizedType = (String(mediaType || "movie").toLowerCase() === "movie") ? "movie" : "tv";
  var tmdbKey = getTmdbKey();
  var cleanId = idStr.replace(/^(?:tmdb:|movie:|series:|tv:)/i, "").split(":")[0].trim();
  var tmdbId = null;

  if (/^tt\d+$/i.test(cleanId)) {
    var findData = await safeJsonFetch("https://api.themoviedb.org/3/find/" + cleanId + "?api_key=" + tmdbKey + "&external_source=imdb_id");
    if (findData) {
      var list = (normalizedType === "movie")
        ? (findData.movie_results && findData.movie_results.length ? findData.movie_results : findData.tv_results)
        : (findData.tv_results && findData.tv_results.length ? findData.tv_results : findData.movie_results);
      if (list && list.length > 0) tmdbId = String(list[0].id);
    }
  } else if (/^\d+$/.test(cleanId)) {
    tmdbId = cleanId;
  }

  if (!tmdbId) return { titles: [] };

  var details = await safeJsonFetch("https://api.themoviedb.org/3/" + normalizedType + "/" + tmdbId + "?api_key=" + tmdbKey + "&append_to_response=translations");
  if (!details) return { titles: [] };

  var titles = [];
  if (details.translations && Array.isArray(details.translations.translations)) {
    for (var i = 0; i < details.translations.translations.length; i++) {
      var tr = details.translations.translations[i];
      if (tr && tr.iso_639_1 === "ar" && tr.data) {
        var t = tr.data.title || tr.data.name;
        if (t && String(t).trim() && titles.indexOf(String(t).trim()) === -1) titles.push(String(t).trim());
      }
    }
  }
  var en = details.title || details.name;
  var orig = details.original_title || details.original_name;
  if (en && titles.indexOf(en) === -1) titles.push(en);
  if (orig && titles.indexOf(orig) === -1) titles.push(orig);
  return { titles: titles };
}

function parseSearchResults(html, domain) {
  var results = [];
  var seen = {};
  var re = /<a[^>]*href=["']([^"']*\/(?:series|episode|watch|movie)\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  var m;
  while ((m = re.exec(html)) !== null) {
    var href = absUrl(m[1], domain);
    if (!href || seen[href] || href.indexOf("modal-login") !== -1) continue;
    var titleM = m[0].match(/title=["']([^"']+)["']/i);
    var text = stripTags(titleM ? titleM[1] : m[2]);
    if (!text) continue;
    seen[href] = true;
    results.push({ url: href, title: text });
  }
  return results;
}

function scoreMatch(title, query) {
  var t = String(title || "").toLowerCase().trim();
  var q = String(query || "").toLowerCase().trim();
  if (!t || !q) return 0;
  if (t === q) return 200;
  var score = 0;
  if (t.indexOf(q) !== -1) score += 100;
  var words = q.split(/\s+/).filter(function (w) { return w.length >= 2; });
  for (var i = 0; i < words.length; i++) {
    if (t.indexOf(words[i]) !== -1) score += 15;
  }
  return score;
}

function extractEpisodeUrl(html, domain, targetSeason, targetEp) {
  var epList = [];
  var seasonBlocks = html.split(/(?=<section[^>]*class=["'][^"']*pds-season[^"']*["'])/i);
  var blocks = seasonBlocks.length > 1 ? seasonBlocks : [html];

  for (var bi = 0; bi < blocks.length; bi++) {
    var block = blocks[bi];
    var sNum = 1;
    if (seasonBlocks.length > 1) {
      if (!/^<section[^>]*pds-season/i.test(block)) continue;
      var sm = block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
      var sIdM = block.match(/pds-season-(\d+)/i);
      var sTxt = sm ? stripTags(sm[1]) : "";
      var sNumM = sTxt.match(/(\d+)/);
      sNum = sNumM ? parseInt(sNumM[1], 10) : (sIdM ? parseInt(sIdM[1], 10) : (bi));
    }
    var epRe = /<a[^>]*href=["']([^"']*\/episode\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    var em;
    while ((em = epRe.exec(block)) !== null) {
      var epUrl = absUrl(em[1], domain);
      var tM = em[0].match(/title=["']([^"']+)["']/i);
      var epTitle = stripTags(tM ? tM[1] : em[2]);
      var numM = epTitle.match(/(?:الحلقة|حلقة|Episode)\s*:?\s*(\d+)/i) || epTitle.match(/(\d+)/);
      var epNum = numM ? parseInt(numM[1], 10) : null;
      if (epUrl) epList.push({ url: epUrl, season: sNum, ep: epNum, title: epTitle });
    }
  }

  if (epList.length === 0) return null;
  if (targetSeason != null) {
    for (var i = 0; i < epList.length; i++) {
      if (epList[i].season === targetSeason && epList[i].ep === targetEp) return epList[i].url;
    }
  }
  for (var j = 0; j < epList.length; j++) {
    if (epList[j].ep === targetEp) return epList[j].url;
  }
  return epList[0].url;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    var idParts = String(tmdbId || "").split(":");
    if (idParts.length >= 3) {
      if (season == null && /^\d+$/.test(idParts[1])) season = parseInt(idParts[1], 10);
      if (episode == null && /^\d+$/.test(idParts[2])) episode = parseInt(idParts[2], 10);
      tmdbId = idParts[0];
    }
    var boot = await Promise.all([
      resolveMainUrl(),
      resolveTargetInfo(tmdbId, mediaType)
    ]);
    var domain = boot[0];
    var targetInfo = boot[1];
    var targetUrl = null;

    if (targetInfo.customSlug) {
      targetUrl = absUrl(targetInfo.customSlug, domain);
    } else if (targetInfo.titles && targetInfo.titles.length > 0) {
      var searchHits = await Promise.all(targetInfo.titles.slice(0, 3).map(function (q) {
        var searchUrl = domain + "/search.php?keywords=" + encodeURIComponent(q);
        return safeTextFetch(searchUrl, { headers: safeHeaders({ Referer: domain + "/" }), timeoutMs: 3500 })
          .then(function (sRes) {
            if (!sRes || !sRes.text) return null;
            var items = parseSearchResults(sRes.text, domain);
            var best = null;
            var bestScore = -1;
            for (var i = 0; i < items.length; i++) {
              var sc = scoreMatch(items[i].title, q);
              if (items[i].url.indexOf("/series/") !== -1 && String(mediaType || "").toLowerCase() !== "movie") sc += 25;
              if (sc > bestScore) { bestScore = sc; best = items[i]; }
            }
            return (best && bestScore >= 15) ? { url: best.url, score: bestScore } : null;
          });
      }));
      var topHit = null;
      for (var hi = 0; hi < searchHits.length; hi++) {
        if (searchHits[hi] && (!topHit || searchHits[hi].score > topHit.score)) topHit = searchHits[hi];
      }
      if (topHit) targetUrl = topHit.url;
    }

    if (!targetUrl) return [];

    var pageRes = await safeTextFetch(targetUrl, { headers: safeHeaders({ Referer: domain + "/" }), timeoutMs: 4500 });
    if (!pageRes || !pageRes.text) return [];
    var pageHtml = pageRes.text;
    var pageUrl = pageRes.url || targetUrl;

    if (pageUrl.indexOf("/series/") !== -1 || pageHtml.indexOf("pds-season") !== -1) {
      var tEp = episode != null ? parseInt(episode, 10) : 1;
      var tSeason = season != null ? parseInt(season, 10) : null;
      var epUrl = extractEpisodeUrl(pageHtml, domain, tSeason, tEp);
      if (epUrl) {
        var epRes = await safeTextFetch(epUrl, { headers: safeHeaders({ Referer: pageUrl }), timeoutMs: 4500 });
        if (epRes && epRes.text) {
          pageHtml = epRes.text;
          pageUrl = epRes.url || epUrl;
        }
      }
    }

    // Follow a.xtgo -> /play.php?vid=... if present
    var xtgoM = pageHtml.match(/<a[^>]*class=["'][^"']*xtgo[^"']*["'][^>]*href=["']([^"']+)["']/i)
      || pageHtml.match(/<a[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*xtgo[^"']*["']/i);
    if (xtgoM && xtgoM[1]) {
      var playUrl = absUrl(xtgoM[1], pageUrl);
      if (playUrl && playUrl !== pageUrl) {
        var playRes = await safeTextFetch(playUrl, { headers: safeHeaders({ Referer: pageUrl }), timeoutMs: 4500 });
        if (playRes && playRes.text) {
          pageHtml = playRes.text;
          pageUrl = playRes.url || playUrl;
        }
      }
    }

    // Collect watchButtons + Playerholder iframe
    var embeds = [];
    var seenEmbed = {};
    var btnRe = /<button[^>]*class=["'][^"']*watch[Bb]utton[^"']*["'][^>]*>([\s\S]*?)<\/button>/gi;
    var bm;
    while ((bm = btnRe.exec(pageHtml)) !== null) {
      var tag = bm[0];
      var eM = tag.match(/data-embed(?:-url)?=["']([^"']+)["']/i);
      if (!eM || !eM[1]) continue;
      var eUrl = absUrl(eM[1], pageUrl);
      if (!eUrl || seenEmbed[eUrl]) continue;
      seenEmbed[eUrl] = true;
      var label = stripTags(bm[1]) || ("Server " + (embeds.length + 1));
      embeds.push({ url: eUrl, label: label });
    }

    var iframeRe = /<div[^>]*id=["']Playerholder["'][\s\S]*?<iframe[^>]*src=["']([^"']+)["']/gi;
    var im;
    while ((im = iframeRe.exec(pageHtml)) !== null) {
      var iUrl = absUrl(im[1], pageUrl);
      if (iUrl && !seenEmbed[iUrl]) {
        seenEmbed[iUrl] = true;
        embeds.push({ url: iUrl, label: "Player" });
      }
    }

    if (embeds.length === 0) {
      return extractMediaFromText(pageHtml, pageUrl, "Direct");
    }

    var resolved = await Promise.all(embeds.slice(0, 6).map(function (emb) {
      return safeTextFetch(emb.url, { headers: safeHeaders({ Referer: pageUrl }), timeoutMs: 4000 })
        .then(function (eRes) {
          if (!eRes || !eRes.text) return [];
          return extractMediaFromText(eRes.text, eRes.url || emb.url, emb.label);
        });
    }));

    var streams = [];
    var seenUrl = {};
    for (var ri = 0; ri < resolved.length; ri++) {
      var list = resolved[ri];
      for (var li = 0; li < list.length; li++) {
        if (!list[li] || !list[li].url || seenUrl[list[li].url]) continue;
        seenUrl[list[li].url] = true;
        streams.push(list[li]);
      }
    }
    return streams;
  } catch (err) {
    console.error("[Bristege] getStreams error: " + (err && err.message ? err.message : err));
    return [];
  }
}

function onSettings() {
  return [
    {
      type: "header",
      label: "Bristege | \u0628\u0631\u0633\u062a\u064a\u062c Settings"
    },
    {
      type: "text",
      key: "domain",
      label: "Base URL",
      placeholder: DEFAULT_MAIN_URL,
      defaultValue: DEFAULT_MAIN_URL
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
