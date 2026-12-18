/** Offline unit tests for scripts/lib/title-match.js */
const assert = require("assert");
const {
  normalizeTitle,
  cleanTitleVariant,
  scoreTitleMatch,
  matchCandidateTitle,
  collectUniqueTitles,
  parseExternalId,
} = require("./lib/title-match.js");

// 1. Arabic character normalization & diacritics stripping
assert.strictEqual(
  normalizeTitle("أَحْمَدُ إِبْرَاهِيمُ آدَمُ"),
  "احمد ابراهيم ادم",
  "normalizes أ/إ/آ and strips tashkeel"
);
assert.strictEqual(
  normalizeTitle("مُستشفى الحَياةِ"),
  "مستشفي الحياه",
  "normalizes ى -> ي and ة -> ه and strips diacritics"
);
assert.strictEqual(
  normalizeTitle("الحلقة ٢"),
  "الحلقه 2",
  "normalizes Arabic-Indic digits and ة -> ه"
);
assert.strictEqual(
  normalizeTitle(cleanTitleVariant("مشاهدة فيلم الأسد الملك (1994) مترجم HD 1080p")),
  "الاسد الملك",
  "strips Arabic/English boilerplate and release year"
);

// 2. Fuzzy similarity for minor spelling / transliteration drift
assert.strictEqual(scoreTitleMatch("فيلم الأمل", "الامل"), 100);
assert.ok(scoreTitleMatch("Interstelar", "Interstellar") >= 78, "matches slight English typo");
assert.ok(scoreTitleMatch("المملكة المفقوده", "المملكة المفقودة") === 100, "matches ة vs ه");
assert.ok(scoreTitleMatch("The Dark Knight", "Inception") === 0, "rejects unrelated titles");

// 3. Matching both original English and localized Arabic titles alongside release year
const meta = {
  originalTitle: "The Lion King",
  arabicTitle: "الأسد الملك",
  titles: ["The Lion King", "الأسد الملك"],
  year: 1994,
};

const arHit = matchCandidateTitle({ title: "فيلم الاسد الملك مترجم", year: 1994 }, meta);
assert.ok(arHit && arHit.yearMatched && arHit.score >= 115, `expected Arabic exact+year match, got ${JSON.stringify(arHit)}`);

const enHit = matchCandidateTitle({ title: "The Lion King (1994) BluRay" }, meta);
assert.ok(enHit && enHit.yearMatched && enHit.score >= 115, `expected English exact+year match, got ${JSON.stringify(enHit)}`);

const wrongYear = matchCandidateTitle({ title: "The Lion King", year: 2019 }, meta);
assert.strictEqual(wrongYear, null, "strict year check rejects remake year mismatch");

const nonStrictYear = matchCandidateTitle({ title: "The Lion King", year: 2019 }, meta, { strict: false });
assert.ok(nonStrictYear && nonStrictYear.score < enHit.score, "non-strict mode penalizes mismatched year");

// 4. Deduplication of equivalent Arabic variants
const uniq = collectUniqueTitles("الأسد الملك", "الاسد الملك", "The Lion King", "the lion king");
assert.strictEqual(uniq.length, 2, `expected 2 unique titles, got ${JSON.stringify(uniq)}`);

// 5. External ID classification (TMDB/IMDb resolved first)
assert.deepStrictEqual(parseExternalId("tt0110357"), { kind: "imdb", imdbId: "tt0110357", tmdbId: null });
assert.deepStrictEqual(parseExternalId("imdb:TT0110357"), { kind: "imdb", imdbId: "tt0110357", tmdbId: null });
assert.deepStrictEqual(parseExternalId("tmdb:8587"), { kind: "tmdb", imdbId: null, tmdbId: "8587" });
assert.deepStrictEqual(parseExternalId("8587"), { kind: "tmdb", imdbId: null, tmdbId: "8587" });
assert.deepStrictEqual(parseExternalId("akwam_1234"), { kind: "custom", imdbId: null, tmdbId: null });

console.log("✅ title-match tests passed");
