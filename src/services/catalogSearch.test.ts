import assert from 'node:assert/strict';
import test from 'node:test';
import { processCatalogHits, type CatalogHit } from './catalogSearch';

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
});
