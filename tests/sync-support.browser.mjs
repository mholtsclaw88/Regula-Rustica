import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), root = new URL('../', import.meta.url);
const engine = process.env.STORAGE_TEST_BROWSER || 'chromium';
const directory = process.env.SYNC_SUPPORT_SCREENSHOTS, screenshots = [];
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/cloud-runtime-config.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end('window.REGULA_RUSTICA_CLOUD_CONFIG={};'); return; }
  try { const file = new URL(`.${path === '/' ? '/index.html' : path}`, root); if (!file.href.startsWith(root.href)) throw Error('Invalid path'); const content = await readFile(file); res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png' })[extname(file.pathname)] || 'application/octet-stream' }); res.end(content); } catch { res.writeHead(404); res.end('Not found'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}`;
let browser;
async function ready(page) { await page.waitForFunction(() => window.RegulaRusticaLocal && window.RegulaRusticaSync && !document.querySelector('.device-storage-startup')); }
async function capture(page, state) {
  if (!directory) return;
  if (process.env.SYNC_SUPPORT_CAPTURE_STATES && !process.env.SYNC_SUPPORT_CAPTURE_STATES.split(',').includes(state)) return;
  await mkdir(directory, { recursive: true });
  for (const width of [360,390,1440]) {
    if (state === 'diagnostic-pending' && width !== 360) continue;
    if (['private-no-schedule','private-unavailable'].includes(state) && width !== 360) continue;
    if (state === 'copy-support-result' && width !== 390) continue;
    await page.setViewportSize({width,height:844});
    if (state.startsWith('private-')) {
      await page.locator('#syncPrivateDateReview').evaluate(element=>element.scrollIntoView({block:'center',behavior:'instant'}));
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const controls=await page.locator('#syncPrivateDateRows').evaluate(element=>{const r=element.getBoundingClientRect(),header=document.querySelector('.account-cloud-dialog-head').getBoundingClientRect();return{selector:'#syncPrivateDateRows',bounds:r.toJSON(),clear:r.top>=header.bottom&&r.bottom<=innerHeight,hit:element.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))||document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===element};});
      assert.ok(controls.clear&&controls.hit,JSON.stringify({state,width,controls}));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      const file=directory+'/'+engine+'-'+state+'-'+width+'.png';await page.screenshot({path:file,animations:'disabled'});screenshots.push({path:file,state,width,controls:[controls]});continue;
    }
    await page.locator('#syncCopySupport').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const controls=await page.evaluate(()=>['#syncCopySupport','#syncSupportDetails > summary'].map(selector=>{
      const el=document.querySelector(selector),r=el.getBoundingClientRect(),head=document.querySelector('.account-cloud-dialog-head').getBoundingClientRect(),dialog=document.querySelector('#accountCloudDeviceDetails').getBoundingClientRect();
      const ceiling=Math.max(0,head.bottom),floor=Math.min(innerHeight,dialog.bottom);
      return {selector,bounds:r.toJSON(),ceiling,floor,clear:r.top>=ceiling&&r.bottom<=floor,hit:[.2,.5,.8].every(f=>{const hit=document.elementFromPoint(r.x+r.width*f,r.y+r.height/2);return hit===el||el.contains(hit);})};
    }));
    for(const c of controls)assert.ok(c.clear&&c.hit&&c.bounds.height>=44,JSON.stringify({state,width,control:c}));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    const path=directory+'/'+engine+'-'+state+'-'+width+'.png';await page.screenshot({path,animations:'disabled'});screenshots.push({path,state,width,controls});
  }
}

try {
  browser = await require('playwright')[engine].launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
  await context.addInitScript(() => { if (sessionStorage.getItem('synthetic-seeded')) return; sessionStorage.setItem('synthetic-seeded', 'yes'); localStorage.setItem('regulaRusticaV5', JSON.stringify({ schemaVersion: 14, settings: { homesteadName: 'Synthetic Test Homestead', onboarding: { version: 1, completed: true, step: 8 } }, records: [], tasks: [], people: [], documents: [], attachments: [], events: [], notes: [], ledger: [], ledgerAllocations: [], relationships: [], assignments: [], calendarEvents: [], yieldEntries: [], choreWindows: [] })); });
  await page.goto(url); await ready(page);
  const original = await page.evaluate(async () => {
    const { LocalSyncState } = await import('/sync/local-state.mjs'); const { toCloud, DOMAIN_ORDER, COLLECTIONS } = await import('/sync/entities.mjs');
    const stamp = '2026-10-01T12:00:00.000Z', recordId = crypto.randomUUID(), taskId = crypto.randomUUID();
    const data = window.RegulaRusticaLocal.read();
    data.records = [{ id: recordId, name: 'Synthetic Dairy Cow', type: 'Animal', status: 'Active', identity: { species: 'Cattle', purpose: 'Dairy' }, stewardship: {}, createdAt: stamp, updatedAt: stamp }];
    data.tasks = [{ id: taskId, recordId, title: 'Synthetic morning milking', status: 'completed', completed: true, completedAt: stamp, dueDate: '2026-10-01', yieldType: 'milk', createdAt: stamp, updatedAt: stamp }];
    data.yieldEntries = [{ id: crypto.randomUUID(), recordId, taskId, type: 'milk', session: 'morning', occurredAt: stamp, quantity: 2, unit: 'gal', details: 'Synthetic production', createdAt: stamp, updatedAt: stamp }];
    await window.RegulaRusticaLocal.write(data, 'sync');
    const normalized = window.RegulaRusticaLocal.read(), state = new LocalSyncState(window.RegulaRusticaStorage);
    state.bind(crypto.randomUUID()); state.state.initialSyncCompleted = true;
    for (const table of DOMAIN_ORDER) for (const row of normalized[COLLECTIONS[table]] || []) { const entity = state.entity(table, row.id); entity.cloudVersion = 1; entity.cloudRow = { ...toCloud(table, row, state), homestead_id: state.state.homesteadId, version: 1, created_at: row.createdAt, updated_at: row.updatedAt, deleted_at: row.deletedAt || null }; }
    const entry = normalized.yieldEntries[0], op = state.enqueue({ table: 'yield_entries', localId: entry.id, type: 'create', payload: toCloud('yield_entries', entry, state) });
    state.fail(op, Object.assign(new Error('Task belongs to another Homestead'), { code: '23503' }));
    const entity = state.entity('tasks', taskId); entity.cloudId = crypto.randomUUID(); entity.cloudRow.id = entity.cloudId;
    state.save(); await state.flush();
    return { operation: op, canonical: entity.cloudId, localTaskId: taskId, homestead: state.state.homesteadId };
  });
  await page.reload(); await ready(page);
  assert.equal(await page.evaluate(() => JSON.parse(window.RegulaRusticaStorage.getItem('regulaRusticaSyncV1')).outbox[0].lastErrorCode), '23503');
  const connectFixture = original => {
    window.yieldFixture = { calls: [] }; window.supportFixture={mode:'reject',copied:null,denyCopy:false,diagnosticReads:[],holdDiagnosticHome:true}; Object.defineProperty(navigator,'clipboard',{configurable:true,value:{async writeText(text){if(window.supportFixture.denyCopy)throw Error('Synthetic clipboard denial');window.supportFixture.copied=text;}}});
    const client = {
      from(table) {
        let fields;const filters=[];
        const diagnostic = async()=>{
          window.supportFixture.diagnosticReads.push({table,fields,filters});
          if(table==='homesteads'){
            if(window.supportFixture.holdDiagnosticHome)await new Promise(resolve=>{window.releaseDiagnosticHome=resolve;});
            return{data:{id:original.homestead,timezone:'America/New_York'},error:null};
          }
          return{data:[{id:original.operation.payload.details.task_id,homestead_id:original.homestead,deleted_at:null,record_id:original.operation.payload.record_id,yield_type:'milk',legacy_routine_type:null,due_date:Object.hasOwn(window.supportFixture,'diagnosticTaskDue')?window.supportFixture.diagnosticTaskDue:'2026-10-02',available_from:null}],error:window.supportFixture.diagnosticTaskError?{message:'PRIVATE task failure'}:null};
        };
        const query = { select(value) { fields=value;return this; }, eq(...args) {filters.push(['eq',...args]);return this;}, in(...args){filters.push(['in',...args]);return this;}, is(...args) {filters.push(['is',...args]);return this;}, or() { return this; }, order() { return this; }, limit() { return this; }, maybeSingle(){return diagnostic();}, then(resolve, reject) { if(fields?.includes('legacy_routine_type:'))return diagnostic().then(resolve,reject);window.supportFixture.reads=(window.supportFixture.reads||0)+1; if(window.supportFixture.holdPull){window.supportFixture.holdPull=false;return new Promise(done=>{window.releaseSupportPull=()=>done({data:null,error:{code:'FETCH',message:'PRIVATE old-context connection failure'}});}).then(resolve,reject);}return Promise.resolve({ data: [], count: 0, error: null }).then(resolve, reject); } }; return query;
      },
      async rpc(name, args) {
        window.yieldFixture.calls.push({ name, args }); if(window.supportFixture.mode==='reject')return {data:null,error:{code:'23503',message:'Task belongs to another Homestead'}}; if(window.supportFixture.mode==='conflict')return {data:{status:'conflict',row:{...args.operation_payload,id:args.target_id,homestead_id:original.homestead,version:4}},error:null};
        if (name !== 'apply_housekeeping_sync_operation' || args.target_table !== 'yield_entries') throw Error('Unexpected synthetic cloud mutation');
        const durable = (await window.RegulaRusticaStorage.backend.readAll()).get('regulaRusticaSyncV1');
        const op = JSON.parse(durable).outbox.find(item => item.rowId === args.target_id);
        if (op.idempotencyKey !== args.operation_key || op.payload.details.task_id !== original.canonical) throw Error('Repair was not durably committed');
        return { data: { status: 'applied', row: { ...args.operation_payload, id: args.target_id, homestead_id: original.homestead, version: 1 } }, error: null };
      }
    };
    const context = { client, session: { access_token: 'synthetic-session', user: { id: 'synthetic-user' } }, homesteadId: original.homestead, role: 'steward', homesteadIdentity: { name: 'Synthetic Test Homestead' }, premium: { plan_key: 'premium', status: 'active', ends_at: null } };
    window.REGULA_RUSTICA_CLOUD_CONTEXT = context; window.dispatchEvent(new CustomEvent('regula-rustica:cloud-context', { detail: context }));
  };
  // Hold the unrelated zero-work attachment completion before connection can start it.
  // Its finalizer otherwise starts a new valid background run after the manual failure.
  await page.evaluate(async () => {
    const { SyncEngine } = await import('/sync/engine.mjs?v=sync-running-recovery-v1');
    const sync = SyncEngine.prototype.sync;
    window.supportStartupFixture = { automaticStarted: 0, automaticSettled: 0 };
    // Observe the real scheduled foreground run, including its final reconciliation.
    SyncEngine.prototype.sync = function (options) {
      const automatic = options?.retryBlocked === false;
      if (automatic) window.supportStartupFixture.automaticStarted++;
      return sync.call(this, options).then(result => {
        if (automatic) window.supportStartupFixture.automaticSettled++;
        return result;
      }, error => {
        if (automatic) window.supportStartupFixture.automaticSettled++;
        throw error;
      });
    };
    const syncAttachments = window.RegulaRustica.syncLocalAttachments;
    window.supportAttachmentFixture = { result: null };
    window.RegulaRustica.syncLocalAttachments = async (...args) => {
      window.supportAttachmentFixture.result = await syncAttachments(...args);
      return new Promise(() => {}); // This document is discarded after the failed-manual phase.
    };
  });
  await page.evaluate(connectFixture, original);
  await page.locator('button[data-view=settings]:visible').click(); await page.locator('[data-settings-category=cloud]').click(); await page.locator('[data-account-cloud-open=accountCloudDeviceDetails]').click();
  await page.locator('#syncNow').waitFor({ state: 'visible' }); await page.waitForFunction(() => !document.querySelector('#syncNow').disabled && document.querySelector('#syncConflicts').textContent.includes('23503'));
  // Establish the stable idle generation before opening details starts its held read.
  // A legitimate startup busy transition must invalidate private facts, so it is
  // tested separately rather than overlapping this bounded-cache reuse assertion.
  await page.waitForFunction(() => window.supportStartupFixture.automaticStarted > 0
    && window.supportStartupFixture.automaticSettled === window.supportStartupFixture.automaticStarted
    && !document.querySelector('#syncNow').disabled);
  const summary=page.locator('#syncSupportDetails > summary');
  await summary.focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('#syncSupportDetails').open);
  assert.match(await page.locator('#syncSupportSummary').textContent(),/yield-date-review-v1.*Not attempted/);
  await capture(page,'retained-rejection');
  const copy=async()=>{await page.locator('#syncCopySupport').click();return JSON.parse(await page.evaluate(()=>window.supportFixture.copied));};
  const first=await copy();assert.equal(first.yieldChanges[0].taskLinkCheck,'PROVEN_CANONICAL_TASK_CHANGE');
  const idle = await copy();
  assert.equal(idle.activity.actionInProgress,false); assert.equal(idle.activity.engineRunning,false);
  assert.equal(idle.yieldChanges[0].attempts,1); assert.equal(await page.evaluate(()=>window.yieldFixture.calls.length),0);
  // The new diagnostic consumes only protected reads; preserve every durable
  // key, local working copy, queued request and separately stored attachment.
  await page.waitForFunction(() => window.supportAttachmentFixture.result !== null);
  const attachmentId=await page.evaluate(async()=>{
    const id=crypto.randomUUID();await window.RegulaRusticaDocuments.saveLocal(new File([new Uint8Array([0,10,128,255,37,80,68,70])],'synthetic-diagnostic.pdf',{type:'application/pdf'}),{attachmentId:id,recordId:crypto.randomUUID()});return id;
  });
  const snapshotPreservedBytes=async()=>page.evaluate(async id=>({durable:[...(await window.RegulaRusticaStorage.backend.readAll())].sort(([a],[b])=>a.localeCompare(b)),local:JSON.stringify(window.RegulaRusticaLocal.read()),attachment:[...new Uint8Array(await(await window.RegulaRusticaDocuments.readLocal(id)).blob.arrayBuffer())],calls:window.yieldFixture.calls.length}),attachmentId);
  const diagnosticBefore=await snapshotPreservedBytes();
  const firstGesture=await page.evaluate(()=>{window.supportFixture.copied=null;document.querySelector('#syncCopySupport').click();return{immediate:Boolean(window.supportFixture.copied),report:JSON.parse(window.supportFixture.copied),reads:window.supportFixture.diagnosticReads.length};});
  assert.equal(firstGesture.immediate,true,'clipboard invoked in the click gesture before any await');assert.equal(firstGesture.report.yieldChanges[0].taskComparisonBasis,'UNKNOWN');assert.equal(firstGesture.reads,1);
  assert.match(await page.locator('#syncSupportCopyStatus').textContent(),/pending/);
  await capture(page,'diagnostic-pending');
  await page.evaluate(()=>{window.supportFixture.holdDiagnosticHome=false;window.releaseDiagnosticHome();});
  await page.waitForFunction(()=>document.querySelector('#syncSupportCopyStatus').textContent.includes('Linked Task check finished'));
  const checked=await copy();assert.equal(checked.yieldChanges[0].taskComparisonBasis,'FRESH_CANONICAL');assert.equal(checked.yieldChanges[0].recordMatch,'MATCH');assert.equal(checked.yieldChanges[0].yieldTypeMatch,'MATCH');assert.equal(checked.yieldChanges[0].workDateMatch,'MISMATCH');
  assert.equal(checked.yieldChanges[0].serverEffectiveCreateTaskMatchesCanonical,'MATCH');assert.equal(checked.yieldChanges[0].taskReferencesAgree,'MATCH');
  await copy();assert.equal(await page.evaluate(()=>window.supportFixture.diagnosticReads.length),2,'duplicate clicks reuse the bounded read result');
  assert.deepEqual(await snapshotPreservedBytes(),diagnosticBefore);
  const queries=await page.evaluate(()=>window.supportFixture.diagnosticReads);
  assert.deepEqual(queries.map(q=>q.table),['homesteads','tasks']);assert.equal(queries[0].fields,'id,timezone');assert.ok(queries[1].fields.includes('legacy_routine_type:recurrence_rule->>routineType'));assert.ok(queries[1].filters.some(f=>f[0]==='in'&&f[1]==='id'&&f[2].length===1));
  for(const secret of [original.homestead,original.canonical,original.operation.payload.record_id,original.operation.payload.details.task_id,'America/New_York','Synthetic production','synthetic-session'])assert.equal(JSON.stringify(checked).includes(secret),false);
  const privatePanel=page.locator('#syncPrivateDateReview');await privatePanel.waitFor({state:'visible'});assert.match(await privatePanel.textContent(),/2026-10-01/);assert.match(await privatePanel.textContent(),/2026-10-02/);
  assert.doesNotMatch(JSON.stringify(checked),/2026-10-01|2026-10-02/);assert.equal(await privatePanel.locator('button,a,input,select').count(),0);
  await capture(page,'private-dates');
  await page.evaluate(()=>{window.supportFixture.denyCopy=true;});await page.locator('#syncCopySupport').click();await page.waitForFunction(()=>!document.querySelector('#syncSupportCopyText').hidden);
  assert.doesNotMatch(await page.locator('#syncSupportCopyText').inputValue(),/2026-10-01|2026-10-02|America\/New_York|PRIVATE/);assert.match(await privatePanel.textContent(),/2026-10-01/);assert.deepEqual(await snapshotPreservedBytes(),diagnosticBefore);
  await page.evaluate(()=>{window.supportFixture.denyCopy=false;});await copy();
  const reopenPrivate=async()=>{await page.evaluate(()=>{const details=document.querySelector('#syncSupportDetails');details.open=false;details.dispatchEvent(new Event('toggle'));});assert.equal(await page.locator('#syncPrivateDateRows').textContent(),'');await page.evaluate(()=>{const details=document.querySelector('#syncSupportDetails');details.open=true;details.dispatchEvent(new Event('toggle'));});await page.waitForFunction(()=>document.querySelector('#syncSupportCopyStatus').textContent.includes('Linked Task check finished'));};
  await page.evaluate(()=>{window.supportFixture.diagnosticTaskDue=null;});await reopenPrivate();assert.match(await privatePanel.textContent(),/No scheduled day/);assert.doesNotMatch(await privatePanel.textContent(),/Today/);await capture(page,'private-no-schedule');
  const noScheduleCopy=await copy();assert.doesNotMatch(JSON.stringify(noScheduleCopy),/2026-10-01|No scheduled day/);
  await page.evaluate(()=>{window.supportFixture.diagnosticTaskError=true;});await reopenPrivate();assert.match(await privatePanel.textContent(),/Unavailable/);assert.doesNotMatch(await privatePanel.textContent(),/2026-10-01|2026-10-02|No scheduled day/);await capture(page,'private-unavailable');
  assert.deepEqual(await snapshotPreservedBytes(),diagnosticBefore);
  const before=await page.evaluate(()=>window.RegulaRusticaStorage.getItem('regulaRusticaSyncV1'));
  await page.waitForFunction(() => window.supportAttachmentFixture.result !== null);
  assert.deepEqual(await page.evaluate(() => window.supportAttachmentFixture.result), { synced: 0, failed: 0 });
  const durableBeforeFailure = await page.evaluate(async () => (await window.RegulaRusticaStorage.backend.readAll()).get('regulaRusticaSyncV1'));
  await page.evaluate(async () => {
    const { SyncEngine } = await import('/sync/engine.mjs?v=sync-running-recovery-v1');
    const reconcile = SyncEngine.prototype.reconcileUntrackedLocalChanges;
    let fail = true;
    // Fail the real engine's startup read; support/UI reads stay portable across browsers.
    SyncEngine.prototype.reconcileUntrackedLocalChanges = function (...args) {
      const read = this.readLocal;
      this.readLocal = () => { if (fail) { fail = false; throw Object.assign(new Error('PRIVATE synthetic working-copy failure'), { code: 'DEVICE_STORAGE_READ' }); } return read(); };
      try { return reconcile.apply(this, args); } finally { this.readLocal = read; }
    };
  });
  await page.locator('#syncNow').click();await page.waitForFunction(()=>!document.querySelector('#syncNow').disabled&&document.querySelector('#syncLatestAttempt').textContent.includes('working copy'));
  assert.match(await page.locator('#syncConflicts').textContent(),/23503/);assert.doesNotMatch(await page.locator('#syncLatestAttempt').textContent(),/PRIVATE/);
  const failed=await copy();assert.equal(failed.lastManualAttempt.outcome,'failed');assert.equal(failed.lastManualAttempt.errorCode,'DEVICE_STORAGE_READ');assert.equal(failed.yieldChanges[0].attempts,1);assert.equal(await page.evaluate(()=>window.yieldFixture.calls.length),0);
  assert.equal(failed.activity.engineRunning,false); assert.equal(failed.activity.actionInProgress,false);
  assert.equal(await page.evaluate(()=>window.RegulaRusticaStorage.getItem('regulaRusticaSyncV1')),before);
  assert.equal(await page.evaluate(async () => (await window.RegulaRusticaStorage.backend.readAll()).get('regulaRusticaSyncV1')),durableBeforeFailure);
  const preserved = JSON.parse(before).outbox[0], durablePreserved = JSON.parse(durableBeforeFailure).outbox[0];
  assert.equal(durablePreserved.idempotencyKey,preserved.idempotencyKey); assert.deepEqual(durablePreserved.payload,preserved.payload);
  await capture(page,'latest-failure');
  // A failed idle attempt must disappear visibly on connection change, before Copy/toggle refreshes anything.
  const failedReset=await page.evaluate(()=>{const next={...window.REGULA_RUSTICA_CLOUD_CONTEXT,homesteadId:crypto.randomUUID()};window.dispatchEvent(new CustomEvent('regula-rustica:cloud-context',{detail:next}));return {hidden:document.querySelector('#syncLatestAttempt').hidden,text:document.querySelector('#syncLatestAttempt').textContent,summary:document.querySelector('#syncSupportSummary').textContent,status:document.querySelector('#syncStatus').textContent};});
  assert.equal(failedReset.hidden,true);assert.equal(failedReset.text,'');assert.match(failedReset.summary,/for this connection: Not attempted/);assert.match(failedReset.status,/different Homestead/);
  // Independent server-rejection scenario starts from the same durable queue in a fresh document.
  await page.reload();await ready(page);await page.evaluate(connectFixture,original);
  await page.locator('button[data-view=settings]:visible').click();await page.locator('[data-settings-category=cloud]').click();await page.locator('[data-account-cloud-open=accountCloudDeviceDetails]').click();await summary.click();await page.waitForFunction(()=>!document.querySelector('#syncNow').disabled);
  await page.locator('#syncNow').click();await page.waitForFunction(()=>!document.querySelector('#syncNow').disabled&&document.querySelector('#syncSupportSummary').textContent.includes('Finished checking')).catch(async error=>{console.log(await page.evaluate(()=>({status:document.querySelector('#syncStatus').textContent,support:document.querySelector('#syncSupportSummary').textContent,latest:document.querySelector('#syncLatestAttempt').textContent,calls:window.yieldFixture.calls})));throw error;});
  const rejected=await copy();assert.equal(rejected.lastManualAttempt.outcome,'completed_waiting');assert.equal(rejected.yieldChanges[0].lastErrorCode,'23503');assert.ok(rejected.yieldChanges[0].attempts>1);assert.equal(rejected.yieldChanges[0].taskLinkCheck,'TASK_LINK_UNCHANGED');assert.equal(await page.locator('#syncLatestAttempt').isVisible(),false);
  await capture(page,'current-rejection');
  await context.setOffline(true);await page.waitForFunction(()=>navigator.onLine===false);await page.waitForFunction(()=>document.querySelector('#syncNow').disabled);
  const offline=await copy();assert.equal(offline.connection.online,false);await capture(page,'offline');
  await context.setOffline(false);await page.waitForFunction(()=>navigator.onLine===true);await page.waitForFunction(()=>!document.querySelector('#syncNow').disabled);
  await page.evaluate(()=>{window.supportFixture.mode='conflict';});await page.locator('#syncNow').click();await page.waitForFunction(()=>!document.querySelector('#syncNow').disabled&&document.querySelector('#syncConflicts [data-choice]'));
  const waiting=await copy();assert.equal(waiting.lastManualAttempt.outcome,'completed_waiting');assert.equal(waiting.unresolvedConflicts,1);await capture(page,'completed-waiting');
  await page.locator('#syncCopySupport').focus();await page.keyboard.press('Enter');assert.match(await page.locator('#syncSupportCopyStatus').textContent(),/copied/);
  const reportText=await page.evaluate(()=>window.supportFixture.copied);
  for(const secret of [original.homestead,original.localTaskId,original.canonical,original.operation.localId,original.operation.rowId,'synthetic-session','synthetic-user','Synthetic Dairy Cow','Synthetic production'])assert.ok(!reportText.includes(secret));
  await page.evaluate(()=>{window.supportFixture.denyCopy=true;});await page.locator('#syncCopySupport').focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>!document.querySelector('#syncSupportCopyText').hidden);
  assert.match(await page.locator('#syncSupportCopyStatus').textContent(),/Copy is unavailable/);assert.equal(await page.locator('#syncSupportCopyText').evaluate(el=>el===document.activeElement&&el.selectionEnd===el.value.length),true);assert.doesNotMatch(await page.locator('#syncSupportCopyStatus').textContent(),/details copied/);
  await capture(page,'copy-support-result');
  // Current report is recomputed across a changed context, without sending or altering the queued work.
  const durableBefore=await page.evaluate(()=>window.RegulaRusticaStorage.getItem('regulaRusticaSyncV1'));
  const completedReset=await page.evaluate(()=>{const context={...window.REGULA_RUSTICA_CLOUD_CONTEXT,homesteadId:crypto.randomUUID()};window.REGULA_RUSTICA_CLOUD_CONTEXT=context;window.dispatchEvent(new CustomEvent('regula-rustica:cloud-context',{detail:context}));return {hidden:document.querySelector('#syncLatestAttempt').hidden,text:document.querySelector('#syncLatestAttempt').textContent,summary:document.querySelector('#syncSupportSummary').textContent,status:document.querySelector('#syncStatus').textContent};});
  assert.equal(completedReset.hidden,true);assert.equal(completedReset.text,'');assert.match(completedReset.summary,/for this connection: Not attempted/);assert.match(completedReset.status,/different Homestead/);
  await page.locator('#syncCopySupport').click();const mismatch=JSON.parse(await page.locator('#syncSupportCopyText').inputValue());assert.equal(mismatch.connection.contextMatches,false);assert.equal(mismatch.connection.engineConnected,false);assert.equal(mismatch.lastManualAttempt,null);assert.equal(await page.evaluate(()=>window.RegulaRusticaStorage.getItem('regulaRusticaSyncV1')),durableBefore);
  // A deferred old attempt must not attach its result or failure to a new connection.
  const beforeReconnectReads=await page.evaluate(()=>window.supportFixture.reads||0);
  await page.evaluate(original=>{const next={...window.REGULA_RUSTICA_CLOUD_CONTEXT,homesteadId:original.homestead};window.REGULA_RUSTICA_CLOUD_CONTEXT=next;window.dispatchEvent(new CustomEvent('regula-rustica:cloud-context',{detail:next}));},original);
  await page.waitForFunction(previous=>(window.supportFixture.reads||0)>previous,beforeReconnectReads);await page.waitForFunction(()=>!document.querySelector('#syncNow').disabled);await page.evaluate(()=>{window.supportFixture.holdPull=true;window.RegulaRustica={...window.RegulaRustica,syncLocalAttachments:()=>new Promise(()=>{})};});await page.locator('#syncNow').click();await page.waitForFunction(()=>typeof window.releaseSupportPull==='function');
  await page.locator('#syncCopySupport').click();const busy=JSON.parse(await page.locator('#syncSupportCopyText').inputValue());assert.equal(busy.activity.actionInProgress,true);assert.equal(busy.activity.engineRunning,true);assert.equal(busy.syncNow.prerequisite,'BUSY');assert.equal(busy.lastManualAttempt.outcome,'running');
  await page.evaluate(()=>{const next={...window.REGULA_RUSTICA_CLOUD_CONTEXT,homesteadId:crypto.randomUUID(),session:{access_token:'PRIVATE changed token',user:{id:'PRIVATE changed account'}}};window.REGULA_RUSTICA_CLOUD_CONTEXT=next;window.dispatchEvent(new CustomEvent('regula-rustica:cloud-context',{detail:next}));window.releaseSupportPull();});
  await page.waitForFunction(()=>{
    document.querySelector('#syncCopySupport').click();
    try { return JSON.parse(document.querySelector('#syncSupportCopyText').value).activity.actionInProgress === false; } catch { return false; }
  });
  assert.equal(await page.locator('#syncNow').isDisabled(),true);await page.locator('#syncCopySupport').click();const afterLate=JSON.parse(await page.locator('#syncSupportCopyText').inputValue());assert.equal(afterLate.activity.actionInProgress,false);assert.equal(afterLate.lastManualAttempt,null);assert.equal(afterLate.syncNow.disabled,true);assert.equal(afterLate.syncNow.prerequisite,'CONTEXT_MISMATCH');assert.equal(afterLate.connection.contextMatches,false);assert.equal(afterLate.connection.engineConnected,false);assert.equal(await page.locator('#syncLatestAttempt').isVisible(),false);assert.match(await page.locator('#syncSupportSummary').textContent(),/for this connection: Not attempted/);assert.doesNotMatch(JSON.stringify(afterLate),/PRIVATE/);
  assert.deepEqual(errors, []);
  if(directory)await writeFile(directory+'/'+engine+'-manifest.json',JSON.stringify(screenshots,null,2));
  console.log('PASS '+engine+': retained23503 + new pre-upload failure, failed/completed-waiting manual results, privacy, current context, offline, keyboard copy and denied clipboard selection fallback; '+screenshots.length+' viewport captures');
  await context.close();
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
