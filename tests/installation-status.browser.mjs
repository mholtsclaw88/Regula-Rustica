import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { waitForControlledWorker } from './helpers/controlled-worker.mjs';
const require = createRequire(import.meta.url), root = new URL('../', import.meta.url);
const engine = process.env.STORAGE_TEST_BROWSER || 'chromium';
const source = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');
const cacheName = source.match(/const CACHE = '([^']+)'/)[1];
const shots = [], evidence = [];
const browser = await require('playwright')[engine].launch({ headless: true, ...(process.env.INSTALLATION_EXECUTABLE ? { executablePath: process.env.INSTALLATION_EXECUTABLE } : {}) });
const deferred = () => { let release; const promise = new Promise(r => release = r); return { promise, release }; };
async function serverFor(mode = 'current') {
  const gate = deferred(), requested = deferred();
  const state = { mode, delayReply: false, replyRequested: deferred(), replyGate: deferred(), source };
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/offline-status-reply-gate') { state.replyRequested.release(); await state.replyGate.promise; res.end('released'); return; }
    if (pathname === '/icons/icon-512-maskable.png' && ['delayed', 'failed'].includes(state.mode)) {
      requested.release(); await gate.promise;
      if (state.mode === 'failed') { res.writeHead(503); res.end('deliberate required cache failure'); return; }
    }
    if (pathname === '/cloud-runtime-config.js') { res.setHeader('Content-Type', 'text/javascript'); res.end('window.REGULA_RUSTICA_CLOUD_CONFIG={};'); return; }
    try {
      const file = new URL(`.${pathname === '/' ? '/index.html' : pathname}`, root);
      if (!file.href.startsWith(root.href)) throw Error('Invalid path');
      let bytes = await readFile(file);
      if (pathname === '/service-worker.js') {
        if (state.mode === 'older') bytes = Buffer.from("self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));");
        else if (state.delayReply) bytes = Buffer.from(state.source.replace('const responses = await Promise.all', "await fetch('./offline-status-reply-gate'); const responses = await Promise.all"));
      }
      res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' })[extname(file.pathname)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(bytes);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  let closed = false;
  return { state, gate, requested, url: `http://127.0.0.1:${server.address().port}`, stop: async () => { if (closed) return; closed = true; gate.release(); state.replyGate.release(); await new Promise(r => server.close(r)); } };
}
async function open(server, { unavailable = false, standalone = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(({ unavailable, standalone }) => {
    if (unavailable) delete Object.getPrototypeOf(navigator).serviceWorker;
    if (standalone) Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
    if (sessionStorage.getItem('installation-seeded')) return;
    sessionStorage.setItem('installation-seeded', '1');
    localStorage.setItem('regulaRusticaV5', JSON.stringify({ schemaVersion: 14,
      settings: { homesteadName: 'Installation fixture', onboarding: { version: 1, completed: true, step: 8 } },
      records: [{ id: 'installation-maple', name: 'Maple', type: 'Animal', status: 'Active', identity: { species: 'Cattle', purpose: 'Dairy', managedAs: 'Individual' }, stewardship: {}, createdAt: '2026-12-13T00:00:00.000Z', updatedAt: '2026-12-13T00:00:00.000Z' }],
      ledger: [{ id: 'installation-ledger', description: 'Synthetic installation fixture', kind: 'expense', amount: 2, date: '2026-12-13', createdAt: '2026-12-13T00:00:00.000Z', updatedAt: '2026-12-13T00:00:00.000Z' }],
      tasks: [], people: [], documents: [], attachments: [], events: [], notes: [], ledgerAllocations: [], relationships: [], assignments: [], calendarEvents: [], yieldEntries: [], choreWindows: [] }));
  }, { unavailable, standalone });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.url); await appReady(page); await panel(page);
  return { context, page, errors };
}
async function appReady(page) {
  await page.waitForFunction(() => window.RegulaRusticaSync && !document.querySelector('.device-storage-startup'));
  await page.evaluate(() => window.RegulaRusticaStorage.flush());
}
async function panel(page) {
  await page.locator('button[data-view=settings]:visible').first().click();
  await page.locator('[data-settings-category=about]').click();
  await page.locator('#settingAbout').waitFor({ state: 'visible' });
}
async function status(page, state) {
  try { await page.waitForFunction(state => document.querySelector('#installationStatus').dataset.state === state, state, { timeout: 12000 }); }
  catch (error) {
    console.error('STATUS_DIAGNOSTICS', JSON.stringify(await page.evaluate(async () => ({ state: document.querySelector('#installationStatus')?.dataset.state, text: document.querySelector('#installationOfflineStatus')?.textContent, controller: navigator.serviceWorker?.controller?.state, caches: await caches.keys(), meta: document.querySelector('meta[name="regula-offline-cache"]')?.content }))));
    throw error;
  }
}
async function copies(page) { return page.evaluate(async () => ({ working: JSON.stringify(window.RegulaRusticaLocal.read()), committed: [...(await window.RegulaRusticaStorage.backend.readAll())].sort(([a], [b]) => a.localeCompare(b)) })); }
async function capture(page, state, label = 'native worker/cache observation') {
  const directory = process.env.INSTALLATION_SCREENSHOTS;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  const widths = process.env.INSTALLATION_EXECUTABLE ? [1440] : [360, 390, 1440];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    if (state === 'checking') await page.locator('#installationCheckAgain').click();
    const selector = state === 'help-expanded' ? '#installationHelp a' : '#installationOfflineStatus';
    await page.locator(selector).first().evaluate(node => node.scrollIntoView({ block: 'center' }));
    const ui = await page.evaluate(() => {
      const rect = node => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }; };
      return { viewport: { width: innerWidth, height: innerHeight }, overflow: document.documentElement.scrollWidth > innerWidth,
        status: document.querySelector('#installationOfflineStatus').textContent, mode: document.querySelector('#installationWindowMode').textContent,
        state: document.querySelector('#installationStatus').dataset.state,
        header: rect(document.querySelector('header')), navigation: rect(document.querySelector('.nav')), cyril: rect(document.querySelector('#cellarerAssistantButton') || document.querySelector('.nav')),
        controls: [...document.querySelectorAll('#settingAbout #installationCheckAgain, #installationHelp summary, #installationHelp a')].filter(n => n.getClientRects().length).map(n => ({ text: n.textContent, rect: rect(n) })) };
    });
    assert.equal(ui.overflow, false);
    if (state === 'checking') assert.equal(ui.state, 'checking');
    const path = resolve(directory, `${state}-${width}.png`);
    await page.screenshot({ path }); shots.push({ path, state, width, engine, browserVersion: browser.version(), label, ui });
    await writeFile(resolve(directory, 'manifest.json'), JSON.stringify(shots, null, 2));
  }
}
async function geometry(page) {
  const results = [];
  for (const width of [360, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    for (const selector of ['#installationCheckAgain', '#installationHelp summary', '#installationHelp a']) {
      const nodes = page.locator(selector);
      for (let i = 0; i < await nodes.count(); i++) {
        const node = nodes.nth(i); if (!await node.isVisible()) continue;
        await node.evaluate(n => n.scrollIntoView({ block: 'center' }));
        const bounds = await node.evaluate(n => { const r = n.getBoundingClientRect(); return { text: n.textContent, x: r.x, right: r.right, y: r.y, bottom: r.bottom, height: r.height, hit: n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) }; });
        assert.ok(bounds.height >= 44 && bounds.x >= 0 && bounds.right <= width && bounds.y >= 0 && bounds.bottom <= 844 && bounds.hit, JSON.stringify(bounds));
        results.push({ width, ...bounds });
      }
    }
  }
  return results;
}
async function caseRun(mode, options, run) {
  const server = await serverFor(mode); let fixture;
  try { fixture = await open(server, options); await run(fixture, server); assert.deepEqual(fixture.errors, []); }
  finally { server.gate.release(); server.state.replyGate.release(); await fixture?.context.close(); await server.stop(); }
}
try {
  if (process.env.INSTALLATION_EXECUTABLE) {
    await caseRun('current', {}, async ({ page }) => { await waitForControlledWorker(page); await status(page, 'ready'); await capture(page, 'branded-panel', 'native Windows branded browser panel; no OS installation'); });
  } else {
    await caseRun('delayed', {}, async ({ page }, server) => {
      await server.requested.promise;
      assert.equal(await page.evaluate(() => navigator.serviceWorker.controller), null);
      await status(page, 'checking'); await capture(page, 'checking', 'native required-asset server gate delays precache');
      server.gate.release(); await waitForControlledWorker(page); await status(page, 'ready');
      const before = await copies(page), cachesBefore = await page.evaluate(() => caches.keys());
      await capture(page, 'ready-browser-window');
      assert.equal(await page.locator('#installationWindowMode').textContent(), 'Opened in a browser window.');
      assert.equal(await page.locator('#installationOfflineStatus').getAttribute('role'), 'status');
      assert.equal(await page.locator('#installationOfflineStatus').getAttribute('aria-atomic'), 'true');
      await page.locator('#installationCheckAgain').focus(); await page.keyboard.press('Enter'); await status(page, 'ready');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'installationCheckAgain');
      await page.evaluate(() => { for (let i = 0; i < 10; i++) document.querySelector('#installationCheckAgain').click(); });
      await status(page, 'ready');
      assert.equal(await page.locator('#installationOfflineStatus').getAttribute('aria-busy'), 'false');
      await page.locator('#installationHelp summary').focus(); await page.keyboard.press('Enter');
      assert.equal(await page.locator('#installationHelp').getAttribute('open'), '');
      // WebKit's native default skips links with Tab; Option/Alt+Tab includes
      // them, matching Safari's alternate keyboard navigation convention.
      await page.keyboard.press(engine === 'webkit' ? 'Alt+Tab' : 'Tab'); assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Chrome installation help (opens a new tab)');
      await capture(page, 'help-expanded'); evidence.push({ geometry: await geometry(page) });
      assert.deepEqual(await copies(page), before, 'read-only check/help preserves exact working and committed bytes');
      assert.deepEqual(await page.evaluate(() => caches.keys()), cachesBefore, 'status does not create/delete cache names');
      await server.stop(); const response = await page.reload(); await appReady(page); await panel(page); await status(page, 'ready');
      assert.equal(response.fromServiceWorker(), true); assert.deepEqual(await copies(page), before, 'stopped-origin reload preserves all synthetic committed/working values');
      await capture(page, 'offline-reload', 'native origin stopped; worker-served reload; browser connection signal remains independent');
      const fresh = await browser.newContext(), negative = await fresh.newPage(); await assert.rejects(negative.goto(server.url)); await fresh.close();
      evidence.push({ stoppedOrigin: true, responseFromWorker: response.fromServiceWorker(), exactSavedCopiesSHA256: createHash('sha256').update(JSON.stringify(before)).digest('hex') });
    });
    await caseRun('current', {}, async ({ page }) => {
      await waitForControlledWorker(page); await status(page, 'ready'); const before = await copies(page);
      await page.evaluate(async key => { const cache = await caches.open(key); await cache.delete(new URL('./icons/icon-192.png', location.href).href); }, cacheName);
      await page.locator('#installationCheckAgain').click(); await status(page, 'missing');
      await page.evaluate(async key => { await caches.open('unrelated-complete-copy'); await caches.delete(key); }, cacheName);
      const names = await page.evaluate(() => caches.keys());
      await page.locator('#installationCheckAgain').click(); await status(page, 'missing');
      await capture(page, 'missing-cache', 'deliberately deleted required cache; unrelated cache cannot establish readiness');
      await page.locator('#installationCheckAgain').click(); await status(page, 'missing');
      assert.deepEqual(await page.evaluate(() => caches.keys()), names, 'missing cache is not recreated');
      assert.deepEqual(await copies(page), before);
    });
    await caseRun('current', { unavailable: true }, async ({ page }) => { await status(page, 'unavailable'); await capture(page, 'unavailable-readiness', 'injected absent serviceWorker API branch, not native browser capability'); });
    await caseRun('older', {}, async ({ page }, server) => {
      await waitForControlledWorker(page); await status(page, 'unknown'); const before = await copies(page);
      await capture(page, 'older-worker-unknown', 'native older controller intentionally serves no status protocol');
      server.state.mode = 'current';
      await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
      await status(page, 'ready'); assert.deepEqual(await copies(page), before);
      evidence.push({ olderControllerTimeoutAndNativeUpgrade: true });
    });
    await caseRun('current', { standalone: true }, async ({ page }) => {
      await waitForControlledWorker(page); await status(page, 'ready'); assert.equal(await page.locator('#installationWindowMode').textContent(), 'Opened as an app in this window.');
      await capture(page, 'emulated-standalone', 'injected navigator.standalone; not actual OS installation');
    });
    await caseRun('failed', {}, async ({ page }, server) => {
      await server.requested.promise; const before = await copies(page); server.gate.release(); await status(page, 'unknown');
      assert.equal(await page.evaluate(() => navigator.serviceWorker.controller), null);
      await page.locator('#installationCheckAgain').click(); await status(page, 'unknown'); assert.deepEqual(await copies(page), before);
      evidence.push({ deliberatelyFailedRequiredCaching: true, state: 'unknown', controller: null });
    });
    // Native replacement while the old controller's response is held in its
    // worker fetch. The prior ready observation must be invalidated immediately.
    const raceServer = await serverFor(); raceServer.state.delayReply = true; let race;
    try {
      race = await open(raceServer); await waitForControlledWorker(race.page); await raceServer.state.replyRequested.promise;
      const before = await copies(race.page);
      await race.page.evaluate(() => {
        window.installationPriorController = navigator.serviceWorker.controller;
        window.installationChangeObservations = [];
        navigator.serviceWorker.addEventListener('controllerchange', () => window.installationChangeObservations.push({
          changed: navigator.serviceWorker.controller !== window.installationPriorController,
          state: document.querySelector('#installationStatus').dataset.state
        }));
      });
      raceServer.state.delayReply = false;
      await race.page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
      // Activation may wait for the incumbent's extendable message event.
      // Release after update is fetched; the superseded request remains bounded
      // and cannot override the new controller's generation.
      raceServer.state.replyGate.release();
      // The incumbent is already activated; wait for the replacement identity.
      await race.page.waitForFunction(() => navigator.serviceWorker.controller !== window.installationPriorController && navigator.serviceWorker.controller?.state === 'activated');
      await race.page.locator('#installationCheckAgain').click();
      await status(race.page, 'ready');
      await race.page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      await status(race.page, 'ready'); assert.deepEqual(await copies(race.page), before);
      const changes = await race.page.evaluate(() => window.installationChangeObservations);
      assert.ok(changes.some(value => value.changed && value.state === 'checking'));
      evidence.push({ nativeUpdateRequestedWhilePriorReplyHeld: true, releaseBeforeActivation: true, controllerChanges: changes });
    } finally { raceServer.state.replyGate.release(); await race?.context.close(); await raceServer.stop(); }
    // A current worker serving a window tagged with a different release must
    // never report ready, even though this worker's own cache is complete.
    await caseRun('current', {}, async ({ page }) => {
      await waitForControlledWorker(page); await status(page, 'ready');
      const result = await page.evaluate(async () => { const { observeOfflineCopy } = await import('./installation-status.mjs?v=installation-readiness-v1'); return observeOfflineCopy({ container: navigator.serviceWorker, expectedCache: 'deliberately-old-window-release' }); });
      assert.equal(result.state, 'unknown'); evidence.push({ nativeMixedWindowWorkerReleaseRejected: true });
    });
  }
  if (process.env.INSTALLATION_SCREENSHOTS) await writeFile(resolve(process.env.INSTALLATION_SCREENSHOTS, 'evidence.json'), JSON.stringify(evidence, null, 2));
  console.log(`PASS ${engine} installation guidance: ${shots.length} captures; native lifecycle/cache/offline/data and labeled branch coverage`, JSON.stringify(evidence));
} finally { await browser.close(); }
