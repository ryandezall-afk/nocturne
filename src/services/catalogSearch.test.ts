import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGoogleBooksUrl,
  clearCatalogSearchCache,
  isGoogleBooksInCooldown,
  normalizeGoogleBooksCover,
  processCatalogHits,
  resetGoogleBooksCooldown,
  searchMetadataCatalog,
  type CatalogHit,
} from './catalogSearch';
import {
  applyOfficialSeriesMetadata,
  classifySeriesBookRole,
  type OfficialSeriesMetadata,
} from './seriesMetadata';

test('processCatalogHits filters out music, concert, and study-guide junk', () => {
  const hits: CatalogHit[] = [
    {
      id: 'ol-1',
      title: 'Dune',
      author: 'Frank Herbert',
      kind: 'book',
      format: 'EPUB',
      catalogSource: 'open-library',
      aliases: ['Dune'],
      coverImageUrl: 'https://covers.openlibrary.org/b/id/1-L.jpg',
      synopsis: 'Classic sci-fi epic on Arrakis.',
      year: 1965,
      popularityScore: 140,
    },
    {
      id: 'ol-junk-1',
      title: 'Summary of Dune by Frank Herbert',
      author: 'QuickRead',
      kind: 'book',
      format: 'EPUB',
      catalogSource: 'open-library',
      aliases: [],
      synopsis: 'Study guide.',
      year: 2020,
      popularityScore: 20,
    },
    {
      id: 'ol-junk-2',
      title: 'Dune Piano Solo Sheet Music',
      author: 'Hans Zimmer',
      kind: 'book',
      format: 'PDF',
      catalogSource: 'google-books',
      aliases: [],
      synopsis: 'Sheet music.',
      year: 2021,
      popularityScore: 30,
    },
  ];

  const result = processCatalogHits(hits, 'Dune', 'all');
  assert.equal(result.length, 1);
  assert.equal(result[0].title, 'Dune');
});

test('processCatalogHits deduplicates AniList + MangaDex hits via canonical aliases', () => {
  const hits: CatalogHit[] = [
    {
      id: 'anilist-105398',
      title: 'Solo Leveling',
      author: 'Chugong',
      kind: 'manga',
      format: 'CBZ',
      catalogSource: 'anilist',
      aliases: ['Solo Leveling', 'Ore dake Level Up na Ken', '나 혼자만 레벨업'],
      coverImageUrl: 'https://s4.anilist.co/file/anilistcdn/media/manga/cover/large/bx105398.jpg',
      synopsis: 'Sung Jinwoo levels up.',
      year: 2018,
      status: 'Finished',
      totalChapters: 200,
      popularityScore: 180,
    },
    {
      id: 'mdcat-32d76d19',
      title: 'Na Honjaman Level-Up',
      author: 'h-goon',
      kind: 'manga',
      format: 'CBZ',
      catalogSource: 'mangadex',
      aliases: ['Solo Leveling', 'Na Honjaman Level-Up'],
      mangadexMangaId: '32d76d19-8a05-4db0-9fc2-e0b0648fe9d0',
      coverImageUrl: 'https://uploads.mangadex.org/covers/32d76d19/cover.512.jpg',
      synopsis: 'Short synopsis',
      year: 2018,
      totalChapters: 201,
      popularityScore: 85,
    },
  ];

  const result = processCatalogHits(hits, 'Solo Leveling', 'manga');
  assert.equal(result.length, 1);
  assert.equal(result[0].title, 'Solo Leveling');
  assert.equal(result[0].mangadexMangaId, '32d76d19-8a05-4db0-9fc2-e0b0648fe9d0');
  assert.equal(result[0].totalChapters, 201);
  assert.ok(result[0].aliases?.includes('Ore dake Level Up na Ken'));
});

test('processCatalogHits groups multi-book series into one ordered Series card', () => {
  const hits: CatalogHit[] = [
    {
      id: 'ol-exp-2',
      title: "Caliban's War",
      author: 'James S. A. Corey',
      kind: 'book',
      format: 'EPUB',
      catalogSource: 'open-library',
      aliases: ["Caliban's War"],
      seriesName: 'The Expanse',
      seriesPosition: 2,
      synopsis: 'Book 2 of The Expanse.',
      year: 2012,
      popularityScore: 110,
    },
    {
      id: 'ol-exp-1',
      title: 'Leviathan Wakes',
      author: 'James S. A. Corey',
      kind: 'book',
      format: 'EPUB',
      catalogSource: 'open-library',
      aliases: ['Leviathan Wakes'],
      seriesName: 'The Expanse',
      seriesPosition: 1,
      coverImageUrl: 'https://covers.openlibrary.org/b/id/101-L.jpg',
      synopsis: 'Book 1 of The Expanse.',
      year: 2011,
      popularityScore: 130,
    },
    {
      id: 'ol-exp-3',
      title: "Abaddon's Gate",
      author: 'James S. A. Corey',
      kind: 'book',
      format: 'EPUB',
      catalogSource: 'open-library',
      aliases: ["Abaddon's Gate"],
      seriesName: 'The Expanse',
      seriesPosition: 3,
      synopsis: 'Book 3 of The Expanse.',
      year: 2013,
      popularityScore: 105,
    },
  ];

  const result = processCatalogHits(hits, 'The Expanse', 'book');
  assert.equal(result.length, 1);
  assert.equal(result[0].kind, 'series');
  assert.equal(result[0].isSeriesGroup, true);
  assert.equal(result[0].seriesBooks?.length, 3);
  assert.deepEqual(
    result[0].seriesBooks?.map((b) => b.title),
    ['Leviathan Wakes', "Caliban's War", "Abaddon's Gate"]
  );
});

test('processCatalogHits ranks official exact match above unofficial companion', () => {
  const hits: CatalogHit[] = [
    {
      id: 'gb-unofficial',
      title: 'Solo Leveling Unofficial Annotated Edition',
      author: 'Random Press',
      kind: 'book',
      format: 'EPUB',
      catalogSource: 'google-books',
      aliases: [],
      synopsis: 'Unofficial companion.',
      year: 2023,
      popularityScore: 40,
    },
    {
      id: 'al-official',
      title: 'Solo Leveling',
      author: 'Chugong',
      kind: 'manga',
      format: 'CBZ',
      catalogSource: 'anilist',
      aliases: ['Solo Leveling'],
      coverImageUrl: 'https://example.com/sl.jpg',
      synopsis: 'Official Solo Leveling series.',
      year: 2018,
      popularityScore: 170,
    },
  ];

  const result = processCatalogHits(hits, 'Solo Leveling', 'all');
  assert.equal(result.length, 2);
  assert.equal(result[0].title, 'Solo Leveling');
  assert.equal(result[0].officialChapterCount, undefined);
  assert.equal(result[0].officialCountSource, 'inferred');
});

test('processCatalogHits marks verified official counts for AniList/MangaDex and classifies book series roles', () => {
  const hits: CatalogHit[] = [
    {
      id: 'ol-mb-1',
      title: 'The Final Empire',
      author: 'Brandon Sanderson',
      kind: 'book',
      format: 'EPUB',
      catalogSource: 'open-library',
      aliases: ['The Final Empire'],
      seriesName: 'Mistborn',
      seriesPosition: 1,
      synopsis: 'Book 1.',
      year: 2006,
      popularityScore: 130,
    },
    {
      id: 'ol-mb-2',
      title: 'The Well of Ascension',
      author: 'Brandon Sanderson',
      kind: 'book',
      format: 'EPUB',
      catalogSource: 'open-library',
      aliases: ['The Well of Ascension'],
      seriesName: 'Mistborn',
      seriesPosition: 2,
      synopsis: 'Book 2.',
      year: 2007,
      popularityScore: 120,
    },
    {
      id: 'ol-mb-extra',
      title: 'Mistborn: Secret History',
      author: 'Brandon Sanderson',
      kind: 'book',
      format: 'EPUB',
      catalogSource: 'open-library',
      aliases: ['Mistborn: Secret History'],
      seriesName: 'Mistborn',
      seriesPosition: 3.5,
      synopsis: 'Novella.',
      year: 2016,
      popularityScore: 90,
    },
  ];

  const grouped = processCatalogHits(hits, 'Mistborn', 'book');
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].officialBookCount, 2);
  assert.equal(grouped[0].officialCountVerified, false);
  assert.equal(grouped[0].officialCountSource, 'inferred');

  const spinoffBook = grouped[0].seriesBooks?.find((b) => b.title.includes('Secret History'));
  assert.equal(spinoffBook?.role, 'spinoff');
  assert.equal(spinoffBook?.isMainLine, false);

  // Applying verified Wikidata/Hardcover metadata upgrades official count cleanly
  const enrichedMeta: OfficialSeriesMetadata = {
    seriesName: 'Mistborn',
    officialBookCount: 3,
    seriesStatus: 'Finished',
    officialCountSource: 'wikidata',
    officialCountVerified: true,
    mainLineBooks: [
      {
        id: 'wd-3',
        title: 'The Hero of Ages',
        author: 'Brandon Sanderson',
        seriesPosition: 3,
        year: 2008,
        role: 'main',
        isMainLine: true,
      },
    ],
    spinoffOrCompanionBooks: [],
  };

  const upgraded = applyOfficialSeriesMetadata(grouped[0], enrichedMeta);
  assert.equal(upgraded.officialBookCount, 3);
  assert.equal(upgraded.officialCountVerified, true);
  assert.equal(upgraded.officialCountSource, 'wikidata');
  assert.ok(upgraded.seriesBooks?.some((b) => b.title === 'The Hero of Ages'));
});

test('classifySeriesBookRole distinguishes main books from spinoffs, companions, and box sets', () => {
  assert.deepEqual(classifySeriesBookRole('Leviathan Wakes', 1), { role: 'main', isMainLine: true });
  assert.deepEqual(classifySeriesBookRole('The Churn: An Expanse Novella', 3.5), { role: 'spinoff', isMainLine: false });
  assert.deepEqual(classifySeriesBookRole('The World of The Expanse: Illustrated Guide'), { role: 'companion', isMainLine: false });
  assert.deepEqual(classifySeriesBookRole('The Expanse Boxed Set Books 1-3'), { role: 'omnibus', isMainLine: false });
});

test('buildGoogleBooksUrl attaches VITE_GOOGLE_BOOKS_API_KEY and clean request parameters', () => {
  const prevKey = process.env.VITE_GOOGLE_BOOKS_API_KEY;
  try {
    process.env.VITE_GOOGLE_BOOKS_API_KEY = 'test-gb-key-123';
    const urlWithEnv = new URL(buildGoogleBooksUrl('The Expanse'));
    assert.equal(urlWithEnv.origin + urlWithEnv.pathname, 'https://www.googleapis.com/books/v1/volumes');
    assert.equal(urlWithEnv.searchParams.get('q'), 'The Expanse');
    assert.equal(urlWithEnv.searchParams.get('printType'), 'books');
    assert.equal(urlWithEnv.searchParams.get('maxResults'), '20');
    assert.equal(urlWithEnv.searchParams.get('langRestrict'), 'en');
    assert.equal(urlWithEnv.searchParams.get('key'), 'test-gb-key-123');

    delete process.env.VITE_GOOGLE_BOOKS_API_KEY;
    const urlNoKey = new URL(buildGoogleBooksUrl('The Expanse'));
    assert.equal(urlNoKey.searchParams.get('key'), null);
  } finally {
    if (prevKey !== undefined) process.env.VITE_GOOGLE_BOOKS_API_KEY = prevKey;
    else delete process.env.VITE_GOOGLE_BOOKS_API_KEY;
  }
});

test('normalizeGoogleBooksCover forces https, strips edge=curl, and prefers highest resolution', () => {
  const highRes = normalizeGoogleBooksCover({
    smallThumbnail: 'http://books.google.com/books/content?id=1&zoom=5&edge=curl',
    thumbnail: 'http://books.google.com/books/content?id=1&zoom=1&edge=curl',
    large: 'http://books.google.com/books/content?id=1&printsec=frontcover&img=1&zoom=4&edge=curl&source=gbs_api',
  });
  assert.equal(
    highRes,
    'https://books.google.com/books/content?id=1&printsec=frontcover&img=1&zoom=4&source=gbs_api'
  );
  assert.ok(!highRes?.includes('edge=curl'));
  assert.ok(highRes?.startsWith('https://'));

  // Does not break URLs without zoom parameter
  const customCover = normalizeGoogleBooksCover('http://books.google.com/books/publisher/content/images/frontcover/abc?edge=curl');
  assert.equal(
    customCover,
    'https://books.google.com/books/publisher/content/images/frontcover/abc'
  );
});

test('Google Books 429 triggers cooldown and searches succeed cleanly via Open Library & Apple Books', async () => {
  resetGoogleBooksCooldown();
  clearCatalogSearchCache();

  const origFetch = globalThis.fetch;
  let googleCalls = 0;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('googleapis.com/books')) {
      googleCalls += 1;
      return new Response(JSON.stringify({ error: { code: 429, message: 'Rate Limit' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('openlibrary.org/search.json')) {
      return new Response(
        JSON.stringify({
          docs: [
            {
              key: '/works/OL123W',
              title: 'Leviathan Wakes',
              author_name: ['James S. A. Corey'],
              first_publish_year: 2011,
              cover_i: 12345,
              series: ['The Expanse, #1'],
              edition_count: 25,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('itunes.apple.com/search')) {
      return new Response(
        JSON.stringify({
          results: [
            {
              trackId: 999001,
              trackName: "Caliban's War (The Expanse, Book 2)",
              artistName: 'James S. A. Corey',
              releaseDate: '2012-06-25T07:00:00Z',
              artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/Publication/100x100bb.jpg',
              description: 'Book 2 of The Expanse.',
              userRatingCount: 400,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  try {
    assert.equal(isGoogleBooksInCooldown(), false);

    const first = await searchMetadataCatalog('The Expanse', {
      filter: 'book',
      bypassCache: true,
    });
    assert.equal(googleCalls, 1);
    assert.equal(isGoogleBooksInCooldown(), true);
    assert.ok(first.items.length >= 1);
    assert.ok(
      first.items.every((it) => !it.coverImageUrl || it.coverImageUrl.startsWith('https://'))
    );

    // Second search during cooldown must NOT call Google Books again
    const second = await searchMetadataCatalog('Game of Thrones', {
      filter: 'book',
      bypassCache: true,
    });
    assert.equal(googleCalls, 1);
    assert.ok(second.items.length >= 1);
  } finally {
    globalThis.fetch = origFetch;
    resetGoogleBooksCooldown();
    clearCatalogSearchCache();
  }
});
