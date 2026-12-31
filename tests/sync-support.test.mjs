import test from 'node:test';
import assert from 'node:assert/strict';
import { syncSupportReport, supportErrorCode, yieldRepairReason, yieldTaskComparison } from '../sync/support-diagnostics.mjs';
function fixture() {
  const op = { table: 'yield_entries', type: 'create', localId: 'yield-secret', homesteadId: 'home-secret', status: 'blocked', attempts: 1, lastErrorCode: '23503', payload: { task_id: 'task-secret', details: { task_id: 'task-secret', notes: 'private-notes' }, quantity: 17 } };
  const local = { yieldEntries: [{ id: op.localId, taskId: 'task-secret' }], tasks: [{ id: 'task-secret' }] };
  const state = { homesteadId: op.homesteadId, enabled: true, initialSyncCompleted: true, entities: { 'tasks:task-secret': { cloudId: 'canonical-secret', cloudRow: { id: 'canonical-secret', homestead_id: op.homesteadId } } }, outbox: [op], conflicts: [] };
  return { op, local, state };
}
test('support report is an explicit bounded allowlist, including unknown-code and raw-object privacy', () => {
  const { op, local, state } = fixture();
  op.lastErrorCode = 'private-error-secret'; op.lastError = 'private-error-message'; op.lastErrorAt = '2026-11-20T12:00:00Z';
  state.outbox = Array.from({ length: 31 }, () => op);
  const report = syncSupportReport({ state, local, online: true, context: { homesteadId: state.homesteadId, session: { access_token: 'private-token', user: { email: 'private-email' } }, premiumAvailable: true, engineConnected: true }, manual: { outcome: 'failed', startedAt: '2026-11-20T12:01:00Z', errorCode: 'private-code', stack: 'private-stack' } });
  assert.equal(report.waitingCount, 31); assert.equal(report.yieldChanges.length, 25);
  assert.equal(report.yieldChanges[0].lastErrorCode, 'OTHER_ERROR'); assert.equal(report.lastManualAttempt.errorCode, 'OTHER_ERROR');
  assert.deepEqual(report.connection, { online: true, sessionPresent: true, homesteadConnected: true, premiumAvailable: true, engineConnected: true, initialized: true, syncEnabled: true, contextMatches: true, recoveryPending: false, localCopyReadable: true });
  assert.doesNotMatch(JSON.stringify(report), /secret|private-|quantity|payload|stack|email|access_token/);
});
const cases = [
  ['PROVEN_CANONICAL_TASK_CHANGE', () => {}],
  ['NOT_YIELD_CREATE', h => { h.op.type = 'update'; }],
  ['NO_DEFINITE_FK_REJECTION', h => { h.op.lastErrorCode = 'FETCH'; }],
  ['CONTEXT_MISMATCH', h => { h.state.homesteadId = 'different'; }],
  ['TASK_LINKS_DISAGREE', h => { h.op.payload.details.task_id = 'different'; }],
  ['NO_TASK_LINK', h => { h.op.payload = {}; }],
  ['LOCAL_COPY_UNAVAILABLE', h => { h.local = undefined; }],
  ['LOCAL_YIELD_MISSING', h => { h.local.yieldEntries = []; }],
  ['LOCAL_YIELD_DELETED', h => { h.local.yieldEntries[0].deletedAt = 'yes'; }],
  ['LOCAL_TASK_MISSING', h => { h.local.tasks = []; }],
  ['LOCAL_TASK_DELETED', h => { h.local.tasks[0].deletedAt = 'yes'; }],
  ['CANONICAL_TASK_UNKNOWN', h => { h.state.entities = {}; }],
  ['TASK_LINK_UNCHANGED', h => { h.state.entities['tasks:task-secret'].cloudId = 'task-secret'; }],
  ['CANONICAL_TASK_UNVERIFIED', h => { h.state.entities['tasks:task-secret'].cloudRow.id = 'other'; }],
  ['CANONICAL_CONTEXT_MISMATCH', h => { h.state.entities['tasks:task-secret'].cloudRow.homestead_id = 'other'; }],
  ['CANONICAL_TASK_DELETED', h => { h.state.entities['tasks:task-secret'].cloudRow.deleted_at = 'yes'; }],
  ['PRIOR_TASK_LINK_UNPROVEN', h => { h.op.payload.task_id = 'unknown'; h.op.payload.details.task_id = 'unknown'; }]
];
for (const [reason, modify] of cases) test(`read-only Yield diagnosis: ${reason}`, () => {
  const h = fixture(); modify(h); const before = JSON.stringify(h);
  assert.equal(yieldRepairReason(h.op, h.state, h.local), reason); assert.equal(JSON.stringify(h), before);
});
test('known previous canonical alias is distinguished without modifying operation or mapping', () => {
  const h = fixture(); h.op.payload.task_id = h.op.payload.details.task_id = 'previous'; h.state.entities['tasks:task-secret'].previousCloudIds = ['previous'];
  assert.equal(yieldRepairReason(h.op, h.state, h.local), 'PROVEN_CANONICAL_TASK_CHANGE');
});
test('support outcomes and dates are constrained and never serialize an arbitrary error code', () => {
  assert.equal(supportErrorCode({ code: '23503' }), '23503'); assert.equal(supportErrorCode({ code: '<private>' }), 'OTHER_ERROR');
  assert.equal(syncSupportReport({ manual: { outcome: 'arbitrary-private' } }).lastManualAttempt, null);
  assert.equal(syncSupportReport({ manual: { outcome: 'completed_waiting', startedAt: 'bad-date', errorCode: 'private' } }).lastManualAttempt.startedAt, null);
  assert.equal(syncSupportReport({ manual: { outcome: 'completed_waiting', errorCode: 'private' } }).lastManualAttempt.errorCode, null);
});
test('current action availability distinguishes setup, offline, busy and context mismatch', () => {
  const {state,local}=fixture(); const input={state,local,online:true,context:{session:{},homesteadId:state.homesteadId,premiumAvailable:true,engineConnected:true},activity:{actionInProgress:true,engineRunning:true},button:{visible:true,disabled:true}};
  assert.equal(syncSupportReport(input).syncNow.prerequisite,'BUSY');
  assert.deepEqual(syncSupportReport(input).activity,{actionInProgress:true,engineRunning:true});
  input.online=false;assert.equal(syncSupportReport(input).syncNow.prerequisite,'OFFLINE');
  input.context.homesteadId='other';assert.equal(syncSupportReport(input).syncNow.prerequisite,'CONTEXT_MISMATCH');
  input.context.premiumAvailable=false;assert.equal(syncSupportReport(input).syncNow.prerequisite,'PREMIUM_NEEDED');
  input.context.session=null;assert.equal(syncSupportReport(input).syncNow.prerequisite,'SIGN_IN_NEEDED');
});

test('unbound setup is compatible while a disconnected engine is never ready', () => {
  const input={state:{initialSyncCompleted:false,outbox:[]},context:{session:{},homesteadId:'synthetic',premiumAvailable:true,engineConnected:true},online:true};
  assert.equal(syncSupportReport(input).syncNow.prerequisite,'SETUP_NEEDED');
  input.state.initialSyncCompleted=true;input.state.homesteadId='synthetic';input.context.engineConnected=false;
  assert.equal(syncSupportReport(input).syncNow.prerequisite,'DISCONNECTED');
});

function comparisonFixture() {
 const id=crypto.randomUUID(),home=crypto.randomUUID(),record=crypto.randomUUID();
 return {operation:{table:'yield_entries',type:'create',homesteadId:home,payload:{task_id:id,details:{task_id:id},record_id:record,yield_type:'milk',occurred_at:'2026-12-20T11:00:00Z'}},task:{id,homestead_id:home,deleted_at:null,record_id:record,yield_type:'milk',legacy_routine_type:null,due_date:'2026-12-20',available_from:null},homestead:{id:home,timezone:'America/New_York'}};
}
test('fresh diagnostic compares only server-effective CREATE context and preserves all inputs',()=>{
 const h=comparisonFixture(),before=JSON.stringify(h),r=yieldTaskComparison(h);
 assert.equal(r.taskComparisonBasis,'FRESH_CANONICAL');for(const k of ['taskReferencesAgree','serverEffectiveCreateTaskMatchesCanonical','recordMatch','yieldTypeMatch','workDateMatch'])assert.equal(r[k],'MATCH');
 assert.equal(JSON.stringify(h),before);
 h.operation.payload.task_id=crypto.randomUUID();assert.equal(yieldTaskComparison(h).taskReferencesAgree,'MISMATCH');assert.equal(yieldTaskComparison(h).serverEffectiveCreateTaskMatchesCanonical,'MATCH');
 for(const [field,value,result]of [['record_id',crypto.randomUUID(),'recordMatch'],['yield_type','eggs','yieldTypeMatch'],['due_date','2026-12-21','workDateMatch']]){const x=structuredClone(h);x.task[field]=value;assert.equal(yieldTaskComparison(x)[result],'MISMATCH');}
});
test('server timezone is never inferred from device, absent fields or errors',()=>{
 const h=comparisonFixture();delete h.homestead.timezone;assert.equal(yieldTaskComparison(h).workDateMatch,'UNKNOWN');assert.equal(yieldTaskComparison(h).workDateBasis,'UNKNOWN_SERVER_TIMEZONE');
 h.homestead.timezone=null;assert.equal(yieldTaskComparison(h).workDateMatch,'MATCH');
 h.homestead.timezone='PRIVATE invalid zone';assert.equal(yieldTaskComparison(h).workDateMatch,'UNKNOWN');
 h.homestead.timezone='Asia/Tokyo';h.operation.payload.occurred_at='2026-12-20T23:00:00Z';assert.equal(yieldTaskComparison(h).workDateMatch,'MISMATCH');
 delete h.task.available_from;assert.equal(yieldTaskComparison(h).workDateMatch,'UNKNOWN');
});
test('unsupported routes, missing, foreign, deleted or malformed Task metadata fail closed',()=>{
 for(const mutate of [h=>{h.operation.legacyRecovery={};},h=>{h.operation.type='update';},h=>{h.task.id=12;},h=>{h.task.deleted_at='private';},h=>{h.task.homestead_id='foreign';},h=>{h.operation.payload.details.task_id='bad';}]){const h=comparisonFixture();mutate(h);assert.equal(yieldTaskComparison(h).taskComparisonBasis,'UNKNOWN');}
});
test('report comparison output is a strict enum allowlist without metadata or arbitrary injected values',()=>{
 const h=comparisonFixture(),state={outbox:[h.operation]},comparison=yieldTaskComparison(h);comparison.private='PRIVATE';comparison.recordMatch='PRIVATE';
 const report=syncSupportReport({state,taskComparisons:[{operation:h.operation,comparison}]});
 assert.equal(report.yieldChanges[0].recordMatch,'UNKNOWN');assert.doesNotMatch(JSON.stringify(report),/PRIVATE|timezone|2026-12-20|record_id|occurred_at/);
});
test('malformed/noncanonical instants and missing fields never become a guessed date match',()=>{
 for(const value of ['2026-02-31T11:00:00Z','2026-12-20 11:00:00Z','2026-12-20T24:00:00Z','2026-12-20T11:00:00','PRIVATE','2026-12-20T11:00:60Z']){const h=comparisonFixture();h.operation.payload.occurred_at=value;const result=yieldTaskComparison(h);assert.equal(result.workDateMatch,'UNKNOWN',value);assert.equal(result.workDateBasis,'UNKNOWN_INPUT');}
 const h=comparisonFixture();h.task.due_date=null;h.task.available_from=null;assert.equal(yieldTaskComparison(h).workDateMatch,'MISMATCH');
 delete h.task.yield_type;assert.equal(yieldTaskComparison(h).yieldTypeMatch,'UNKNOWN');
 h.task.record_id={PRIVATE:true};assert.equal(yieldTaskComparison(h).recordMatch,'UNKNOWN');
});
test('legacy fallback type and explicit timezone offsets follow the documented server inputs',()=>{
 const h=comparisonFixture();h.task.yield_type=null;h.task.legacy_routine_type='milk_morning';assert.equal(yieldTaskComparison(h).yieldTypeMatch,'MATCH');
 h.operation.payload.occurred_at='2026-12-20T06:00:00-05:00';assert.equal(yieldTaskComparison(h).workDateMatch,'MATCH');
 h.task.legacy_routine_type='egg_collection';assert.equal(yieldTaskComparison(h).yieldTypeMatch,'MISMATCH');
 h.task.record_id=h.task.record_id.toUpperCase();assert.equal(yieldTaskComparison(h).recordMatch,'MATCH');
});
test('private sibling date model is never serialized by the report allowlist',()=>{
 const h=comparisonFixture(),comparison=yieldTaskComparison(h);
 const input={state:{outbox:[h.operation]},taskComparisons:[{operation:h.operation,comparison,privateRows:{recordedDay:'2054-04-17',scheduledDay:'2054-04-18',name:'PRIVATE LOCAL LABEL',timezone:'PRIVATE ZONE'}}]};
 assert.doesNotMatch(JSON.stringify(syncSupportReport(input)),/2054|PRIVATE|recordedDay|scheduledDay|privateRows|timezone/);
});
