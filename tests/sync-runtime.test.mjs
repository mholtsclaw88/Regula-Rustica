import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { SyncEngine } from '../sync/engine.mjs';
import { LocalSyncState, SYNC_STORAGE_KEYS, syncDiagnosticSummary } from '../sync/local-state.mjs';
import { DOMAIN_ORDER, conflictPresentation } from '../sync/entities.mjs';
import { premiumSyncAvailable } from '../sync/premium-access.mjs';
import { SYNC_SUPPORT_BUILD, syncSupportReport, supportErrorCode } from '../sync/support-diagnostics.mjs';
import { pendingWorkSnapshot } from '../sync/pending-work.mjs';

Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
const source = (await readFile(new URL('../sync/runtime.mjs', import.meta.url), 'utf8')).replace(/^import .*;\n/gm, '');

test('changed household assets bypass old caches while sign-out and recovery modules retain their release URLs', async () => {
  const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
  const [html, bootstrap, runtime, worker] = await Promise.all(['index.html', 'app-bootstrap.mjs', 'sync/runtime.mjs', 'service-worker.js'].map(read));
  const householdVersion = 'household-person-release-v1', signoutVersion = 'signout-release-v1', recoveryVersion = 'sync-running-recovery-v1';
  const onboardingVersion = 'onboarding-focus-release-v1';
  const installationVersion = 'installation-readiness-v1';
  const guidanceVersion = 'cloud-guidance-v1';
  assert.ok(html.includes('app-bootstrap.mjs?v=' + guidanceVersion));
  assert.ok(worker.includes('app-bootstrap.mjs?v=' + guidanceVersion));
  for (const file of ['installation-status.mjs', 'installation-status.css']) assert.ok(worker.includes(file + '?v=' + installationVersion));
  assert.ok(bootstrap.includes('installation-status.mjs?v=' + installationVersion));
  assert.equal(html.match(/name="regula-offline-cache" content="([^"]+)"/)[1], worker.match(/const CACHE = '([^']+)'/)[1]);
  assert.ok(bootstrap.includes('cloud-auth.js?v=' + guidanceVersion));
  assert.ok(worker.includes('regula-rustica-notifications-v1-' + signoutVersion + '-' + householdVersion + '-onboarding-actions-release-v1-' + onboardingVersion));
  for (const path of ['styles.css','form-selector.js','records-relationships.js']) assert.ok(worker.includes(path + '?v=' + householdVersion), path + ' must be available offline');
  assert.ok(bootstrap.includes('app.js?v=' + guidanceVersion));
  for (const file of ['app.js','cloud-auth.js','cloud-auth.css']) assert.ok(worker.includes(file + '?v=' + guidanceVersion));
  assert.ok(html.includes('cloud-auth.css?v=' + guidanceVersion));
  for (const path of ['engine.mjs','local-state.mjs']) assert.ok(runtime.includes(path + '?v=' + recoveryVersion), path + ' must retain the current recovery release');
  for (const path of ['sync/engine.mjs','sync/local-state.mjs']) assert.ok(worker.includes(path + '?v=' + recoveryVersion), path + ' must be available offline');
  assert.ok(bootstrap.includes('sync/runtime.mjs?v=' + signoutVersion));
  for (const path of ['sync/runtime.mjs','sync/pending-work.mjs','chore-push-client.mjs']) assert.ok(worker.includes(path + '?v=' + signoutVersion));
});

class Element extends EventTarget {
  constructor() {
    super(); this.textContent = ''; this.dataset = {}; this.children = [];
    const classes = new Set();
    this.classList = { toggle: (key, on) => on ? classes.add(key) : classes.delete(key), add: key => classes.add(key), contains: key => classes.has(key) };
  }
  setAttribute() {}
  querySelector() { return this.svg ||= new Element(); }
  querySelectorAll() { return this.buttons || []; }
  append(...items) { this.children.push(...items); }
  appendChild(item) { this.append(item); }
  replaceChildren(...items) { this.children = items; }
}

async function runtime({ edits = false, online = true, premium = true, failDownload = false, normal = false, unbound = false } = {}) {
  const storage = { values: new Map(), getItem(key) { return this.values.get(key) ?? null; }, setItem(key, value) { this.values.set(key, value); } };
  const state = new LocalSyncState(storage);
  const homestead = crypto.randomUUID();
  if (!unbound) state.bind(homestead);
  const original = { records: [{ id: crypto.randomUUID(), name: 'Original local work' }] };
  const backup = await state.createVerifiedBackup(original, 'before-device-cloud-recovery');
  state.state.initialSyncState = { case: 'device-cloud-recovery', status: 'failed', backupId: backup.id, error: 'Storage quota exceeded' };
  let local = { records: [], settings: { homesteadName: 'Test' } };
  if (edits) {
    local.records.push({ id: crypto.randomUUID(), name: 'Newer local work', type: 'Animal', status: 'Active', identity: {}, stewardship: {} });
    state.enqueue({ table: 'records', type: 'create', localId: local.records[0].id, payload: { name: 'Newer local work' } });
  }
  if (normal) {
    state.state.initialSyncState = null;
    state.state.initialSyncCompleted = !unbound;
    if (!unbound) {
      const op=state.enqueue({table:'records',type:'create',localId:crypto.randomUUID(),payload:{name:'Synthetic protected work'}});
      state.fail(op,Object.assign(new Error('Synthetic rejection'),{code:'23503'}));
    }
  }
  state.save();
  const cloudRow = { id: crypto.randomUUID(), version: 2, type: 'animal', name: 'Cloud Daisy', status: 'Active', identity: {}, stewardship: {}, created_at: '2026-10-14T12:00:00.000Z', updated_at: '2026-10-14T12:00:00.000Z', deleted_at: null };
  const cloud = {
    writes: [], fail: failDownload,
    async counts() { return Object.fromEntries(DOMAIN_ORDER.map(table => [table, table === 'records' ? 1 : 0])); },
    reads: 0,
    async memberDirectory() { this.reads++; return []; },
    async *changes(table) {
      if (this.fail) throw new Error('Download connection failed');
      if (!normal && table === 'records') yield { rows: [cloudRow], cursor: { updatedAt: cloudRow.updated_at, id: cloudRow.id } };
    },
    async apply(operation) { this.writes.push(operation); throw new Error('Unexpected cloud write'); }
  };
  const elements = new Map();
  const document = new EventTarget();
  document.querySelector = selector => {
    if (!elements.has(selector)) elements.set(selector, new Element());
    return elements.get(selector);
  };
  document.createElement = () => new Element();
  document.visibilityState = 'visible';
  document.querySelector('#syncFirstActions').buttons = ['A', 'B', 'C', 'D', 'ABC'].map(cases => {
    const element = new Element(); element.dataset.cases = cases; return element;
  });
  const window = new EventTarget();
  let exports = 0;
  let confirmed = false;
  window.confirm = () => confirmed;
  window.RegulaRusticaLocal = { read: () => structuredClone(local), write: async value => { local = structuredClone(value); }, exportBackup: () => { exports++; } };
  const timers = new Map();
  const navigator = { onLine: online };
  const sandbox = vm.createContext({
    window, document, navigator, CustomEvent, structuredClone,
    SyncEngine, conflictPresentation, premiumSyncAvailable,
    LocalSyncState: class extends LocalSyncState { constructor() { super(storage); } },
    SupabaseSyncAdapter: class { constructor(client) { return client; } },
    syncDiagnosticSummary, SYNC_SUPPORT_BUILD, syncSupportReport, supportErrorCode, pendingWorkSnapshot,
    setInterval: () => {}, clearTimeout: id => timers.delete(id),
    setTimeout: callback => { const id = {}; timers.set(id, callback); return id; }
  });
  vm.runInContext(source, sandbox);
  const context = { homesteadId: homestead, session: { access_token: 'fixture-session' }, client: cloud, premium: premium ? { plan_key: 'premium', status: 'active' } : null };
  window.dispatchEvent(new CustomEvent('regula-rustica:cloud-context', { detail: context }));
  await vm.runInContext('connectPromise', sandbox);
  return {
    window, navigator, cloud, elements, sandbox, context, timers, local: () => local, storage, backup, homestead,
    state: () => JSON.parse(storage.getItem(SYNC_STORAGE_KEYS.state)),
    exports: () => exports, confirm: value => { confirmed = value; },
    async idle() { for (let i = 0; i < 100 && vm.runInContext('actionInProgress', sandbox); i++) await new Promise(resolve => setImmediate(resolve)); },
    async reconnect() {
      navigator.onLine = true; cloud.fail = false;
      window.dispatchEvent(new Event('online'));
      const callbacks = [...timers.values()]; timers.clear(); callbacks.forEach(callback => callback());
      await this.idle();
    }
  };
}

test('Premium on an already configured device resumes cloud recovery instead of showing setup', async () => {
  const h = await runtime();
  assert.equal(h.window.RegulaRusticaSync.isInitialized(), true);
  assert.equal(h.window.RegulaRusticaSync.getStatus().label, 'Synced');
  assert.equal(h.local().records[0].name, 'Cloud Daisy');
  assert.ok(h.elements.get('#syncFirstActions').classList.contains('hidden'));
  assert.ok(h.elements.get('#syncRecoveryActions').classList.contains('hidden'));
  assert.equal(h.state().initialSyncState.backupId, h.backup.id);
  assert.equal(h.cloud.writes.length, 0);
});

test('new local work pauses recovery with a usable retry action and requires confirmation', async () => {
  const h = await runtime({ edits: true });
  const status = h.window.RegulaRusticaSync.getStatus();
  assert.equal(status.recovery, true);
  assert.equal(status.label, 'Sync recovery');
  assert.equal(h.window.RegulaRusticaSync.isInitialized(), false);
  assert.ok(h.elements.get('#syncFirstActions').classList.contains('hidden'));
  const retry = h.elements.get('#syncRetryCloudRecovery');
  assert.equal(retry.textContent, 'Back up and retry cloud download');
  assert.equal(retry.disabled, false);
  retry.dispatchEvent(new Event('click')); await h.idle();
  assert.equal(h.exports(), 0);
  assert.equal(h.state().outbox.length, 1);
  assert.equal(h.local().records[0].name, 'Newer local work');
  h.confirm(true);
  retry.dispatchEvent(new Event('click')); retry.dispatchEvent(new Event('click'));
  await h.idle();
  assert.equal(h.exports(), 1);
  assert.equal(h.window.RegulaRusticaSync.isInitialized(), true);
  const backups = JSON.parse(h.storage.getItem(SYNC_STORAGE_KEYS.backups));
  assert.ok(backups.some(item => item.id === h.backup.id));
  assert.ok(backups.some(item => item.data.records.some(row => row.name === 'Newer local work')));
  assert.equal(h.cloud.writes.length, 0);
});

test('an interrupted recovery preserves its failure and retries after reconnecting', async () => {
  const h = await runtime({ failDownload: true });
  assert.equal(h.window.RegulaRusticaSync.getStatus().label, 'Sync recovery');
  assert.match(h.elements.get('#syncStatus').textContent, /Download connection failed/);
  assert.equal(h.elements.get('#syncRetryCloudRecovery').textContent, 'Retry cloud download');
  await h.reconnect();
  assert.equal(h.window.RegulaRusticaSync.getStatus().label, 'Synced');
  assert.equal(h.cloud.writes.length, 0);
});

test('recovery remains offline until connected and never bypasses the Premium gate', async () => {
  const offline = await runtime({ online: false });
  assert.equal(offline.window.RegulaRusticaSync.getStatus().state, 'offline');
  assert.equal(offline.elements.get('#syncRetryCloudRecovery').disabled, true);
  await offline.reconnect();
  assert.equal(offline.window.RegulaRusticaSync.getStatus().label, 'Synced');
  const paused = await runtime({ premium: false });
  assert.equal(paused.window.RegulaRusticaSync.getStatus().label, 'Sync paused');
  assert.equal(paused.window.RegulaRusticaSync.isInitialized(), false);
  assert.ok(paused.elements.get('#syncRecoveryActions').classList.contains('hidden'));
  assert.equal(paused.cloud.writes.length, 0);
});

// Use the real engine and durable state; only the cloud and DOM are synthetic.
for (const transition of ['mismatch','signout','account','session','valid-reconnect']) test('late attachment completion is inert after '+transition, async () => {
  const h=await runtime({normal:true});await h.reconnect();
  let finish;let attachmentCalls=0;
  h.window.RegulaRustica={syncLocalAttachments(){attachmentCalls++;return new Promise(resolve=>{finish=resolve;});}};
  vm.runInContext('startAttachmentSync()',h.sandbox);
  assert.equal(attachmentCalls,1);
  const next=transition==='signout'?null:{...h.context,session:{access_token:'synthetic-new-session',user:{id:transition==='account'?'another-user':'same-user'}},homesteadId:transition==='mismatch'?'different-home':h.homestead};
  h.window.dispatchEvent(new CustomEvent('regula-rustica:cloud-context',{detail:next}));
  await vm.runInContext('connectPromise',h.sandbox);
  const before=JSON.stringify(h.state()),reads=h.cloud.reads;
  finish();await new Promise(resolve=>setImmediate(resolve));await h.idle();
  assert.equal(vm.runInContext('attachmentRun',h.sandbox),null,'attachment latch is released');
  assert.equal(h.cloud.reads,reads,'old completion must not invoke any current engine');
  assert.equal(h.cloud.writes.length,0);assert.equal(JSON.stringify(h.state()),before);
  assert.equal(vm.runInContext('lastManualAttempt',h.sandbox),null);
  if(transition==='mismatch'||transition==='signout'){
    assert.equal(h.elements.get('#syncNow').disabled,true);
    for(const id of ['#syncNow','#syncResetFromCloud','#syncRetryCloudRecovery','#syncUpload','#syncDownload','#syncUseCloud','#syncInitializeEmpty'])h.elements.get(id).dispatchEvent(new Event('click'));
    await h.idle();assert.equal(JSON.stringify(h.state()),before);assert.equal(h.cloud.writes.length,0);assert.equal(h.cloud.reads,reads);assert.equal(h.exports(),0);
    assert.equal(vm.runInContext('lastManualAttempt',h.sandbox),null);
    assert.notEqual(h.window.RegulaRusticaSync.getStatus().label,'Synced');
    if(transition==='mismatch')assert.match(h.elements.get('#syncStatus').textContent,/different Homestead/);
  }
  if(next&&transition!=='mismatch'){
    // A deliberate current-context manual check works after the old completion.
    h.elements.get('#syncNow').dispatchEvent(new Event('click'));await h.idle();
    assert.ok(h.cloud.reads>reads);assert.equal(vm.runInContext('lastManualAttempt.outcome',h.sandbox),'completed_waiting');
    assert.equal(h.cloud.writes.length,1,'a deliberate retry reaches the valid current cloud adapter');
  }
});
test('same-context attachment follow-up still syncs and releases the attachment latch',async()=>{
  const h=await runtime({normal:true});await h.reconnect();let finish;
  h.window.RegulaRustica={syncLocalAttachments:()=>new Promise(resolve=>{finish=resolve;})};
  const before=JSON.stringify(h.state()),reads=h.cloud.reads;
  vm.runInContext('startAttachmentSync()',h.sandbox);finish();await new Promise(resolve=>setImmediate(resolve));await h.idle();
  assert.ok(h.cloud.reads>reads);assert.equal(h.cloud.writes.length,0);assert.equal(JSON.stringify(h.state()),before);assert.equal(vm.runInContext('attachmentRun',h.sandbox),null);
});
test('an absent device binding preserves the first-setup cloud inspection',async()=>{
  const h=await runtime({normal:true,unbound:true});
  assert.equal(vm.runInContext('cloudConnected()',h.sandbox),true);assert.equal(vm.runInContext('firstCase',h.sandbox),'B');
  assert.equal(h.state().homesteadId,null);assert.equal(h.cloud.writes.length,0);
});
test('offline and Premium-paused manual controls never record a false attempt',async()=>{
  for(const options of [{online:false},{premium:false}]){
    const h=await runtime({normal:true,...options}),before=JSON.stringify(h.state());
    h.elements.get('#syncNow').dispatchEvent(new Event('click'));await h.idle();
    assert.equal(vm.runInContext('lastManualAttempt',h.sandbox),null);assert.equal(h.cloud.reads,0);assert.equal(h.cloud.writes.length,0);assert.equal(JSON.stringify(h.state()),before);
  }
});

test('pending-work runtime query uses the live owner without queue writes or diagnostics changes',async()=>{
 const fixture=await runtime({normal:true});fixture.window.RegulaRusticaStorage=fixture.storage;
 const before=fixture.storage.getItem(SYNC_STORAGE_KEYS.state),diagnostics=fixture.window.RegulaRusticaSync.getStatus();
 const result=fixture.window.RegulaRusticaSync.getPendingWork(fixture.homestead);assert.equal(result.queued,1);assert.equal(result.hasPending,true);
 assert.equal(fixture.storage.getItem(SYNC_STORAGE_KEYS.state),before);assert.deepEqual(fixture.window.RegulaRusticaSync.getStatus(),diagnostics);
});
test('pending-work runtime query fails safe for unreadable or malformed native metadata',async()=>{
 const fixture=await runtime({normal:true});fixture.window.RegulaRusticaStorage={getItem:()=>'{bad',dirty:new Map([['retained','bytes']])};
 const result=fixture.window.RegulaRusticaSync.getPendingWork();assert.equal(result.unknown,true);assert.equal(result.uncommitted,true);
 fixture.window.RegulaRusticaStorage={getItem:()=>{throw Error('unreadable');}};assert.equal(fixture.window.RegulaRusticaSync.getPendingWork().unknown,true);
});
