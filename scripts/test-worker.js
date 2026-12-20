/** Offline unit test for worker/index.js (manifest search injection, live search, and live stream resolution). */
const assert = require("assert");
const path = require("path");
const { pathToFileURL } = require("url");

const DATA_BASE = "https://raw.githubusercontent.com/SafaaSalam/Arabic-Nuvio/data";

const mocks = {
  [`${DATA_BASE}/addon/manifest.json`]: JSON.stringify({
    id: "org.nuvio.arabic.cinemana",
    name: "Arabic Nuvio",
    version: "2.1.0",
    resources: ["catalog", "meta", "stream"],
    catalogs: [
      { type: "movie", id: "arabic_latest_additions", name: "Latest Additions (All Sources)" },
      { type: "movie", id: "arabic_trending_now", name: "Trending Now / Popular Today" },
      { type: "movie", id: "arabic_latest_movies", name: "Latest Movies", extra: [{ name: "skip", isRequired: false }] },
      { type: "series", id: "arabic_new_episodes_today", name: "New Episodes Today / Recently Updated" },
      { type: "movie", id: "arabic_top_10_week", name: "Top 10 This Week" },
      { type: "movie", id: "src_cinemana_movies", name: "Cinemana — Latest Movies", showInHome: false },
      { type: "series", id: "src_cinemana_series", name: "Cinemana — Latest Series", showInHome: false },
    ],
  }),
  [`${DATA_BASE}/addon/catalog/movie/arabic_latest_movies.json`]: JSON.stringify({
    metas: [
      { id: "tt0137523", type: "movie", name: "Fight Club", description: "Classic movie" },
      { id: "akwam_movie__1", type: "movie", name: "فيلم الأكشن العربي", description: "أكوام" },
    ],
  }),
  [`${DATA_BASE}/addon/meta/series/qdrama_test.json`]: JSON.stringify({
    meta: {
      id: "qdrama_test",
      type: "series",
      name: "مسلسل المعلمة أومور",
      videos: [
        { id: "qdrama_test:2:1", season: "2", episode: "1", episodeUrl: "https://hd.q-drama.com/watch.php?vid=2" },
        { id: "qdrama_test:1:10", season: 1, episode: 10, episodeUrl: "https://hd.q-drama.com/watch.php?vid=10" },
        { id: "qdrama_test:1:1", season: 1, episode: 1, episodeUrl: "https://hd.q-drama.com/watch.php?vid=1" },
      ],
    },
  }),
  "https://hd.q-drama.com/watch.php?vid=1": `
    <video src="https://imdb-video.media-imdb.com/trailer.mp4"></video>
    <iframe src="https://embed.example.com/e/abc"></iframe>
  `,
  "https://embed.example.com/e/abc": `
    <source src="https://cdn.example.com/hls/720p/master.m3u8" />
    <source src="https://cdn.example.com/hls/1080p/master.m3u8" />
    <source src="https://cdn.example.com/html-error/video.mp4" />
  `,
  "https://cinemana.shabakaty.cc/api/android/transcoddedFiles/id/999": JSON.stringify([
    { videoUrl: "https://cdn.cinemana.test/720.mp4", resolution: "720p", container: "mp4" },
    { videoUrl: "https://cdn.cinemana.test/1080.mp4", resolution: "1080p", container: "mp4" },
  ]),
  "https://cinemana.shabakaty.cc/api/android/translationFiles/id/999": JSON.stringify([
    { id: 1, file: "https://cdn.cinemana.test/ar.srt", type: "ar" },
  ]),
  "https://cee.buzz/api/android/transcoddedFiles/id/888": JSON.stringify([
    { videoUrl: "https://cdn.cee.test/1080.mp4", resolution: "1080p", container: "mp4" },
  ]),
  "https://cee.buzz/api/android/translationFiles/id/888": JSON.stringify([]),
  [`${DATA_BASE}/addon/meta/movie/tt9990001.json`]: JSON.stringify({
    meta: {
      id: "tt9990001",
      type: "movie",
      name: "Source Priority Test",
      website: "https://ramoflix.org/source-priority-test/",
      imdb_id: "tt9990001",
    },
  }),
  "https://ramoflix.org/source-priority-test/": `<source src="https://cdn.example.com/hls/720p/master.m3u8" />`,
  [`https://cinemana.shabakaty.cc/api/android/AdvancedSearch?level=0&videoTitle=Source%20Priority%20Test&staffTitle=Source%20Priority%20Test&year=1900,${new Date().getFullYear()}&page=0&type=movies&itemsPerPage=12`]: JSON.stringify([
    { nb: "999", kind: "1", ar_title: "Source Priority Test", en_title: "Source Priority Test", imdbUrlRef: "tt9990001", year: "2024" },
  ]),
  // Cross-source fallback test: MySeed episode returns 503 dead stream -> immediately searches other catalogs (Akwam)
  [`${DATA_BASE}/addon/meta/series/myseed_broken_show.json`]: JSON.stringify({
    meta: {
      id: "myseed_broken_show",
      type: "series",
      name: "مسلسل Pride and Prejudice مترجم",
      videos: [
        { id: "myseed_broken_show:1:1", season: 1, episode: 1, episodeUrl: "https://myseed.sbs/broken-ep1/" },
      ],
    },
  }),
  "https://myseed.sbs/broken-ep1/": `<source src="https://cdn.broken.test/dead-503.m3u8" />`,
  [`${DATA_BASE}/addon/catalog/series/src_akwam_series.json`]: JSON.stringify({
    metas: [
      { id: "akwam_pride_prejudice", type: "series", name: "مسلسل Pride and Prejudice" },
    ],
  }),
  [`${DATA_BASE}/addon/meta/series/akwam_pride_prejudice.json`]: JSON.stringify({
    meta: {
      id: "akwam_pride_prejudice",
      type: "series",
      name: "مسلسل Pride and Prejudice",
      videos: [
        { id: "akwam_pride_prejudice:1:1", season: 1, episode: 1, episodeUrl: "https://akwam.ss/episode/101/pride" },
      ],
    },
  }),
  "https://akwam.ss/episode/101/pride": `<source src="https://cdn.example.com/hls/1080p/pride-akwam.m3u8" />`,
  // Incomplete meta (only E11 & E12, no meta.website) -> worker enriches live from episodeUrl & parent series page
  [`${DATA_BASE}/addon/meta/series/3isk_anne_yarisi.json`]: JSON.stringify({
    meta: {
      id: "3isk_anne_yarisi",
      type: "series",
      name: "مسلسل نصف الأم",
      episodesScraped: true,
      epParserV: 5,
      videos: [
        { id: "3isk_anne_yarisi:1:11", season: 1, episode: 11, episodeUrl: "https://3shq.test/ep-11/" },
        { id: "3isk_anne_yarisi:1:12", season: 1, episode: 12, episodeUrl: "https://3shq.test/ep-12/" },
      ],
    },
  }),
  "https://3shq.test/ep-12/": `
    <a href="https://3shq.test/series/anne-yarisi/">جميع الحلقات</a>
    <a href="https://3shq.test/ep-11/">الحلقة 11</a>
  `,
  "https://3shq.test/series/anne-yarisi/": `
    <a href="https://3shq.test/ep-1/">الحلقة 1</a>
    <a href="https://3shq.test/ep-2/">الحلقة 2</a>
    <a href="https://3shq.test/ep-3/">الحلقة 3</a>
    <a href="https://3shq.test/ep-11/">الحلقة 11</a>
    <a href="https://3shq.test/ep-12/">الحلقة 12</a>
  `,
};

global.fetch = async (url) => {
  const key = String(url);
  if (key === "https://cdn.broken.test/dead-503.m3u8") {
    return {
      ok: false,
      status: 503,
      url: key,
      headers: { get: () => "text/plain" },
      text: async () => "Service Unavailable",
      json: async () => ({}),
    };
  }
  if (key === "https://cdn.example.com/html-error/video.mp4") {
    return {
      ok: true,
      status: 200,
      url: key,
      headers: { get: (h) => (h.toLowerCase() === "content-type" ? "text/html; charset=utf-8" : null) },
      text: async () => "<html>error</html>",
      json: async () => ({}),
    };
  }
  if (key.startsWith("https://cdn.example.com/")) {
    return {
      ok: true,
      status: 200,
      url: key,
      headers: { get: (h) => (h.toLowerCase() === "content-type" ? "application/vnd.apple.mpegurl" : null) },
      text: async () => "#EXTM3U",
      json: async () => ({}),
    };
  }
  if (Object.prototype.hasOwnProperty.call(mocks, key)) {
    const body = mocks[key];
    return {
      ok: true,
      status: 200,
      url: key,
      headers: { get: () => null },
      text: async () => body,
      json: async () => JSON.parse(body),
    };
  }
  return { ok: false, status: 404, url: key, headers: { get: () => null }, text: async () => "", json: async () => ({}) };
};

(async () => {
  const mod = await import(pathToFileURL(path.resolve(__dirname, "../worker/index.js")).href);
  const worker = mod.default;

  // 1. /manifest.json injects search catalogs
  const mRes = await worker.fetch(new Request("https://worker.example/manifest.json"), { DATA_RAW_BASE: DATA_BASE });
  assert.strictEqual(mRes.status, 200);
  const manifest = await mRes.json();
  assert.ok(manifest.catalogs.some((c) => c.id === "arabic_search_movies"), "missing movie search catalog");
  assert.ok(manifest.catalogs.some((c) => c.id === "arabic_search_series"), "missing series search catalog");
  assert.ok(manifest.catalogs.some((c) => c.id === "arabic_latest_movies"), "missing latest movies catalog");
  for (const hiddenId of [
    "arabic_latest_additions",
    "arabic_trending_now",
    "arabic_new_episodes_today",
    "arabic_top_10_week",
    "src_cinemana_movies",
    "src_cinemana_series",
  ]) {
    assert.ok(!manifest.catalogs.some((c) => c.id === hiddenId), `hidden catalog ${hiddenId} must not appear in manifest`);
  }
  assert.ok(manifest.resources.some((r) => r === "stream" || (r && r.name === "stream")), "stream resource must be enabled in addon manifest");

  // 2. Live Arabic search
  const sRes = await worker.fetch(
    new Request("https://worker.example/catalog/movie/arabic_search_movies/search=" + encodeURIComponent("الاكشن") + ".json"),
    { DATA_RAW_BASE: DATA_BASE }
  );
  const sData = await sRes.json();
  assert.strictEqual(sData.metas.length, 1);
  assert.strictEqual(sData.metas[0].id, "akwam_movie__1");

  // 3. Live stream resolution (filters trailer, sorts 1080p before 720p, adds Referer + Origin)
  const stRes = await worker.fetch(
    new Request("https://worker.example/stream/series/qdrama_test:1:1.json"),
    { DATA_RAW_BASE: DATA_BASE }
  );
  const stData = await stRes.json();
  assert.strictEqual(stData.streams.length, 2, JSON.stringify(stData));
  assert.ok(stData.streams[0].url.includes("1080p"), "highest quality first");
  assert.ok(!stData.streams.some((s) => s.url.includes("media-imdb.com")), "filters out trailers");
  assert.ok(!stData.streams.some((s) => /#intent;/i.test(s.url)), "filters out Android #Intent; links");
  assert.strictEqual(stData.streams[0].behaviorHints.proxyHeaders.request.Origin, "https://embed.example.com");

  // 4. Meta videos are normalized and sorted by season then episode
  const metaRes = await worker.fetch(
    new Request("https://worker.example/meta/series/qdrama_test.json"),
    { DATA_RAW_BASE: DATA_BASE }
  );
  const metaData = await metaRes.json();
  assert.deepStrictEqual(
    metaData.meta.videos.map((v) => `${v.season}x${v.episode}`),
    ["1x1", "1x10", "2x1"],
    "meta videos sorted by season and episode"
  );

  // 5. Cinemana and CEE direct stream resolution in addon worker
  const cineRes = await worker.fetch(new Request("https://worker.example/stream/movie/cine_999.json"), { DATA_RAW_BASE: DATA_BASE });
  const cineData = await cineRes.json();
  assert.strictEqual(cineData.streams.length, 2);
  assert.strictEqual(cineData.streams[0].url, "https://cdn.cinemana.test/1080.mp4");
  assert.strictEqual(cineData.streams[0].subtitles[0].lang, "ar");

  const ceeRes = await worker.fetch(new Request("https://worker.example/stream/movie/cee_888.json"), { DATA_RAW_BASE: DATA_BASE });
  const ceeData = await ceeRes.json();
  assert.strictEqual(ceeData.streams.length, 1);
  assert.strictEqual(ceeData.streams[0].url, "https://cdn.cee.test/1080.mp4");

  // 6. Opening an item from a specific source (e.g. RamoFlix) prioritizes that source's streams first
  const prioRes = await worker.fetch(new Request("https://worker.example/stream/movie/tt9990001.json"), { DATA_RAW_BASE: DATA_BASE });
  const prioData = await prioRes.json();
  assert.ok(prioData.streams.length >= 2, "expected RamoFlix + Cinemana streams");
  assert.ok(prioData.streams[0].name.startsWith("RAMOFLIX"), `expected RAMOFLIX stream first, got ${prioData.streams[0].name}`);

  // 7. When primary source stream fails (503 dead link), immediately searches other synced sources and returns working stream
  const fbRes = await worker.fetch(new Request("https://worker.example/stream/series/myseed_broken_show:1:1.json"), { DATA_RAW_BASE: DATA_BASE });
  const fbData = await fbRes.json();
  assert.ok(fbData.streams.length >= 1, `expected fallback stream from other source, got ${JSON.stringify(fbData)}`);
  assert.strictEqual(fbData.streams[0].url, "https://cdn.example.com/hls/1080p/pride-akwam.m3u8");
  assert.ok(fbData.streams[0].name.startsWith("AKWAM"), `expected AKWAM fallback stream, got ${fbData.streams[0].name}`);

  // 8. Incomplete series meta ([E11, E12] with no website) triggers live re-scrape + parent series lookup for all episodes
  const fullMetaRes = await worker.fetch(new Request("https://worker.example/meta/series/3isk_anne_yarisi.json"), { DATA_RAW_BASE: DATA_BASE });
  const fullMeta = await fullMetaRes.json();
  assert.deepStrictEqual(
    fullMeta.meta.videos.map((v) => `${v.season}x${v.episode}`),
    ["1x1", "1x2", "1x3", "1x11", "1x12"],
    "rebuilds full episode list when cached meta only had last two episodes"
  );

  // 9. Split addon/search-index-movie.json single-subrequest search + title-first relevance + Cinemeta poster restoration
  const IDX_BASE = "https://idx-data.test";
  mocks[`${IDX_BASE}/addon/search-index-movie.json`] = JSON.stringify({
    items: [
      { id: "tt37593192", name: "Bad Day", description: "A huge fight breaks out in the city" },
      { id: "tt0137523", name: "Fight Club" },
      { id: "myseed_deep_page_movie", name: "فيلم الصفحة الخامسة", poster: "https://img.test/p.jpg" },
    ],
  });
  const idxSearchRes = await worker.fetch(
    new Request("https://worker.example/catalog/movie/arabic_search_movies/search=" + encodeURIComponent("fight") + ".json"),
    { DATA_RAW_BASE: IDX_BASE, TMDB_API_KEY: "8265bd1679663a7ea12ac168da84d2e8" }
  );
  const idxSearchData = await idxSearchRes.json();
  assert.strictEqual(idxSearchData.metas[0].id, "tt0137523", "title match Fight Club must rank #1 above description match Bad Day");
  assert.strictEqual(
    idxSearchData.metas[0].poster,
    "https://worker.example/poster?id=tt0137523&fb=https%3A%2F%2Fimages.metahub.space%2Fposter%2Fsmall%2Ftt0137523%2Fimg",
    "wraps IMDb poster with Better Posters overlay proxy and Cinemeta fallback"
  );

  const arIdxRes = await worker.fetch(
    new Request("https://worker.example/catalog/movie/arabic_search_movies/search=" + encodeURIComponent("الصفحة الخامسة") + ".json"),
    { DATA_RAW_BASE: IDX_BASE }
  );
  const arIdxData = await arIdxRes.json();
  assert.strictEqual(arIdxData.metas.length, 1);
  assert.strictEqual(arIdxData.metas[0].id, "myseed_deep_page_movie");

  // 10. Progressive NDJSON & SSE streaming for an external title (raw IMDb ID with no addon meta)
  const EXT_IMDB = "tt8880001";
  const EXT_BASE = "https://ext-data.test";
  mocks[`${EXT_BASE}/addon/search-index-movie.json`] = JSON.stringify({ items: [] });
  mocks[`https://api.themoviedb.org/3/find/${EXT_IMDB}?api_key=8265bd1679663a7ea12ac168da84d2e8&external_source=imdb_id`] = JSON.stringify({
    movie_results: [{ id: 777001, title: "External Stream Test", original_title: "External Stream Test", release_date: "2024-05-01" }],
  });
  mocks[`https://api.themoviedb.org/3/find/${EXT_IMDB}?api_key=8265bd1679663a7ea12ac168da84d2e8&external_source=imdb_id&language=ar`] = JSON.stringify({
    movie_results: [{ id: 777001, title: "اختبار البث الخارجي", release_date: "2024-05-01" }],
  });
  mocks[`https://cinemana.shabakaty.cc/api/android/AdvancedSearch?level=0&videoTitle=External%20Stream%20Test&staffTitle=External%20Stream%20Test&year=1900,${new Date().getFullYear()}&page=0&type=movies&itemsPerPage=12`] = JSON.stringify([
    { nb: "999", kind: "1", ar_title: "External Stream Test", en_title: "External Stream Test", imdbUrlRef: EXT_IMDB, year: "2024" },
  ]);
  mocks["https://vixsrc.to/api/movie/777001"] = JSON.stringify({ src: "/embed/777001" });
  mocks["https://vixsrc.to/embed/777001"] = `<script>window.url: 'https://vix.test/playlist/777001'; 'token': 'tok1', 'expires': '999999'</script>`;

  const prevFetch = global.fetch;
  global.fetch = async (url, opts) => {
    if (String(url).includes("vixsrc.to/api/movie/777001")) {
      await new Promise((r) => setTimeout(r, 120));
    }
    return prevFetch(url, opts);
  };
  try {
    const ndRes = await worker.fetch(
      new Request(`https://worker.example/stream/movie/${EXT_IMDB}.ndjson`),
      { DATA_RAW_BASE: EXT_BASE }
    );
    assert.strictEqual(ndRes.status, 200);
    assert.ok((ndRes.headers.get("content-type") || "").includes("application/x-ndjson"), "expected ndjson content-type");
    const ndText = await ndRes.text();
    const events = ndText.trim().split("\n").map((l) => JSON.parse(l));
    const batchEvents = events.filter((e) => e.type === "batch");
    const doneEvent = events.find((e) => e.type === "done");
    assert.ok(batchEvents.some((e) => e.provider === "cinemana"), "expected cinemana batch");
    assert.ok(batchEvents.some((e) => e.provider === "vixsrc"), "expected vixsrc batch");
    assert.ok(
      batchEvents.findIndex((e) => e.provider === "cinemana") < batchEvents.findIndex((e) => e.provider === "vixsrc"),
      "fast provider (cinemana) must emit before slower provider (vixsrc)"
    );
    assert.ok(doneEvent && doneEvent.totalStreams >= 3, `expected done event with all streams, got ${JSON.stringify(events)}`);

    const sseRes = await worker.fetch(
      new Request(`https://worker.example/stream/movie/${EXT_IMDB}.sse`),
      { DATA_RAW_BASE: EXT_BASE }
    );
    assert.strictEqual(sseRes.status, 200);
    assert.ok((sseRes.headers.get("content-type") || "").includes("text/event-stream"), "expected sse content-type");
    const sseText = await sseRes.text();
    assert.ok(sseText.includes("event: batch") && sseText.includes("event: done"), "SSE response must include batch and done events");
  } finally {
    global.fetch = prevFetch;
  }

  // 11. /status.json endpoint and skipping dead providers listed in status.json
  const HEALTH_BASE = "https://health-data.test";
  mocks[`${HEALTH_BASE}/status.json`] = JSON.stringify({
    updatedAt: "2026-12-18T17:00:00.000Z",
    deadProviders: ["cinemana"],
    providers: { cinemana: { status: "dead_domain" } },
  });
  const statusRes = await worker.fetch(new Request("https://worker.example/status.json"), { DATA_RAW_BASE: HEALTH_BASE });
  assert.strictEqual(statusRes.status, 200);
  const statusJson = await statusRes.json();
  assert.deepStrictEqual(statusJson.deadProviders, ["cinemana"]);

  let calledCinemana = false;
  const prevFetch2 = global.fetch;
  global.fetch = async (url, opts) => {
    if (String(url).includes("cinemana.shabakaty.cc")) calledCinemana = true;
    return prevFetch2(url, opts);
  };
  try {
    const skipRes = await worker.fetch(
      new Request(`https://worker.example/stream/movie/${EXT_IMDB}.json?skip_test=1`),
      { DATA_RAW_BASE: HEALTH_BASE }
    );
    assert.strictEqual(skipRes.status, 200);
    assert.strictEqual(calledCinemana, false, "worker must skip provider marked dead in status.json");
  } finally {
    global.fetch = prevFetch2;
  }

  // 12. Universal search ranks Cinemana -> CEE -> MySeed at the top while keeping all other providers
  const PRIO_IMDB = "tt8880002";
  const PRIO_BASE = "https://prio-data.test";
  mocks[`https://api.themoviedb.org/3/find/${PRIO_IMDB}?api_key=8265bd1679663a7ea12ac168da84d2e8&external_source=imdb_id`] = JSON.stringify({
    movie_results: [{ id: 777002, title: "Priority Rank Movie", original_title: "Priority Rank Movie", release_date: "2024-05-01" }],
  });
  mocks[`https://api.themoviedb.org/3/find/${PRIO_IMDB}?api_key=8265bd1679663a7ea12ac168da84d2e8&external_source=imdb_id&language=ar`] = JSON.stringify({
    movie_results: [{ id: 777002, title: "فيلم الترتيب", release_date: "2024-05-01" }],
  });
  mocks[`https://cinemana.shabakaty.cc/api/android/AdvancedSearch?level=0&videoTitle=Priority%20Rank%20Movie&staffTitle=Priority%20Rank%20Movie&year=1900,${new Date().getFullYear()}&page=0&type=movies&itemsPerPage=12`] = JSON.stringify([
    { nb: "999", kind: "1", ar_title: "Priority Rank Movie", en_title: "Priority Rank Movie", imdbUrlRef: PRIO_IMDB, year: "2024" },
  ]);
  mocks[`https://cee.buzz/api/android/AdvancedSearch?level=0&videoTitle=Priority%20Rank%20Movie&staffTitle=Priority%20Rank%20Movie&year=1900,${new Date().getFullYear()}&page=0&type=movies&itemsPerPage=12`] = JSON.stringify([
    { nb: "888", kind: "1", ar_title: "Priority Rank Movie", en_title: "Priority Rank Movie", imdbUrlRef: PRIO_IMDB, year: "2024" },
  ]);
  mocks["https://myseed.sbs/find/?word=Priority%20Rank%20Movie"] = `<a href="https://myseed.sbs/film/priority-rank-movie-2024/">فيلم Priority Rank Movie (2024) مترجم</a>`;
  mocks["https://myseed.sbs/film/priority-rank-movie-2024/"] = `<source src="https://cdn.example.com/hls/720p/myseed-prio.m3u8" />`;
  mocks["https://vixsrc.to/api/movie/777002"] = JSON.stringify({ src: "/embed/777002" });
  mocks["https://vixsrc.to/embed/777002"] = `<script>window.url: 'https://vix.test/playlist/777002'; 'token': 'tok2', 'expires': '999999'</script>`;

  const rankRes = await worker.fetch(
    new Request(`https://worker.example/stream/movie/${PRIO_IMDB}.json`),
    { DATA_RAW_BASE: PRIO_BASE }
  );
  assert.strictEqual(rankRes.status, 200);
  const rankData = await rankRes.json();
  const names = rankData.streams.map((s) => s.name);
  const idxCine = names.findIndex((n) => n.startsWith("Cinemana"));
  const idxCee = names.findIndex((n) => n.startsWith("CEE"));
  const idxMySeed = names.findIndex((n) => n.startsWith("MYSEED"));
  const idxVix = names.findIndex((n) => n.startsWith("VixSrc"));
  assert.ok(idxCine === 0, `expected Cinemana first, got ${JSON.stringify(names)}`);
  assert.ok(idxCee > idxCine && idxMySeed > idxCee && idxVix > idxMySeed, `expected Cinemana -> CEE -> MYSEED -> VixSrc order, got ${JSON.stringify(names)}`);

  // 13. tmdb:<id>:<season>:<episode> IDs must parse baseId="tmdb:<id>", season, episode correctly (not baseId="tmdb")
  mocks["https://api.themoviedb.org/3/tv/555111?api_key=8265bd1679663a7ea12ac168da84d2e8&append_to_response=external_ids"] = JSON.stringify({
    id: 555111, name: "Prefixed TMDB Show", original_name: "Prefixed TMDB Show", first_air_date: "2025-01-01", external_ids: { imdb_id: "tt5551110" },
  });
  mocks["https://api.themoviedb.org/3/tv/555111?api_key=8265bd1679663a7ea12ac168da84d2e8&language=ar"] = JSON.stringify({
    id: 555111, name: "مسلسل تي إم دي بي", first_air_date: "2025-01-01",
  });
  mocks["https://vixsrc.to/api/tv/555111/1/12"] = JSON.stringify({ src: "/embed/555111" });
  mocks["https://vixsrc.to/embed/555111"] = `<script>window.url: 'https://vix.test/playlist/555111'; 'token': 'tok3', 'expires': '999999'</script>`;
  const tmdbEpRes = await worker.fetch(
    new Request("https://worker.example/stream/series/tmdb%3A555111%3A1%3A12.json"),
    { DATA_RAW_BASE: PRIO_BASE }
  );
  assert.strictEqual(tmdbEpRes.status, 200);
  const tmdbEpData = await tmdbEpRes.json();
  assert.ok(tmdbEpData.streams.some((s) => s.url.includes("555111")), `expected stream for tmdb:555111:1:12, got ${JSON.stringify(tmdbEpData)}`);

  // 14. Better Posters (/poster) proxy: invalid id, fallback redirect on 404, and non-IMDb items untouched
  assert.strictEqual(arIdxData.metas[0].poster, "https://img.test/p.jpg", "non-IMDb items keep their original poster");
  const bpBadRes = await worker.fetch(new Request("https://worker.example/poster?id=invalid"), {});
  assert.strictEqual(bpBadRes.status, 400);
  const bpFallbackRes = await worker.fetch(
    new Request("https://worker.example/poster?id=tt9999999&fb=" + encodeURIComponent("https://images.metahub.space/poster/small/tt9999999/img")),
    {}
  );
  assert.strictEqual(bpFallbackRes.status, 302);
  assert.strictEqual(bpFallbackRes.headers.get("location"), "https://images.metahub.space/poster/small/tt9999999/img");

  console.log("✅ cloudflare worker tests passed");
})().catch((err) => {
  console.error("❌ worker test failed:", err);
  process.exit(1);
});
