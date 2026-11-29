import test from 'node:test';
import assert from 'node:assert/strict';
import { syncSupportReport, supportErrorCode, yieldRepairReason } from '../sync/support-diagnostics.mjs';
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
