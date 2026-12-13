import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { waitForControlledWorker } from './helpers/controlled-worker.mjs';

const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
const engine = process.env.STORAGE_TEST_BROWSER || 'chromium';
const shots = [], measurements = [];
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/cloud-runtime-config.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    res.end('window.REGULA_RUSTICA_CLOUD_CONFIG={};');
    return;
  }
  try {
    const file = new URL(`.${pathname === '/' ? '/index.html' : pathname}`, root);
    if (!file.href.startsWith(root.href)) throw Error('Invalid path');
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png' })[extname(file.pathname)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('Not found'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await require('playwright')[engine].launch({ headless: true });

async function ready(page) {
  await page.waitForFunction(() => window.RegulaRustica && window.RegulaRusticaSync && !document.querySelector('.device-storage-startup'));
  await page.evaluate(() => window.RegulaRusticaStorage.flush());
  await waitForControlledWorker(page);
}

async function active(page, step) {
  await page.locator(`#onboarding:not(.hidden) [data-onboarding-step="${step}"]:not(.hidden)`).waitFor();
  await page.evaluate(() => Promise.all(document.querySelector('#onboarding').getAnimations({ subtree: true }).map(animation => animation.finished)));
}

async function open(step, width) {
  const context = await browser.newContext({ viewport: { width, height: 844 } });
  await context.route('https://**/*', route => route.abort());
  // Same synthetic saved fixture as baseline; normalize and commit before comparison.
  await context.addInitScript(step => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', 'yes');
    const stamp = '2026-11-17T00:00:00Z', home = '00000000-0000-4000-8000-000000000001';
    localStorage.setItem('regulaRusticaV5', JSON.stringify({ schemaVersion: 14, settings: {
      homesteadName: 'Saved local Homestead', homesteadMotto: 'Retained local motto', homesteadLocation: 'Fixture valley', homesteadLogoCrop: { x: 23, y: 54, zoom: 1.2 },
      identityPending: { version: 1, activeHomesteadId: home, homesteads: { [home]: { identity: { homesteadName: 'Saved pending shared identity', homesteadMotto: 'Pending motto', homesteadLocation: 'Pending location', homesteadLogo: null, homesteadLogoCrop: { x: 50, y: 50, zoom: 1 } }, savedAt: stamp } } },
      onboarding: { version: 1, step, mode: 'local', completed: false, dismissed: false }
    }, records: [{ id: 'kept-record', name: 'Barn work', type: 'Work', status: 'Active', identity: { workType: 'Maintenance' }, stewardship: {}, createdAt: stamp, updatedAt: stamp }], people: [{ id: 'kept-person', personType: 'child', displayName: 'Alex household person', createdAt: stamp, updatedAt: stamp }], tasks: [], documents: [], attachments: [], notes: [], events: [], ledger: [], ledgerAllocations: [], relationships: [], assignments: [], calendarEvents: [], yieldEntries: [], choreWindows: [] }));
  }, step);
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await ready(page);
  await page.evaluate(() => window.RegulaRusticaLocal.write(window.RegulaRusticaLocal.read(), 'sync'));
  await active(page, step);
  return { context, page, errors };
}

const state = page => page.evaluate(() => window.RegulaRusticaLocal.read());
const domain = data => { const value = structuredClone(data); delete value.settings.onboarding; return value; };
async function durable(page) {
  await page.evaluate(() => window.RegulaRusticaStorage.flush());
  const copies = await page.evaluate(async () => ({ working: window.RegulaRusticaLocal.read(), committed: JSON.parse((await window.RegulaRusticaStorage.backend.readAll()).get('regulaRusticaV5')) }));
  assert.deepEqual(copies.committed, copies.working);
  return copies.working;
}

function primary(page, step) {
  if (step === 1) return page.locator('[data-onboarding-step="1"] [data-onboarding-next]');
  if (step === 2) return page.locator('#onboardingHomesteadForm button[type=submit]');
  if (step === 3) return page.locator('#onboardingModeContinue');
  if (step === 8) return page.locator('#onboardingFinish');
  return page.locator(`[data-onboarding-step="${step}"] [data-onboarding-next]`);
}

async function measure(page, step, width) {
  assert.equal(await page.locator('#onboardingLater').count(), 1);
  const later = page.locator('#onboardingLater');
  if ([1, 8].includes(step)) assert.equal(await later.isVisible(), false);
  else {
    assert.equal(await later.getAttribute('type'), 'button');
    assert.equal(await later.evaluate(node => Number(node.closest('[data-onboarding-step]')?.dataset.onboardingStep)), step);
    assert.equal(await later.evaluate(node => node.parentElement.matches('.onboarding-actions') && node.parentElement.firstElementChild === node), true);
  }
  await primary(page, step).evaluate(node => {
    const shell = document.querySelector('#onboarding');
    if (node.id === 'onboardingFinish') shell.scrollTop = shell.scrollHeight;
    else (node.closest('.onboarding-actions') || node).scrollIntoView({ block: 'center' });
  });
  const geometry = await page.evaluate(step => {
    const shell = document.querySelector('#onboarding'), screen = shell.querySelector(`[data-onboarding-step="${step}"]`), main = shell.querySelector('.onboarding-main');
    const rect = node => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
    const nodes = step === 1 ? [...screen.querySelectorAll('button')] : [...screen.querySelectorAll('.onboarding-actions > .btn, #onboardingExplorePremium')].filter(node => !node.classList.contains('hidden'));
    const form = step === 2 ? rect(document.querySelector('#onboardingHomesteadForm')) : null;
    const style = getComputedStyle(main), bounds = rect(main);
    return { step, scrollTop: shell.scrollTop, scrollHeight: shell.scrollHeight, clientHeight: shell.clientHeight, header: rect(shell.querySelector('.onboarding-top')), main: bounds,
      paddedBounds: { left: bounds.left + parseFloat(style.paddingLeft), right: bounds.right - parseFloat(style.paddingRight) }, form, activeElement: document.activeElement.id,
      duplicateIds: [...shell.querySelectorAll('[id]')].map(node => node.id).filter((id, i, ids) => ids.indexOf(id) !== i),
      rows: nodes.map(node => {
        const r = rect(node), points = [[.5, .5], [.25, .25], [.75, .75]];
        return { id: node.id, text: node.textContent.trim(), ...r, position: getComputedStyle(node).position,
          hits: points.map(([x, y]) => { const hit = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y); return { x: r.left + r.width * x, y: r.top + r.height * y, id: hit?.closest('button')?.id || '', exposed: hit?.closest('button') === node }; }) };
      }) };
  }, step);
  measurements.push({ engine, width, ...geometry });
  assert.deepEqual(geometry.duplicateIds, []);
  assert.ok(geometry.rows.length >= ([1, 5, 6, 7].includes(step) ? 3 : 2));
  for (const row of geometry.rows) {
    assert.ok(row.height >= 44 && row.width >= 44, `${row.text}: 44px target`);
    assert.ok(row.left >= geometry.paddedBounds.left - .1 && row.right <= geometry.paddedBounds.right + .1, `${row.text}: padded screen width`);
    if (geometry.form) assert.ok(row.left >= geometry.form.left && row.right <= geometry.form.right, `${row.text}: form width`);
    assert.ok(row.top >= geometry.header.bottom + 2 && row.bottom <= 842, `${row.text}: viewport and sticky header clearance`);
    assert.equal(row.hits.every(hit => hit.exposed), true, `${row.text}: exposed native hit points`);
    assert.notEqual(row.position, 'fixed');
  }
  for (let i = 0; i < geometry.rows.length; i++) for (let j = i + 1; j < geometry.rows.length; j++) {
    const a = geometry.rows[i], b = geometry.rows[j];
    assert.equal(Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)), 0);
  }
  if (![1, 8].includes(step)) {
    assert.equal(geometry.rows[0].id, 'onboardingLater');
    assert.equal(await primary(page, step).evaluate(node => node.parentElement.lastElementChild === node), true);
  }
  if (step === 8) {
    assert.equal(geometry.rows[0].id, 'onboardingFinish');
    assert.ok(geometry.rows[0].height >= 48);
    assert.equal(await page.evaluate(() => Boolean(document.querySelector('#onboardingFinish').compareDocumentPosition(document.querySelector('.onboarding-premium-invitation')) & Node.DOCUMENT_POSITION_FOLLOWING)), true);
  }
  return geometry;
}

async function capture(page, state, width, geometry = null) {
  if (!process.env.ONBOARDING_SCREENSHOTS) return;
  const directory = resolve(process.env.ONBOARDING_SCREENSHOTS);
  await mkdir(directory, { recursive: true });
  const file = `${directory}/${state}-${width}.png`;
  await page.screenshot({ path: file });
  shots.push({ file, sha256: createHash('sha256').update(await readFile(file)).digest('hex'), engine, state, width, height: 844, geometry, ui: await page.evaluate(() => ({ onboarding: window.RegulaRusticaLocal.read().settings.onboarding, focusedId: document.activeElement.id, laterCount: document.querySelectorAll('#onboardingLater').length })) });
  await writeFile(`${directory}/manifest.json`, JSON.stringify(shots, null, 2));
}

try {
  let scenarios = 0;
  for (const width of [360, 390, 1440]) for (const step of [1, 2, 3, 5, 6, 7, 8]) {
    const { context, page, errors } = await open(step, width);
    try {
      const original = await durable(page);
      const geometry = await measure(page, step, width);
      await capture(page, `step${step}-actions`, width, geometry);
      if (step === 1) {
        await primary(page, step).focus(); await page.keyboard.press('Enter'); await active(page, 2);
        assert.deepEqual(domain(await durable(page)), domain(original));
      } else if (step === 8) {
        await primary(page, step).focus(); await page.keyboard.press('Enter');
        await page.locator('#onboarding').waitFor({ state: 'hidden' });
        assert.equal((await durable(page)).settings.onboarding.completed, true);
        assert.deepEqual(domain(await state(page)), domain(original));
        await page.reload(); await ready(page);
        assert.equal(await page.locator('#onboarding').isVisible(), false);
      } else {
        if (step === 2) await page.locator('#onboardingHomesteadName').fill('Unsubmitted identity input');
        await page.locator('#onboardingLater').click();
        await page.locator('#onboarding').waitFor({ state: 'hidden' });
        const dismissed = await durable(page);
        assert.deepEqual(domain(dismissed), domain(original));
        assert.deepEqual(dismissed.settings.onboarding, { ...original.settings.onboarding, dismissed: true });
        await page.reload(); await ready(page);
        assert.deepEqual(await state(page), dismissed);
        await page.locator('#onboardingResumeButton').click(); await active(page, step);
        assert.deepEqual((await state(page)).settings.onboarding, { ...original.settings.onboarding, dismissed: false });
        await page.locator('#onboardingLater').focus(); await page.keyboard.press('Enter');
        await page.locator('#onboarding').waitFor({ state: 'hidden' });
        assert.deepEqual(domain(await durable(page)), domain(original));
        await page.locator('#onboardingResumeButton').focus(); await page.keyboard.press('Enter'); await active(page, step);
        const next = step === 3 ? 5 : step + 1;
        await primary(page, step).click(); await active(page, next);
        assert.deepEqual(domain(await durable(page)), domain(original));
        await page.locator('#onboardingBack').click(); await active(page, step);
        await page.locator('#onboardingLater').focus(); await page.keyboard.press('Tab');
        if ([5, 6, 7].includes(step)) await page.keyboard.press('Tab');
        assert.equal(await primary(page, step).evaluate(node => document.activeElement === node), true);
        await page.keyboard.press('Enter'); await active(page, next);
        assert.deepEqual(domain(await durable(page)), domain(original));
      }
      assert.deepEqual(errors, []);
      scenarios++;
      console.log(`PASS ${engine} ${width}px step${step}: visible 44px actions, pointer/keyboard flow, committed identity/domain and reload/resume semantics`);
    } finally { await context.close(); }
  }
  for (const width of [360, 390, 1440]) for (const route of ['account', 'premium']) {
    const { context, page, errors } = await open(route === 'account' ? 1 : 8, width);
    try {
      const before = await durable(page);
      const exit = page.locator(route === 'account' ? '#onboardingReturningSignIn' : '#onboardingExplorePremium');
      await exit.scrollIntoViewIfNeeded();
      assert.ok(await exit.evaluate(node => { const r = node.getBoundingClientRect(); return r.height >= 44 && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') === node; }));
      await exit.click();
      await page.locator('#onboarding').waitFor({ state: 'hidden' });
      const dialog = route === 'account' ? '#accountCloudAccountDetails' : '#accountCloudPremiumDetails';
      await page.locator(dialog).waitFor({ state: 'visible' });
      assert.deepEqual(domain(await durable(page)), domain(before));
      const onboarding = (await state(page)).settings.onboarding;
      assert.equal(route === 'account' ? onboarding.dismissed : onboarding.completed, true);
      await page.locator(dialog + ' h3').first().scrollIntoViewIfNeeded();
      await capture(page, `${route}-exit`, width, await page.locator(dialog).evaluate(node => { const r = node.getBoundingClientRect(); return { id: node.id, top: r.top, bottom: r.bottom, visible: getComputedStyle(node).display !== 'none' }; }));
      assert.deepEqual(errors, []);
      scenarios++;
      console.log(`PASS ${engine} ${width}px optional ${route}: intended local dialog and exact saved identity/domain`);
    } finally { await context.close(); }
  }
  assert.equal(scenarios, 27);
  console.log(`PASS ${engine}: ${scenarios} complete onboarding scenarios. Existing sign-out-pending suite owns pending-work/sign-out preservation; modal focus containment remains separate.`);
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  if (process.env.ONBOARDING_GEOMETRY) await writeFile(resolve(process.env.ONBOARDING_GEOMETRY), JSON.stringify(measurements, null, 2));
}
