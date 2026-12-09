#!/usr/bin/env node
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { parseCineby, buildSources } = require("./scrape-extra-catalogs.js");

// 1. Test parseCineby on cineby.ws card HTML
{
  const html = `
    <article class="content-card" data-cby-ref="m49434">
      <a href="https://cineby.ws/movie/hgfrm5-the-man-with-the-bag-2026-online" title="The Man with the Bag">
        <div class="card-poster">
          <img src="/images/posters/movies/the-man-with-the-bag-2026-w342.webp" alt="The Man with the Bag poster">
        </div>
      </a>
    </article>`;
  const items = parseCineby(html, "https://cineby.ws", {
    prefix: "cineby",
    type: "movie",
    arTitle: "سيني باي - أحدث الأفلام",
    logo: "https://logo.png"
  });
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].id, "cineby_movie__hgfrm5-the-man-with-the-bag-2026-online");
  assert.strictEqual(items[0].name, "The Man with the Bag");
  assert.strictEqual(items[0].poster, "https://cineby.ws/images/posters/movies/the-man-with-the-bag-2026-w342.webp");
}

// 2. Verify sources, manifest.json, and plugins.json registration
{
  const sources = buildSources().filter((s) => s.providerKey === "cineby");
  assert(sources.some((s) => s.id === "cineby_movies" && s.type === "movie"));
  assert(sources.some((s) => s.id === "cineby_series" && s.type === "series"));

  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8"));
  assert(manifest.scrapers.some((p) => p.id === "cineby" && p.filename === "providers/cineby.js"));

  const plugins = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "plugins.json"), "utf8"));
  assert(plugins.some((p) => p.id === "cineby" && p.mainUrl === "https://cineby.ws"));
}

// 3. Test providers/cineby.js stream extraction with mocked fetch
(async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.SCRAPER_SETTINGS = { domain: "https://cineby.ws" };
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u === "https://cineby.ws/movie/hgfrm5-the-man-with-the-bag-2026-online") {
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => `<script>var currentUrl = "/embed/r/abc123";</script>`
        };
      }
      if (u === "https://cineby.ws/embed/r/abc123") {
        return {
          ok: true,
          status: 200,
          url: "https://cineby.ws/screen/xyz",
          text: async () => `<script>CinebyScreen({"src":["https://embed.example.com/v/1"],"show":null,"solo":false});</script>`
        };
      }
      if (u === "https://embed.example.com/v/1") {
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => `{"url":"https://cdn.example.com/video/master.m3u8"}`
        };
      }
      return { ok: false, status: 404, url: u, text: async () => "" };
    };

    const cineby = require("../providers/cineby.js");
    const streams = await cineby.getStreams("cineby_movie__hgfrm5-the-man-with-the-bag-2026-online", "movie");
    assert.strictEqual(streams.length, 1);
    assert.strictEqual(streams[0].url, "https://cdn.example.com/video/master.m3u8");
    assert.strictEqual(streams[0].type, "hls");
    console.log("✅ cineby unit tests passed");
  } finally {
    globalThis.fetch = origFetch;
    delete globalThis.SCRAPER_SETTINGS;
  }
})();
