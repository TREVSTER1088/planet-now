import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';
import { retryAfter, SourceError } from '../src/fetch.js';
import { backoff, Scheduler } from '../src/scheduler.js';
import { sources } from '../src/sources/index.js';
import { openStore, thin } from '../src/store.js';

const MINUTE = 60_000;
const store = openStore(':memory:');
const scheduler = new Scheduler([{
  id: 'demo', name: 'Demo', place: 'Here', publisher: 'Me', home: 'https://example.org', every: MINUTE,
  collect: async () => ({ metrics: { count: 3 }, data: { items: [1, 2, 3] } }),
}], store);
const server = createApp(scheduler, store);
let base;

before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  await scheduler.run('demo');
});

after(() => {
  scheduler.stop();
  server.close();
  server.closeAllConnections();
  store.close();
});

test('every source has what the dashboard needs, and its own id', () => {
  assert.equal(new Set(sources.map((s) => s.id)).size, sources.length);
  for (const s of sources) {
    assert.ok(s.name && s.place && s.publisher, s.id);
    assert.match(s.home, /^https:\/\//, s.id);
    assert.ok(s.every >= 20_000, s.id);
    assert.equal(typeof s.collect, 'function', s.id);
  }
});

test('the API returns sources, data and history', async () => {
  const get = async (path) => (await fetch(base + path)).json();
  const [source] = await get('/api/sources');
  assert.deepEqual([source.id, source.error, source.metrics], ['demo', null, { count: 3 }]);
  assert.deepEqual((await get('/api/data/demo')).data, { items: [1, 2, 3] });
  assert.deepEqual((await get('/api/history?source=demo&metric=count')).map(([, v]) => v), [3]);
  assert.deepEqual(await get('/api/history?source=nothing&metric=x&hours=abc'), []);
});

test('pages are served with a content policy, and unchanged files answer 304', async () => {
  const first = await fetch(`${base}/`);
  assert.equal(first.status, 200);
  assert.match(first.headers.get('content-type'), /text\/html/);
  assert.match(first.headers.get('content-security-policy'), /default-src 'none'/);
  const second = await fetch(`${base}/`, { headers: { 'if-none-match': first.headers.get('etag') } });
  assert.equal(second.status, 304);
});

test('bad requests are refused', async () => {
  const status = async (path, options) => (await fetch(base + path, options)).status;
  assert.equal(await status('/api/data/unknown'), 404);
  assert.equal(await status('/missing.js'), 404);
  assert.equal(await status('/..%2fserver.js'), 404);
  assert.equal(await status('/..%5cserver.js'), 404);
  assert.equal(await status('/%E0%A4%A'), 400);
  assert.equal(await status('/api/sources', { method: 'POST' }), 405);
});

test('open pages are told about new data', async () => {
  const abort = new AbortController();
  const res = await fetch(`${base}/api/events`, { signal: abort.signal });
  await scheduler.run('demo');
  let text = '';
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    text += chunk;
    if (/event: update\ndata: .*\n\n/.test(text)) break;
  }
  assert.match(text, /"id":"demo"/);
  abort.abort();
});

test('a failing source keeps its last good data and reports the error', async () => {
  const memory = openStore(':memory:');
  let fail = false;
  const source = { id: 'x', every: 10 * MINUTE, collect: async () => {
    if (fail) throw new SourceError('Answered with HTTP 503', 5 * MINUTE);
    return { metrics: { n: 1 }, data: 'good' };
  } };
  const s = new Scheduler([source], memory);
  await s.run('x');
  fail = true;
  await s.run('x');
  const state = s.get('x');
  assert.equal(state.data, 'good');
  assert.equal(state.error, 'Answered with HTTP 503');
  assert.ok(state.nextAt - Date.now() > 4 * MINUTE);

  fail = false;
  await s.run('x');
  assert.equal(s.get('x').error, null);
  s.stop();

  // A restart starts from what was saved.
  assert.equal(new Scheduler([source], memory).get('x').data, 'good');
  memory.close();
});

test('a save that fails is reported instead of stopping the server', async () => {
  const broken = { load: () => null, save: () => { throw new Error('disk is full'); } };
  const s = new Scheduler([{ id: 'x', every: MINUTE, collect: async () => ({ metrics: {}, data: 1 }) }], broken);
  await s.run('x');
  assert.equal(s.get('x').error, 'disk is full');
  s.stop();
});

test('waits double after each failure, up to the normal interval', () => {
  const wait = (failures, retryAfterMs) => backoff({ source: { every: 2 * MINUTE }, failures, retryAfterMs });
  assert.deepEqual([1, 2, 3, 9].map((n) => wait(n)), [30_000, 60_000, 120_000, 120_000]);
  assert.equal(wait(1, 10 * MINUTE), 10 * MINUTE);
});

test('Retry-After can be seconds, a date, or the OpenSky header', () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  const wait = (headers) => retryAfter(new Headers(headers), now);
  assert.equal(wait({ 'retry-after': '30' }), 30_000);
  assert.equal(wait({ 'retry-after': 'Thu, 31 Dec 2026 12:01:00 GMT' }), MINUTE);
  assert.equal(wait({ 'x-rate-limit-retry-after-seconds': '5' }), 5000);
  assert.equal(wait({ 'retry-after': 'soon' }), 0);
  assert.equal(wait({}), 0);
});

test('history older than a week is deleted', () => {
  const memory = openStore(':memory:');
  const day = 24 * 60 * MINUTE;
  for (const at of [1, 2 * day, 9 * day]) memory.save('a', { metrics: { n: at, text: 'x' }, data: null }, at);
  assert.deepEqual(memory.history('a', 'n'), [[2 * day, 2 * day], [9 * day, 9 * day]]);
  assert.deepEqual(memory.history('a', 'text'), []);
  memory.close();
});

test('long histories are averaged down', () => {
  const samples = Array.from({ length: 10 }, (_, i) => [i, i]);
  assert.deepEqual(thin(samples, 5), [[1, 0.5], [3, 2.5], [5, 4.5], [7, 6.5], [9, 8.5]]);
  assert.equal(thin(samples, 20), samples);
});
