import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
const require = createRequire(import.meta.url), root = new URL('../', import.meta.url);
const engine = process.env.STORAGE_TEST_BROWSER || 'chromium';
assert.ok(['chromium', 'webkit'].includes(engine));
let configSource = '';
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/cloud-runtime-config.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(configSource); return; }
  try {
    const file = new URL(`.${pathname === '/' ? '/index.html' : pathname}`, root);
    if (!file.href.startsWith(root.href)) throw Error('Invalid path');
    const bytes = await readFile(file);
    res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' })[extname(file.pathname)] || 'application/octet-stream' }); res.end(bytes);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}`, images = [], measurements = [];
const browser = await require('playwright')[engine].launch({ headless: true });
async function open(config, width = 390, mode = 'missing', onboarding = null) {
  configSource = config === undefined ? '' : `window.REGULA_RUSTICA_CLOUD=${JSON.stringify(config)};`;
  // Runtime config responses are fresh synthetic inputs: workers are blocked here.
  // This does not assert server provisioning or refresh of an existing worker's optional config cache.
  const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block', acceptDownloads: true });
  await context.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.112.1/+esm', r => r.fulfill({ contentType: 'text/javascript', body: `window.guidanceSDKExecuted++; export function createClient(){window.guidanceClients++; ${mode === 'failure' ? "throw Error('Synthetic configured initialization failure');" : 'return window.guidanceClient;'} }` }));
  await context.addInitScript(({ onboarding, mode }) => {
    window.guidanceSDKExecuted = 0; window.guidanceClients = 0; window.guidanceCalls = [];
    const stamp = '2026-12-13T00:00:00Z';
    const session = mode === 'no-home' ? { access_token: 'synthetic-guidance', user: { id: 'guidance-user', email: 'guidance@example.test' } } : null;
    window.guidanceClient = { auth: { async getSession() { window.guidanceCalls.push('getSession'); return { data: { session } }; }, onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; } }, async rpc(name) { window.guidanceCalls.push(name); return { data: null }; } };
    if (sessionStorage.getItem('guidance-seeded')) return;
    sessionStorage.setItem('guidance-seeded', '1');
    localStorage.setItem('regulaRusticaV5', JSON.stringify({ schemaVersion: 14,
      settings: { homesteadName: 'Synthetic Maple Farm', homesteadMotto: 'Retained synthetic identity', homesteadLocation: 'Fixture valley', identityPending: { version: 1, activeHomesteadId: 'synthetic-home', homesteads: { 'synthetic-home': { identity: { homesteadName: 'Pending shared identity' }, savedAt: stamp } } }, onboarding: onboarding || { version: 1, completed: true, step: 8 } },
      records: [{ id: 'guidance-maple', name: 'Maple', type: 'Animal', status: 'Active', identity: { species: 'Cattle', purpose: 'Dairy', managedAs: 'Individual' }, stewardship: {}, createdAt: stamp, updatedAt: stamp }],
      ledger: [{ id: 'guidance-ledger', kind: 'expense', description: 'Synthetic feed', amount: 12.5, date: '2026-12-13', createdAt: stamp, updatedAt: stamp }],
      tasks: [], people: [], documents: [], attachments: [], events: [], notes: [], ledgerAllocations: [], relationships: [], assignments: [], calendarEvents: [], yieldEntries: [], choreWindows: [] }));
    localStorage.setItem('regulaRusticaSyncV1', JSON.stringify({ schemaVersion: 1, deviceId: 'guidance-device', enabled: false, homesteadId: null, initialSyncCompleted: false, outbox: [{ id: 'guidance-pending', table: 'records', entityId: 'guidance-maple', status: 'pending', payload: { name: 'Retained pending Maple' } }], conflicts: [], entities: {}, failedOperations: [], cursors: {} }));
  }, { onboarding, mode });
  const page = await context.newPage(), errors = [], requests = [], downloads = [];
  page.on('pageerror', e => errors.push(e.message)); page.on('request', r => requests.push(r.url())); page.on('download', d => downloads.push(d));
  await page.goto(url); await page.waitForFunction(() => window.RegulaRusticaSync && !document.querySelector('.device-storage-startup'));
  await page.evaluate(() => window.RegulaRusticaStorage.flush());
  return { context, page, errors, requests, downloads };
}
async function panel(page) { await page.locator('button[data-view=settings]:visible').click(); await page.locator('[data-settings-category=cloud]').click(); }
async function account(page) { await page.locator('.account-cloud-overview [data-account-cloud-open=accountCloudAccountDetails]').focus(); await page.keyboard.press('Enter'); }
const copies = page => page.evaluate(async () => ({ local: window.RegulaRusticaLocal.read(), persisted: [...(await window.RegulaRusticaStorage.backend.readAll())].sort(([a], [b]) => a.localeCompare(b)), blob: await (await window.RegulaRusticaDocuments.readLocal('guidance-attachment')).blob.text() }));
async function seedAttachment(page) {
  await page.evaluate(async () => { const data = window.RegulaRusticaLocal.read(); const attachment = await window.RegulaRusticaDocuments.saveLocal(new File(['exact synthetic attachment bytes\n'], 'guidance.pdf', { type: 'application/pdf' }), { attachmentId: 'guidance-attachment', recordId: 'guidance-maple' }); data.attachments.push(attachment); window.RegulaRusticaLocal.write(data, 'browser-fixture'); await window.RegulaRusticaStorage.flush(); });
}
async function geometry(page, selector, label) {
  await page.locator(selector).scrollIntoViewIfNeeded();
  const g = await page.locator(selector).evaluate(n => { const r = n.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); const rect = s => { const el = document.querySelector(s); return el?.getClientRects().length ? el.getBoundingClientRect().toJSON() : null; }; return { rect: r.toJSON(), hit: n === top || n.contains(top), overflow: document.documentElement.scrollWidth > innerWidth, width: innerWidth, height: innerHeight, header: rect('body > header.top'), navigation: rect('.nav'), footer: rect('.mobile-primary-nav'), documentFooter: rect('.footer'), cyril: rect('#cellarerDeskToggle'), modal: n.closest('dialog')?.matches(':modal') || false, owner: n.closest('dialog')?.id || null, ownerBounds: n.closest('dialog')?.getBoundingClientRect().toJSON() || null, focus: document.activeElement === n }; });
  assert.ok(g.rect.height >= 44, label + ' height'); assert.ok(g.rect.x >= 0 && g.rect.right <= g.width && g.rect.y >= 0 && g.rect.bottom <= g.height, label + ' viewport'); assert.equal(g.hit, true, label + ' actual center hit'); assert.equal(g.overflow, false);
  if (g.modal) { assert.ok(g.rect.x >= Math.max(0, g.ownerBounds.x) && g.rect.right <= Math.min(g.width, g.ownerBounds.right) && g.rect.y >= Math.max(0, g.ownerBounds.y) && g.rect.bottom <= Math.min(g.height, g.ownerBounds.bottom), label + ' native owner viewport bounds'); }
  // Background navigation is inert beneath a native modal. Foreground hit testing
  // and native owner bounds establish reachability there; background rectangles do not.
  else for (const obstacle of [g.header, g.navigation, g.footer, g.documentFooter, g.cyril].filter(Boolean)) assert.ok(g.rect.right <= obstacle.x || g.rect.x >= obstacle.right || g.rect.bottom <= obstacle.y || g.rect.y >= obstacle.bottom, label + ' obstacle clearance');
  measurements.push({ label, ...g });
}
async function capture(page, width, state) {
  const out = process.env.GUIDANCE_CAPTURES; if (!out) return;
  await mkdir(out, { recursive: true }); const file = resolve(out, `${engine}-${width}-${state}.png`); await page.screenshot({ path: file });
  images.push({ engine, width, state, file, sha256: createHash('sha256').update(await readFile(file)).digest('hex') });
}
try {
  for (const width of [360, 390, 1440]) {
    const { context, page, errors, requests, downloads } = await open(undefined, width);
    try {
      await seedAttachment(page); await panel(page); const before = await copies(page); assert.equal(before.blob, 'exact synthetic attachment bytes\n'); assert.equal(before.local.settings.homesteadName, 'Synthetic Maple Farm'); assert.equal(before.local.settings.identityPending.homesteads['synthetic-home'].identity.homesteadName, 'Pending shared identity');
      assert.match(await page.locator('#accountCloudNextDetail').textContent(), /person who provided this app/);
      await page.locator('#accountCloudNextAction').focus(); await geometry(page, '#accountCloudNextAction', `${width} overview action`); await capture(page, width, 'overview');
      await account(page); assert.equal(await page.locator('#accountCloudAccountDetails').evaluate(n => n.matches(':modal')), true);
      assert.match(await page.locator('#cloudAccountIntroduction').textContent(), /person who manages this app/); assert.equal(await page.locator('#cloudAuthForm').isVisible(), false);
      await page.locator('#cloudUnconfiguredBackups').focus(); await geometry(page, '#cloudUnconfiguredBackups', `${width} account action`); await capture(page, width, 'missing-account');
      await page.keyboard.press('Enter'); await page.locator('#accountCloudBackupDetails').waitFor({ state: 'visible' }); assert.equal(await page.locator('#accountCloudAccountDetails').isVisible(), false);
      assert.equal(downloads.length, 0); await capture(page, width, 'backups');
      await page.keyboard.press('Escape'); await page.locator('#accountCloudAccountDetails').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#cloudUnconfiguredBackups').evaluate(n => document.activeElement === n), true); await capture(page, width, 'returned-account');
      for (let i = 0; i < 3; i++) { await page.locator('#cloudUnconfiguredBackups').click(); await page.locator('#accountCloudBackupDetails [data-account-cloud-close]').click(); await page.locator('#cloudUnconfiguredBackups').waitFor({ state: 'visible' }); assert.equal(await page.locator('dialog[open]').count(), 1); }
      assert.equal(await page.locator('#accountCloudAccountDetails').count(), 1); assert.equal(await page.locator('#accountCloudBackupDetails').count(), 1); assert.equal(downloads.length, 0); await page.locator('#cloudUnconfiguredBackups').click(); const download = page.waitForEvent('download'); await page.locator('#exportData').click(); const exported = await download; const raw = await readFile(await exported.path(), 'utf8'); assert.deepEqual(JSON.parse(raw), before.local); assert.equal(raw, JSON.stringify(before.local, null, 2));
      assert.deepEqual(await copies(page), before); await page.locator('#accountCloudBackupDetails [data-account-cloud-close]').click(); await page.locator('#cloudUnconfiguredBackups').waitFor({ state: 'visible' }); await page.keyboard.press('Escape');
      await page.locator('#accountCloudAccountDetails').waitFor({ state: 'hidden' }); await page.waitForFunction(() => document.activeElement === document.querySelector('.account-cloud-overview [data-account-cloud-open=accountCloudAccountDetails]')); assert.equal(await page.locator('dialog[open]').count(), 0); assert.equal(await page.locator('.account-cloud-overview [data-account-cloud-open=accountCloudAccountDetails]').evaluate(n => document.activeElement === n), true);
      await page.locator('#accountCloudNextAction').focus(); await page.keyboard.press('Enter'); await page.locator('#accountCloudBackupDetails').waitFor({ state: 'visible' }); await page.keyboard.press('Escape'); await page.locator('#accountCloudBackupDetails').waitFor({ state: 'hidden' }); await page.waitForFunction(() => document.activeElement === document.querySelector('#accountCloudNextAction')); assert.equal(await page.locator('#accountCloudNextAction').evaluate(n => document.activeElement === n), true);
      assert.deepEqual(await page.evaluate(() => [window.guidanceSDKExecuted, window.guidanceClients, window.guidanceCalls]), [0, 0, []]); assert.equal(requests.some(u => /supabase|fixture\.invalid/.test(u)), false); assert.deepEqual(errors, []);
      await page.reload(); await page.waitForFunction(() => window.RegulaRusticaSync && !document.querySelector('.device-storage-startup')); await page.evaluate(() => window.RegulaRusticaStorage.flush()); assert.deepEqual(await copies(page), before);
      console.log(`PASS ${width}: native guidance/backups, keyboard focus/close, repeated opens, 44px/viewport/hit clearance, exact UI backup JSON and local identity/pending/attachment persistence`);
    } finally { await context.close(); }
  }
  for (const config of [{}, { url: 'https://fixture.invalid' }, { publishableKey: 'synthetic-key' }]) {
    const { context, page, requests, errors } = await open(config); try {
      await panel(page); await account(page); assert.equal(await page.locator('#cloudUnconfiguredGuidance').isVisible(), true); assert.equal(await page.locator('#cloudAuthForm').isVisible(), false); assert.equal(await page.locator('#accountCloudDeviceState').textContent(), 'Local only'); assert.notEqual(await page.locator('#accountCloudPremiumState').textContent(), 'Active');
      assert.deepEqual(await page.evaluate(() => [window.guidanceSDKExecuted, window.guidanceClients, window.guidanceCalls]), [0, 0, []]); assert.equal(requests.some(u => /supabase|fixture\.invalid/.test(u)), false); assert.deepEqual(errors, []); console.log('PASS partial/empty config ' + JSON.stringify(Object.keys(config)) + ': no SDK execution/client/auth/RPC, no false connected/Premium/sync state');
    } finally { await context.close(); }
  }
  for (const mode of ['signed-out', 'failure', 'no-home']) {
    const { context, page, errors } = await open({ url: 'https://fixture.invalid', publishableKey: 'synthetic-key' }, 390, mode); try {
      await panel(page); await account(page); assert.equal(await page.locator('#cloudUnconfiguredGuidance').isVisible(), false); assert.match(await page.locator('#cloudAccountIntroduction').textContent(), /Sign in to connect/);
      if (mode === 'failure') { assert.match(await page.locator('#cloudStatus').textContent(), /Synthetic configured initialization failure/); assert.equal(await page.locator('#accountCloudNextAction').textContent(), 'Review account'); }
      else { await page.waitForFunction(() => Boolean(window.REGULA_RUSTICA_CLOUD_CONTEXT)); assert.equal(await page.locator('#cloudAuthForm').isVisible(), mode === 'signed-out'); if (mode === 'no-home') { assert.equal(await page.locator('#cloudOnboarding').isVisible(), true); assert.equal(await page.locator('#accountCloudNextTitle').textContent(), 'Connect your Homestead'); } }
      assert.deepEqual(errors, []); console.log('PASS configured ' + mode + ': separate truthful path, no missing-config guidance (fresh synthetic config, workers blocked)');
    } finally { await context.close(); }
  }
  const { context, page, errors } = await open(undefined, 390, 'missing', { version: 1, completed: false, dismissed: false, step: 0 });
  try { await page.locator('#onboardingReturningSignIn').click(); await page.locator('#cloudUnconfiguredBackups').waitFor({ state: 'visible' }); assert.equal(await page.locator('#onboarding').isVisible(), false); assert.equal(await page.evaluate(() => window.RegulaRusticaLocal.read().settings.onboarding.dismissed), true); await page.keyboard.press('Escape'); console.log('RETURN_FOCUS', await page.evaluate(() => document.activeElement.outerHTML)); await page.locator('#accountCloudAccountDetails').waitFor({ state: 'hidden' }); await page.waitForFunction(() => { const target = document.querySelector('#settingCloud h2'); return document.activeElement === target && target.getClientRects().length > 0 && !target.closest('[inert], [hidden], dialog:not([open])'); }); assert.deepEqual(errors, []); console.log('PASS returning-account onboarding exit preserves dismissal and useful close focus'); } finally { await context.close(); }
  if (process.env.GUIDANCE_CAPTURES) { await writeFile(resolve(process.env.GUIDANCE_CAPTURES, `${engine}-manifest.json`), JSON.stringify(images, null, 2)); await writeFile(resolve(process.env.GUIDANCE_CAPTURES, `${engine}-geometry.json`), JSON.stringify(measurements, null, 2)); }
} finally { await browser.close(); await new Promise(r => server.close(r)); }

