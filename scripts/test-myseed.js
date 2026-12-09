#!/usr/bin/env node
"use strict";

const assert = require("assert");
const { buildSources } = require("./scrape-extra-catalogs.js");

// 1. Verify myseed_series is paginated and myseed_movies is configured
{
  const sources = buildSources().filter((s) => s.providerKey === "myseed");
  const movies = sources.find((s) => s.id === "myseed_movies");
  const series = sources.find((s) => s.id === "myseed_series");
  assert(movies, "myseed_movies source should exist");
  assert(series, "myseed_series source should exist");
  assert.notStrictEqual(series.paginated, false, "myseed_series should be paginated");
}

// 2. Test providers/myseed.js /selary/ season sub-page resolution & all-quality AJAX watch extraction
(async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.SCRAPER_SETTINGS = { domain: "https://m.myseed.tv" };
    globalThis.fetch = async (url, opts = {}) => {
      const u = String(url).replace(/\/+$/, "");
      if (u === "https://m.myseed.tv/selary/test-show") {
        return {
          ok: true,
          status: 200,
          url: u + "/",
          text: async () => `<a href="https://m.myseed.tv/selary/test-show-season-2/">الموسم الثاني</a>`
        };
      }
      if (u === "https://m.myseed.tv/selary/test-show-season-2") {
        return {
          ok: true,
          status: 200,
          url: u + "/",
          text: async () => `<a href="https://m.myseed.tv/test-show-season-2-episode-3/">الحلقة 3</a>`
        };
      }
      if (u === "https://m.myseed.tv/test-show-season-2-episode-3") {
        return {
          ok: true,
          status: 200,
          url: u + "/",
          text: async () => `<a href="https://m.myseed.tv/test-show-season-2-episode-3/watch/">مشاهدة الآن</a>`
        };
      }
      if (u === "https://m.myseed.tv/test-show-season-2-episode-3/watch") {
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => `
            <script>main__obj = {'csrf__token': "tok123"};</script>
            <li data-quality="1080">1080p</li>
            <li data-quality="720">720p</li>
            <li data-quality="480">480p</li>
            <li data-post="999" data-server="0"></li>`
        };
      }
      if (u === "https://m.myseed.tv/get__quality__servers") {
        return {
          ok: true,
          status: 200,
          url: u,
          json: async () => ({
            type: "success",
            html: `<li data-server="0" data-server-name="MySeed Direct"></li>`
          })
        };
      }
      if (u === "https://m.myseed.tv/get__watch__server") {
        const body = String(opts.body || "");
        const qM = body.match(/quality=(\d+)/);
        const q = qM ? qM[1] : "720";
        return {
          ok: true,
          status: 200,
          url: u,
          json: async () => ({ type: "success", server: `/vids.php?t=tok_${q}` })
        };
      }
      if (u.startsWith("https://m.myseed.tv/vids.php?t=tok_")) {
        const q = u.split("tok_")[1];
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => `<iframe src="https://d.myseed.tv/player-gateway.php?t=gw_${q}"></iframe>`
        };
      }
      if (u.startsWith("https://d.myseed.tv/player-gateway.php?t=gw_")) {
        const q = u.split("gw_")[1];
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => `<video src="https://cdn.example.com/${q}/video.mp4"></video>`
        };
      }
      return { ok: false, status: 404, url: u, text: async () => "" };
    };

    const myseed = require("../providers/myseed.js");
    const streams = await myseed.getStreams("myseed_selary__test-show", "tv", 2, 3);
    assert.deepStrictEqual(streams.map((s) => s.quality), ["1080p", "720p", "480p"]);
    assert.strictEqual(streams[0].url, "https://cdn.example.com/1080/video.mp4");
    assert.strictEqual(streams[1].url, "https://cdn.example.com/720/video.mp4");
    assert.strictEqual(streams[2].url, "https://cdn.example.com/480/video.mp4");
    console.log("✅ myseed unit tests passed");
  } finally {
    globalThis.fetch = origFetch;
    delete globalThis.SCRAPER_SETTINGS;
  }
})();
