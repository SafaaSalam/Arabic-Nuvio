const assert = require("assert");
const { extractEpisodes, hasIncompleteEpisodes, findParentSeriesUrl } = require("./lib/episodes.js");
const html = `
<div class="block-post"><a href="https://krmzi.org/episode/%d9%87%d8%b0%d8%a7-%d8%a7%d9%84%d8%a8%d8%ad%d8%b1-%d8%a7%d9%84%d8%ad%d9%84%d9%82%d8%a9-35/">حلقة 35 هذا البحر</a></div>
<a href="/episode/x-الحلقة-3/">الحلقة 3</a>
<a href="/episode/x-الحلقة-30/"><span>حلقة</span> 30</a>
<a href="/series/x/">مسلسل x</a><a href="https://other.com/episode-9/">ep 9</a>
<a href="/season-2/ep-1/">s</a><a href="/watch/serie-abc-season-2-episode-12">watch</a>
<a href="/watch/serie-abc-season-2-episode-12">dup</a>`;
const eps = extractEpisodes(html, "https://krmzi.org");
const k = eps.map((e) => `${e.season}x${e.episode}`);
assert.deepStrictEqual(k, ["1x3", "1x30", "1x35", "2x1", "2x12"], k.join());
assert.ok(!eps.some((e) => e.url.includes("other.com")), "foreign hosts ignored");

// Sidebar filtering, selfUrl episode preservation, and Arabic ordinal seasons
const qdramaHtml = `
<a href="https://hd.q-drama.com/watch.php?vid=1">الحلقة 1</a>
<a href="https://hd.q-drama.com/watch.php?vid=2">الحلقة 2</a>
<a href="https://hd.q-drama.com/watch.php?vid=11">الحلقة 11</a>
<a href="https://hd.q-drama.com/watch.php?vid=99">ورود وذنوب الحلقة 129 مدبلجة</a>
<a href="https://hd.q-drama.com/watch.php?vid=100">مسلسل آخر الموسم 3 الحلقة 1</a>`;
const qEps = extractEpisodes(qdramaHtml, "https://hd.q-drama.com", {
  selfUrl: "https://hd.q-drama.com/watch.php?vid=11",
  seriesTitle: "مسلسل المعلمة أومور الحلقة 11 مترجمة - Ömür Usta"
});
assert.deepStrictEqual(qEps.map((e) => `${e.season}x${e.episode}`), ["1x1", "1x2", "1x11"], "keeps current episode & drops unrelated sidebar shows");

const ordHtml = `<a href="/ep/1">الحلقة 1</a><a href="/ep/2">الحلقة 2</a>`;
const ordEps = extractEpisodes(ordHtml, "https://akwam.ss", { seriesTitle: "Dark Matter الموسم الثاني" });
assert.deepStrictEqual(ordEps.map((e) => `${e.season}x${e.episode}`), ["2x1", "2x2"], "inherits Arabic ordinal season from series title");

// Arabic word-boundary stripping: "مسلسل" must not match unrelated sidebar shows, and <aside>/<footer> are ignored
const sidebarHtml = `
<main>
  <a href="/watch/النمر-الحلقة-10/">مسلسل النمر الحلقة 10 مترجمة</a>
  <a href="/watch/النمر-الحلقة-2/">مسلسل النمر الحلقة 2 مترجمة</a>
  <a href="/watch/النمر-الحلقة-الأولى/">مسلسل النمر الحلقة الأولى</a>
  <a href="/watch/النمر-ep-1080p/">النمر الحلقة 1080p</a>
</main>
<aside>
  <a href="/watch/الحب-الحلقة-99/">مسلسل الحب الموسم 4 الحلقة 99</a>
  <a href="/ep/500">الحلقة 500</a>
</aside>
<footer>
  <a href="/watch/اخر-الحلقة-88/">مسلسل اخر الموسم 3 الحلقة 88</a>
</footer>`;
const tigerEps = extractEpisodes(sidebarHtml, "https://example.com", { seriesTitle: "مسلسل النمر مترجم" });
assert.deepStrictEqual(tigerEps.map((e) => `${e.season}x${e.episode}`), ["1x1", "1x2", "1x10"], "filters sidebar/footer, rejects 1080p, parses ordinal episode");

// Arabic-Indic digits & multi-season sorting
const arDigitsHtml = `
<a href="/s2/e3">الموسم ٢ الحلقة ٣</a>
<a href="/s1/e10">الموسم ١ الحلقة ١٠</a>
<a href="/s1/e2">الموسم ١ الحلقة ٢</a>`;
const arDigitsEps = extractEpisodes(arDigitsHtml, "https://example.com");
assert.deepStrictEqual(arDigitsEps.map((e) => `${e.season}x${e.episode}`), ["1x2", "1x10", "2x3"], "parses Arabic-Indic digits and sorts numerically");

// Homepage redirect guard: /main or / must never return random homepage watch.php links as series episodes
const homeRedirectHtml = `<a href="https://w.fasel-hd.net/watch.php?vid=1">الحلقة 47</a><a href="https://w.fasel-hd.net/watch.php?vid=2">الحلقة 48</a>`;
const homeEps = extractEpisodes(homeRedirectHtml, "https://w.fasel-hd.net", {
  selfUrl: "https://w.fasel-hd.net/main",
  seriesTitle: "مسلسل La Casa de Papel الموسم الخامس",
});
assert.deepStrictEqual(homeEps, [], "ignores homepage redirects (/main)");

// AlooyTv: <div class="season"> blocks, Ep#N labels, opaque /watch/<id>.html?key=... URLs, and related-series rejection
const alooyHtml = `
<div class="season">
  <div class="movie-heading overflow-hidden"><span>الموسم الثاني</span></div>
  <div class="row">
    <a href="https://ch.alooy-tv.xyz/watch/ep10s2.html?key=abc2" class="btn btn-sm btn-ep">Ep#10</a>
    <a href="https://ch.alooy-tv.xyz/watch/ep2s2.html?key=abc1" class="btn btn-sm btn-ep">Ep#2</a>
  </div>
</div>
<div class="season">
  <div class="movie-heading overflow-hidden"><span>الموسم الاول</span></div>
  <div class="row">
    <a href="https://ch.alooy-tv.xyz/watch/ep1s1.html?key=xyz1" class="btn btn-sm btn-ep">Ep#1</a>
  </div>
</div>
<div class="related-series">
  <a href="https://ch.alooy-tv.xyz/watch/other99.html">مسلسل آخر الحلقة 99</a>
</div>`;
const alooyEps = extractEpisodes(alooyHtml, "https://ch.alooy-tv.xyz", {
  selfUrl: "https://ch.alooy-tv.xyz/watch/ep1s1.html",
  seriesTitle: "مسلسل اختبار"
});
assert.deepStrictEqual(
  alooyEps.map((e) => `${e.season}x${e.episode}:${e.url.split("/").pop()}`),
  ["1x1:ep1s1.html?key=xyz1", "2x2:ep2s2.html?key=abc1", "2x10:ep10s2.html?key=abc2"],
  "extracts AlooyTv multi-season Ep#N links in order and ignores unrelated series"
);

// QDrama SeasonsTabs with id="season_season_1" and id="season_season_2"
const seasonTabsHtml = `
<div class="SeasonsTabs">
  <ul class="tabs">
    <li data-season="season_season_1" class="tab">الموسم 1</li>
    <li data-season="season_season_2" class="tab active">الموسم 2</li>
  </ul>
  <div class="tabs-content">
    <div class="tab-content" id="season_season_1">
      <a href="https://hd.q-drama.com/watch.php?vid=s1e2"><span>الحلقة</span><em>2</em></a>
      <a href="https://hd.q-drama.com/watch.php?vid=s1e1"><span>الحلقة</span><em>1</em></a>
    </div>
    <div class="tab-content active" id="season_season_2">
      <a href="https://hd.q-drama.com/watch.php?vid=s2e10"><span>الحلقة</span><em>10</em></a>
      <a href="https://hd.q-drama.com/watch.php?vid=s2e1"><span>الحلقة</span><em>1</em></a>
    </div>
  </div>
</div>`;
const tabEps = extractEpisodes(seasonTabsHtml, "https://hd.q-drama.com", {
  selfUrl: "https://hd.q-drama.com/watch.php?vid=s2e10",
  seriesTitle: "مسلسل بيت بابا 2",
});
assert.deepStrictEqual(
  tabEps.map((e) => `${e.season}x${e.episode}`),
  ["1x1", "1x2", "2x1", "2x10"],
  "extracts all seasons from tab containers in strict sequential order"
);

// Gap detection: [S1E11, S1E12] is incomplete, [S1E1..S1E12] is complete
assert.strictEqual(hasIncompleteEpisodes([{ season: 1, episode: 11 }, { season: 1, episode: 12 }]), true, "detects missing early episodes (E1..E10)");
assert.strictEqual(hasIncompleteEpisodes(Array.from({ length: 12 }, (_, i) => ({ season: 1, episode: i + 1 }))), false, "recognizes complete 1..12 episode list");

// Parent series URL discovery from an episode page
const epOnlyHtml = `
<nav class="breadcrumb">
  <a href="https://example.tv/">الرئيسية</a>
  <a href="https://example.tv/series/anne-yarisi/">مسلسل نصف الأم - جميع الحلقات</a>
</nav>
<a href="https://example.tv/episode/anne-yarisi-ep-11/">الحلقة السابقة 11</a>`;
assert.strictEqual(
  findParentSeriesUrl(epOnlyHtml, "https://example.tv/episode/anne-yarisi-ep-12/", "مسلسل نصف الأم"),
  "https://example.tv/series/anne-yarisi/",
  "finds parent series page from episode page"
);

console.log("✅ episode extraction tests passed");
