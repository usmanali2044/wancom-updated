import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocationSearch } from '../src/modules/locations/location-search.js';

const point = (coordinates, countrycode = 'PK') => ({ geometry: { type: 'Point', coordinates }, properties: { name: 'F-6', city: 'Islamabad', countrycode, country: 'Pakistan' } });

test('search restricts to Pakistan, biases the chosen city and ignores malformed or foreign results', async () => {
  let requested;
  const search = createLocationSearch({ fetcher: async (url) => {
    requested = url;
    return { ok: true, json: async () => ({ features: [point([73.07, 33.73]), point([80, 28], 'NP'), point(['73', 33]), point([73, 100])] }) };
  } });
  assert.deepEqual(await search('F-6', 'Islamabad'), [{ label: 'F-6, Islamabad, Pakistan', latitude: 33.73, longitude: 73.07 }]);
  assert.equal(requested.searchParams.get('countrycode'), 'PK');
  assert.equal(requested.searchParams.get('q'), 'F-6 Islamabad');
  assert.equal(requested.searchParams.get('lat'), '33.6938');
});

test('repeated searches use cache, while uncached rapid searches are throttled', async () => {
  let time = 1000;
  let calls = 0;
  const search = createLocationSearch({ now: () => time, fetcher: async () => {
    calls++;
    return { ok: true, json: async () => ({ features: [] }) };
  } });
  await search('F-6', 'Islamabad');
  await search('f-6', 'Islamabad');
  assert.equal(calls, 1);
  await assert.rejects(search('F-7', 'Islamabad'), { status: 429 });
  time += 1000;
  await search('F-7', 'Islamabad');
  time += 5 * 60_000;
  await search('F-6', 'Islamabad');
  assert.equal(calls, 3);
});

test('provider failures and invalid payloads return an actionable unavailable error', async () => {
  for (const fetcher of [async () => { throw new Error('offline'); }, async () => ({ ok: false }), async () => ({ ok: true, json: async () => ({}) })]) {
    const search = createLocationSearch({ fetcher });
    await assert.rejects(search('F-6', 'Islamabad'), { status: 503, message: 'Location search is unavailable. Try again or select a point on the map.' });
  }
});
