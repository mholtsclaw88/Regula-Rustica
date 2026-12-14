import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { OFFLINE_PROTOCOL, observeOfflineCopy, currentWindowMode } from '../installation-status.mjs';

function fixture(reply) {
  const container = new EventTarget();
  const controller = new EventTarget();
  Object.assign(controller, { state: 'activated', postMessage(message, ports) { reply?.(message, ports[0], container); } });
  container.controller = controller;
  return { container, controller, options: { container, expectedCache: 'window-release', timeout: 30, requestId: 'one' } };
}
const ready = message => ({ ...message, cache: 'window-release', state: 'ready', required: 42, missing: 0 });
test('only matching current release/controller/protocol/request may report ready', async () => {
  const good = fixture((m, p) => p.postMessage(ready(m)));
  assert.equal((await observeOfflineCopy(good.options)).state, 'ready');
  for (const patch of [{ cache: 'old-release' }, { requestId: 'stale' }, { type: 'old-protocol' }, { required: 0 }, { missing: 1 }]) {
    const f = fixture((m, p) => p.postMessage({ ...ready(m), ...patch }));
    assert.equal((await observeOfflineCopy(f.options)).state, 'unknown');
  }
});
test('finite older-worker/no-controller, missing, message failure and absent API states', async () => {
  const old = fixture(); assert.equal((await observeOfflineCopy(old.options)).state, 'unknown');
  old.container.controller = null; assert.equal((await observeOfflineCopy(old.options)).state, 'unknown');
  const missing = fixture((m, p) => p.postMessage({ ...ready(m), state: 'missing', missing: 2 }));
  assert.equal((await observeOfflineCopy(missing.options)).state, 'missing');
  const failure = fixture(() => { throw Error('unavailable'); });
  assert.equal((await observeOfflineCopy(failure.options)).state, 'unknown');
  for (const patch of [{ secure: false }, { Channel: null }, { expectedCache: '' }, { container: null }]) assert.equal((await observeOfflineCopy({ ...old.options, ...patch })).state, 'unavailable');
});
test('controller changes reject late success; first claim can finish a bounded observation', async () => {
  const race = fixture((m, p, c) => { c.controller = { state: 'activated' }; c.dispatchEvent(new Event('controllerchange')); p.postMessage(ready(m)); });
  assert.equal((await observeOfflineCopy(race.options)).state, 'changed');
  const claim = fixture((m, p) => p.postMessage(ready(m)));
  claim.container.controller = null;
  const result = observeOfflineCopy(claim.options);
  claim.container.controller = claim.controller; claim.container.dispatchEvent(new Event('controllerchange'));
  assert.equal((await result).state, 'ready');
});
test('current-window mode excludes fullscreen and never infers global installation', () => {
  const win = modes => ({ navigator: {}, matchMedia: query => ({ matches: modes.some(mode => query.includes(mode)) }) });
  assert.equal(currentWindowMode(win(['fullscreen'])), 'Opened in a browser window.');
  assert.equal(currentWindowMode(win(['standalone'])), 'Opened as an app in this window.');
  assert.equal(currentWindowMode({ ...win([]), navigator: { standalone: true } }), 'Opened as an app in this window.');
});
test('aborting a superseded observation closes it without accepting a late ready reply', async () => {
  let reply;
  const f = fixture((m, p) => reply = () => p.postMessage(ready(m)));
  const abort = new AbortController();
  const result = observeOfflineCopy({ ...f.options, signal: abort.signal });
  abort.abort(); reply();
  assert.equal((await result).state, 'changed');
});
test('a failing MessageChannel constructor resolves bounded unknown instead of rejecting', async () => {
  const f = fixture();
  class UnavailableChannel { constructor() { throw Error('Browser channel unavailable'); } }
  assert.equal((await observeOfflineCopy({ ...f.options, Channel: UnavailableChannel })).state, 'unknown');
});
test('worker status uses authoritative ASSETS and only its named cache without mutations', async () => {
  const source = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');
  const assets = [...source.match(/const ASSETS = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  const handlers = {}, reads = [];
  const cacheName = source.match(/const CACHE = '([^']+)'/)[1];
  let missing = false, fail = false;
  const context = { URL, self: { registration: { scope: 'https://fixture.test/' }, addEventListener: (name, fn) => handlers[name] = fn },
    caches: { match: async (url, options) => { if (fail) throw Error('read failure'); reads.push({ url, options }); return missing ? undefined : { ok: true }; } } };
  vm.runInNewContext(source, context);
  const query = async () => { let pending, reply; handlers.message({ data: { type: OFFLINE_PROTOCOL, requestId: 'native-test' }, ports: [{ postMessage: value => reply = value, close() {} }], waitUntil: p => pending = p }); await pending; return reply; };
  assert.equal((await query()).state, 'ready');
  assert.equal(reads.length, assets.length);
  assert.ok(reads.every(read => read.options.cacheName === cacheName));
  assert.deepEqual(reads.map(read => read.url), assets.map(asset => new URL(asset, 'https://fixture.test/').href));
  missing = true; const negative = await query(); assert.equal(negative.state, 'missing'); assert.equal(negative.missing, assets.length);
  fail = true; assert.equal((await query()).state, 'unknown');
});
