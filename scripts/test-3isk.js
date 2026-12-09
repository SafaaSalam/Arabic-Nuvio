#!/usr/bin/env node
"use strict";

const assert = require("assert");
const { parse3isk, parseEshq, parseAl3sk, parse3iskMirror } = require("./scrape-extra-catalogs.js");
const { extractEpisodes } = require("./lib/episodes.js");

// 1. Test parse3isk (3iskk.xyz) for series & movies, ignoring placeholder dt_poster.png
{
  const html = `
    <li class="type_item_box">
      <a href="https://3iskk.xyz/watch/movies/movie-saruhan-2015/" title="فيلم ساروهان">
        <div class="item_wrapper">
          <img class="item_img Clazy" data-image="https://3iskk.xyz/wp-content/uploads/2026/12/saruhan.jpg" src="https://3iskk.xyz/wp-content/themes/3skneew-vid/assets/img/no/dt_poster.png"/>
          <div class="item_title">فيلم ساروهان</div>
        </div>
      </a>
    </li>
    <li class="type_item_box">
      <a href="https://3iskk.xyz/watch/movies/movie-missing/" title="فيلم بدون بوستر">
        <div class="item_wrapper">
          <img src="https://3iskk.xyz/wp-content/themes/3skneew-vid/assets/img/no/dt_poster.png"/>
          <div class="item_title">فيلم بدون بوستر</div>
        </div>
      </a>
    </li>`;
  const items = parse3isk(html, "https://3iskk.xyz", "https://logo.png", "movie");
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].type, "movie");
  assert.strictEqual(items[0].id, "3isk_watch__movies__movie-saruhan-2015");
  assert.strictEqual(items[0].poster, "https://3iskk.xyz/wp-content/uploads/2026/12/saruhan.jpg");
}

// 2. Test parseEshq (eshq.cam) for series-card and loop-entry with lazy-load data-src
{
  const html = `
    <a class="eshq-series-card" href="https://eshq.cam/diziler/tatli-kucuk-yalancilar/">
      <img src="https://eshq.cam/wp-content/uploads/2026/04/tatli.jpg" alt="الحلوات">
      <div class="eshq-series-title">الحلوات الصغيرات الكاذبات</div>
    </a>
    <article class="entry loop-entry">
      <a aria-label="مسلسل الاعراف الموسم 2 الحلقة 9 مترجمة" href="https://eshq.cam/ep-9/">
        <img src="data:image/svg+xml;base64,PHN2Zz4=" data-src="https://eshq.cam/wp-content/uploads/2026/07/7dff1b473.png">
      </a>
    </article>`;
  const items = parse3iskMirror(html, "https://eshq.cam", "https://logo.png", "series");
  assert.strictEqual(items.length, 2);
  assert.strictEqual(items[0].poster, "https://eshq.cam/wp-content/uploads/2026/04/tatli.jpg");
  assert.strictEqual(items[1].poster, "https://eshq.cam/wp-content/uploads/2026/07/7dff1b473.png");
  assert.strictEqual(items[1].name, "مسلسل الاعراف الموسم 2 الحلقة 9 مترجمة");
}

// 3. Test parseAl3sk (al3sk.online) ignoring grey.gif and data:image placeholders
{
  const html = `
    <div class="block-post">
      <a href="https://al3sk.online/movies/film-1/" title="فيلم اخيرا انت">
        <div class="itemImg">
          <img src="data:image/png;base64,iVBOR" data-img="https://al3sk.online/wp-content/uploads/2026/02/film1.webp" data-src="https://al3sk.online/wp-content/themes/vo2024-new/assets/images/grey.gif">
        </div>
      </a>
    </div>`;
  const items = parseAl3sk(html, "https://al3sk.online", "https://logo.png", "movie");
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].type, "movie");
  assert.strictEqual(items[0].poster, "https://al3sk.online/wp-content/uploads/2026/02/film1.webp");
}

// 4. Test multi-season episode ordering on 3iskk.xyz style HTML
{
  const showHtml = `
    <a href="https://3iskk.xyz/watch/episodes/serie-test-season-2-episode-3/">الحلقة 3</a>
    <a href="https://3iskk.xyz/watch/episodes/serie-test-season-1-episode-2/">الحلقة 2</a>
    <a href="https://3iskk.xyz/watch/episodes/serie-test-season-2-episode-1/">الحلقة 1</a>
    <a href="https://3iskk.xyz/watch/episodes/serie-test-season-1-episode-1/">الحلقة 1</a>`;
  const eps = extractEpisodes(showHtml, "https://3iskk.xyz", { selfUrl: "https://3iskk.xyz/watch/tvshows/serie-test/", seriesTitle: "test" });
  assert.deepStrictEqual(eps.map((e) => `S${e.season}E${e.episode}`), ["S1E1", "S1E2", "S2E1", "S2E3"]);
}

// 5. Test providers/3isk.js quality expansion & eshq.cam proxy extraction with mocked fetch
(async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.SCRAPER_SETTINGS = { domain: "https://eshq.cam" };
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith("/ep-9/")) {
        return { ok: true, status: 200, url: u, text: async () => `<div data-watch-url="https://eshq.cam/watch/?id=100"></div>` };
      }
      if (u.includes("/watch/?id=100")) {
        return { ok: true, status: 200, url: u, text: async () => `<button data-embed="https://eshq.cam/go.php?id=200&serv=0"></button>` };
      }
      if (u.includes("/proxy.php?id=200&serv=0")) {
        return { ok: true, status: 200, url: u, json: async () => ({ success: true, type: "mp4", stream_url: "https://cdn.example.com/video.mp4" }) };
      }
      if (u.includes("/proxy.php?id=200&serv=1")) {
        return { ok: true, status: 200, url: u, json: async () => ({ success: true, type: "hls", stream_url: "https://cdn.example.com/master.m3u8" }) };
      }
      if (u.includes("/proxy.php?id=200&serv=")) {
        return { ok: true, status: 200, url: u, json: async () => ({ success: false }) };
      }
      if (u === "https://cdn.example.com/master.m3u8") {
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => [
            "#EXTM3U",
            "#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080",
            "1080p/index.m3u8",
            "#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720",
            "720p/index.m3u8",
            "#EXT-X-STREAM-INF:BANDWIDTH=600000,RESOLUTION=854x480",
            "480p/index.m3u8"
          ].join("\n")
        };
      }
      return { ok: false, status: 404, url: u, text: async () => "" };
    };
    const isk = require("../providers/3isk.js");
    const streams = await isk.getStreams("3isk_https://eshq.cam/ep-9/", "tv", 2, 9);
    const qualities = streams.map((s) => s.quality);
    assert(qualities.includes("1080p"), "should include 1080p");
    assert(qualities.includes("720p"), "should include 720p");
    assert(qualities.includes("480p"), "should include 480p");
    assert(qualities.includes("Auto"), "should include Auto master");
    assert(streams.some((s) => s.type === "mp4" && s.url === "https://cdn.example.com/video.mp4"), "should include MP4 stream");
    console.log("✅ 3isk unit tests passed");
  } finally {
    globalThis.fetch = origFetch;
    delete globalThis.SCRAPER_SETTINGS;
  }
})();
