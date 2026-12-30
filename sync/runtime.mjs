import { SupabaseSyncAdapter } from './cloud-adapter.mjs';
import { SyncEngine } from './engine.mjs?v=sync-running-recovery-v1';
import { conflictPresentation } from './entities.mjs';
import { LocalSyncState, syncDiagnosticSummary } from './local-state.mjs?v=sync-running-recovery-v1';
import { premiumSyncAvailable } from './premium-access.mjs';
import { SYNC_SUPPORT_BUILD, syncSupportReport, supportErrorCode, yieldTaskComparison } from './support-diagnostics.mjs?v=yield-date-review-v1';

import { pendingWorkSnapshot } from './pending-work.mjs?v=signout-release-v1';

const state = new LocalSyncState();
const status = document.querySelector('#syncStatus');
const actions = document.querySelector('#syncFirstActions');
const firstDescription = document.querySelector('#syncFirstDescription');
const conflictList = document.querySelector('#syncConflicts');
const syncNow = document.querySelector('#syncNow');
const syncRecovery = document.querySelector('#syncRecovery');
const syncResetFromCloud = document.querySelector('#syncResetFromCloud');
const recoveryActions = document.querySelector('#syncRecoveryActions');
const recoveryDescription = document.querySelector('#syncRecoveryDescription');
const retryCloudRecovery = document.querySelector('#syncRetryCloudRecovery');
const syncDiagnostics = document.querySelector('#syncDiagnostics');
const syncDiagnosticsSummary = document.querySelector('#syncDiagnosticsSummary');
const syncDiagnosticsBody = document.querySelector('#syncDiagnosticsBody');
const headerStatus = document.querySelector('#headerSyncStatus');
const headerStatusLabel = document.querySelector('#headerSyncLabel');
const headerStatusDetail = document.querySelector('#headerSyncDetail');
const offlineEngine = new SyncEngine({
  state,
  cloud: null,
  readLocal: () => window.RegulaRusticaLocal.read(),
  writeLocal: (data, source) => window.RegulaRusticaLocal.write(data, source),
  onStatus: render
});
let engine = offlineEngine;
let context = null;
let firstCase = null;
let attachmentRun = null;
let syncTimer = null;
let connectPromise = Promise.resolve();
let lastStatusKind = 'ready';
let actionInProgress = false;
let lastManualAttempt = null;
let contextGeneration = 0;
let lastSyncFailure = null;
const latestAttempt = document.querySelector('#syncLatestAttempt');
const supportDetails = document.querySelector('#syncSupportDetails');
const supportSummary = document.querySelector('#syncSupportSummary');
const supportCopyStatus = document.querySelector('#syncSupportCopyStatus');
const supportCopyText = document.querySelector('#syncSupportCopyText');
const privateDateReview = document.querySelector('#syncPrivateDateReview');
const privateDateStatus = document.querySelector('#syncPrivateDateStatus');
const privateDateRows = document.querySelector('#syncPrivateDateRows');

function currentSupportReport(taskComparisons = currentSupportComparisons()) {
  let local;
  try { local = window.RegulaRusticaLocal.read(); } catch { /* A readable report must not depend on the failed local read. */ }
  return syncSupportReport({ state: state.state, local, context: { session: context?.session, homesteadId: context?.homesteadId, premiumAvailable: premiumSyncAvailable(context), engineConnected: engine !== offlineEngine }, online: navigator.onLine, manual: lastManualAttempt, recoveryPending: recoveryPending(), activity: { actionInProgress, engineRunning: Boolean(engine.running) }, button: { visible: !syncNow.classList.contains('hidden'), disabled: syncNow.disabled }, taskComparisons });
}
function renderSupportDetails() {
  const report = currentSupportReport();
  const result = report.lastManualAttempt;
  const labels = { running: 'In progress', completed: 'Finished; no changes waiting', completed_waiting: 'Finished checking; changes still need attention', failed: 'Stopped before finishing' };
  supportSummary.textContent = `Loaded app: ${SYNC_SUPPORT_BUILD}. Latest Sync now for this connection: ${result ? labels[result.outcome] : 'Not attempted'}. ${report.connection.online ? 'Online' : 'Offline'} · ${report.waitingCount + report.unresolvedConflicts} needing attention.`;
  renderPrivateDateReview();
}
supportDetails.addEventListener('toggle', () => { if (supportDetails.open) { renderSupportDetails(); prefetchSupportComparisons(); } else invalidatePrivateDateReview(); });
let supportComparisonRun = null;
let supportComparisonCache = null;
let privateDateViewGeneration = 0;
let privateDateExpiryTimer = null;
let privateDateBusyGeneration = 0;
let privateDateWasBusy = false;
function clearPrivateDateReview() {
  privateDateRows.replaceChildren();
  privateDateStatus.textContent = '';
  privateDateReview.hidden = true;
}
function invalidatePrivateDateReview() {
  privateDateViewGeneration++;
  supportComparisonCache = null;
  clearTimeout(privateDateExpiryTimer);
  privateDateExpiryTimer = null;
  clearPrivateDateReview();
}
function privateDateFacts(payload, task, homestead, comparison) {
  const facts = { recordedDay: null, scheduledDay: null, scheduleKnownAbsent: false };
  if (comparison.taskComparisonBasis !== 'FRESH_CANONICAL') return facts;
  if (Object.hasOwn(task, 'due_date') && Object.hasOwn(task, 'available_from')) {
    const day = task.due_date ?? task.available_from;
    facts.scheduleKnownAbsent = task.due_date === null && task.available_from === null;
    if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
      const parsed = new Date(day + 'T00:00:00.000Z');
      if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day) facts.scheduledDay = day;
    }
  }
  if (comparison.workDateBasis === 'SERVER_TIMEZONE_SNAPSHOT') {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone: homestead.timezone === null ? 'America/New_York' : homestead.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(payload.occurred_at));
      facts.recordedDay = ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-');
    } catch { /* Private facts remain unavailable rather than using device time. */ }
  }
  return facts;
}
function renderPrivateDateReview() {
  clearPrivateDateReview();
  if (actionInProgress || engine.running) {
    if (!privateDateWasBusy) {
      privateDateBusyGeneration++;
      if (supportComparisonCache) supportComparisonCache.privateRows = [];
    }
    privateDateWasBusy = true;
    return;
  }
  privateDateWasBusy = false;
  const owner = supportOwner();
  if (!supportDetails.open || !document.querySelector('#accountCloudDeviceDetails').open || document.visibilityState !== 'visible' || !supportOwnerMatches(owner) || !owner.token || !owner.user || actionInProgress || engine.running) return;
  const operations = state.state.outbox.filter(operation => operation.table === 'yield_entries' && operation.type === 'create' && operation.homesteadId === owner.home).slice(0, 25);
  if (!operations.length) return;
  privateDateReview.hidden = false;
  const cache = supportComparisonCache;
  const valid = cache && cache.privateBusyGeneration === privateDateBusyGeneration && Date.now() < cache.expires && supportOwnerMatches(cache.owner);
  privateDateStatus.textContent = valid ? 'Read-only review. Neither date has been selected as the intended day.' : 'Dates are unavailable until the linked Task check finishes. Reopen Sync support details to check again.';
  for (const operation of operations) {
    const row = valid && cache.privateRows?.find(item => item.operation === operation && cache.snapshots.some(snapshot => snapshot.operation === operation && supportSnapshotMatches(snapshot)));
    const block = document.createElement('div');
    for (const [label, value] of [
      ['Pending request: recorded day in current Homestead timezone', row?.facts?.recordedDay || 'Unavailable'],
      ['Linked Task: current scheduled day', row?.facts?.scheduleKnownAbsent ? 'No scheduled day' : row?.facts?.scheduledDay || 'Unavailable']
    ]) {
      const line = document.createElement('p');
      const heading = document.createElement('strong'); heading.textContent = label;
      const day = document.createElement('span'); day.textContent = value;
      line.append(heading, document.createElement('br'), day); block.append(line);
    }
    privateDateRows.append(block);
  }
}
function supportOwner() {
  return { generation: contextGeneration, viewGeneration: privateDateViewGeneration, client: context?.client, token: context?.session?.access_token, user: context?.session?.user?.id, home: context?.homesteadId };
}
function supportOwnerMatches(owner) {
  return Boolean(owner) && owner.generation === contextGeneration && owner.viewGeneration === privateDateViewGeneration && owner.client === context?.client && owner.token === context?.session?.access_token && owner.user === context?.session?.user?.id && owner.home === context?.homesteadId && owner.home === state.state.homesteadId;
}
function supportSnapshotMatches(snapshot) {
  return state.state.outbox.includes(snapshot.operation) && JSON.stringify(snapshot.operation) === snapshot.bytes;
}
function currentSupportComparisons() {
  const cache = supportComparisonCache;
  if (!cache || Date.now() >= cache.expires || !supportOwnerMatches(cache.owner)) return [];
  return cache.results.filter(result => cache.snapshots.some(snapshot => snapshot.operation === result.operation && supportSnapshotMatches(snapshot)));
}
async function readSupportComparisons(owner) {
  if (!supportOwnerMatches(owner) || !owner.token || !owner.user || !navigator.onLine || !premiumSyncAvailable(context) || !cloudConnected()) return null;
  const operations = state.state.outbox.filter(row => row.table === 'yield_entries').slice(0, 25).filter(row => row.type === 'create' && !row.legacyRecovery && row.homesteadId === owner.home && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.payload?.details?.task_id || ''));
  const snapshots = operations.map(operation => ({ operation, bytes: JSON.stringify(operation), payload: structuredClone(operation.payload) }));
  const privateBusyGeneration = privateDateBusyGeneration;
  let timer, expired = false;
  const current = snapshot => !expired && supportOwnerMatches(owner) && supportSnapshotMatches(snapshot);
  const deadline = new Promise(resolve => { timer = setTimeout(() => { expired = true; resolve(null); }, 3000); });
  const work = (async () => {
    try {
      if (!snapshots.length) return null;
      const home = await owner.client.from('homesteads').select('id,timezone').eq('id', owner.home).maybeSingle();
      if (expired || !supportOwnerMatches(owner)) return null;
      const homestead = !home.error && home.data?.id === owner.home ? home.data : undefined;
      const active = snapshots.filter(current);
      if (!active.length) return null;
      const ids = [...new Set(active.map(snapshot => snapshot.payload.details.task_id))];
      const response = await owner.client.from('tasks').select('id,homestead_id,deleted_at,record_id,yield_type,due_date,available_from,legacy_routine_type:recurrence_rule->>routineType').in('id', ids).eq('homestead_id', owner.home).is('deleted_at', null);
      if (expired || !supportOwnerMatches(owner)) return null;
      const results = [], privateRows = [];
      for (const snapshot of active) {
        if (!current(snapshot)) continue;
        const task = !response.error && Array.isArray(response.data) ? response.data.find(row => row.id?.toLowerCase() === snapshot.payload.details.task_id.toLowerCase()) : undefined;
        const comparison = yieldTaskComparison({ operation: { ...snapshot.operation, payload: snapshot.payload }, task, homestead });
        results.push({ operation: snapshot.operation, comparison });
        if (privateBusyGeneration === privateDateBusyGeneration && !actionInProgress && !engine.running) privateRows.push({ operation: snapshot.operation, facts: privateDateFacts(snapshot.payload, task, homestead, comparison) });
      }
      return { owner, snapshots, results, privateRows, privateBusyGeneration, expires: Date.now() + 30000 };
    } catch { return null; }
  })();
  try { return await Promise.race([work, deadline]); } finally { clearTimeout(timer); }
}
function prefetchSupportComparisons() {
  if (supportComparisonRun || actionInProgress || engine.running || (currentSupportComparisons().length && supportComparisonCache?.privateBusyGeneration === privateDateBusyGeneration)) return;
  const owner = supportOwner();
  if (supportOwnerMatches(owner) && navigator.onLine && owner.user && owner.token && state.state.outbox.some(row => row.table === 'yield_entries' && row.type === 'create' && !row.legacyRecovery)) supportCopyStatus.textContent = 'Checking linked Task details. You can copy now, or copy again when the check finishes.';
  supportComparisonRun = readSupportComparisons(owner).then(cache => {
    if (!supportOwnerMatches(owner)) return;
    if (cache) {
      supportComparisonCache = cache;
      clearTimeout(privateDateExpiryTimer);
      privateDateExpiryTimer = setTimeout(() => { if (supportComparisonCache === cache) invalidatePrivateDateReview(); }, Math.max(0, cache.expires - Date.now()));
    }
    renderPrivateDateReview();
    if (supportCopyText.hidden) supportCopyStatus.textContent = cache?.results.length ? 'Linked Task check finished. Copy support details again for the checked results.' : 'Linked Task details are unavailable. You can still copy support details with unknown comparisons.';
  }).finally(() => { supportComparisonRun = null; });
}
document.querySelector('#syncCopySupport').addEventListener('click', async () => {
  renderSupportDetails();
  const text = JSON.stringify(currentSupportReport(), null, 2);
  prefetchSupportComparisons();
  supportCopyStatus.textContent = ''; supportCopyText.hidden = true;
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
    await navigator.clipboard.writeText(text);
    supportCopyStatus.textContent = supportComparisonRun && !currentSupportComparisons().length ? 'Support details copied while the linked Task check is pending. Copy again when it finishes.' : 'Support details copied. Share them only with someone helping you.';
  } catch {
    supportCopyText.value = text; supportCopyText.hidden = false;
    supportCopyStatus.textContent = 'Copy is unavailable. Select and copy the details below.';
    supportCopyText.focus(); supportCopyText.select();
  }
});

function bindingCompatible() {
  return !state.state.homesteadId || state.state.homesteadId === context?.homesteadId;
}

function cloudConnected() {
  return Boolean(context?.session && context?.homesteadId && engine !== offlineEngine && bindingCompatible());
}

function recoveryPending() {
  return engine.hasPendingCloudRecovery(context?.homesteadId);
}

const DOMAIN_LABELS = Object.freeze({
  homestead_people: 'People', records: 'Records', record_documents: 'Documents', record_attachments: 'Attachments',
  chore_windows: 'Chore Windows', tasks: 'Tasks', record_relationships: 'Records', task_assignments: 'Tasks',
  chronicle_entries: 'Journal', calendar_events: 'Calendar', yield_entries: 'Yield', notes: 'Journal',
  ledger_entries: 'Ledger', ledger_allocations: 'Ledger', routines: 'Routines', routine_occurrences: 'Routines'
});

const HEADER_STATUS_ICONS = Object.freeze({
  synced: '<path d="M6.5 17h10a4 4 0 0 0 .5-8A6 6 0 0 0 5.5 7.8 4.5 4.5 0 0 0 6.5 17Z"/><path d="m9 12 2.2 2.2 4.3-5"/>',
  syncing: '<path d="M6 16h9a4 4 0 0 0 .5-8A6 6 0 0 0 4.5 7 4.5 4.5 0 0 0 6 16Z"/><circle cx="18" cy="17" r="3.5"/><path d="M18 11.5v2M18 20.5v2M12.5 17h2M21.5 17h2M14.1 13.1l1.4 1.4M20.5 19.5l1.4 1.4M21.9 13.1l-1.4 1.4M15.5 19.5l-1.4 1.4"/>',
  issue: '<path d="M6.5 17h10a4 4 0 0 0 .5-8A6 6 0 0 0 5.5 7.8 4.5 4.5 0 0 0 6.5 17Z"/><path d="M12 9v4m0 2h.01M18 14l4 7h-8z"/>',
  offline: '<path d="M6.5 17h10a4 4 0 0 0 .5-8A6 6 0 0 0 5.5 7.8 4.5 4.5 0 0 0 6.5 17Z"/><path d="M4 4l16 16"/>',
  local: '<rect x="7" y="3" width="10" height="18" rx="1"/><path d="M10 17h4"/><circle cx="19" cy="18" r="3"/>'
});

window.RegulaRusticaSync = Object.freeze({
  isInitialized: () => state.state.initialSyncCompleted,
  getPendingWork: homesteadId => {
    let uncommitted = false;
    const unknown = () => Object.freeze({ hasPending: true, unknown: true, uncommitted });
    try {
      const storage = window.RegulaRusticaStorage;
      uncommitted = Boolean(storage?.dirty?.size || storage?.pending);
      const raw = storage?.getItem('regulaRusticaSyncV1');
      const saved = raw == null ? null : JSON.parse(raw);
      if (!storage || (raw != null && (!saved || saved.schemaVersion !== 1 || !Array.isArray(saved.outbox) || !Array.isArray(saved.conflicts)))) return unknown();
      return pendingWorkSnapshot(state.state, window.RegulaRusticaLocal.read(), homesteadId ?? context?.homesteadId, {
        uncommitted
      });
    } catch { return unknown(); }
  },
  getStatus: () => headerStatusSnapshot(lastStatusKind),
  initializeUpload: async () => {
    await connectPromise;
    if (!context?.homesteadId) throw new Error('The shared Homestead is not connected yet.');
    if (!premiumSyncAvailable(context)) throw new Error('Premium is required for Cloud Sync. Your changes remain saved on this device.');
    if (!cloudConnected() || !navigator.onLine) throw new Error('Cloud synchronization is not available for this device.');
    const generation = contextGeneration;
    await engine.initialize('upload', context.homesteadId);
    if (generation !== contextGeneration) return;
    firstCase = null;
    startAttachmentSync();
    render('ready');
  }
});

function message(kind, error) {
  if (!bindingCompatible() && context?.homesteadId) return 'This device contains a different Homestead. Sync is stopped to protect both datasets.';
  if (!context?.session || !context?.homesteadId) return 'Cloud synchronization is disconnected. Changes remain saved on this device.';
  if (context?.homesteadId && !premiumSyncAvailable(context)) return 'Premium required for Cloud Sync. Changes remain saved on this device.';
  const waiting = state.state.outbox.length;
  const conflicts = state.state.conflicts.filter(item => item.status === 'unresolved').length;
  const blocked = state.state.outbox.filter(item => ['blocked', 'dependency'].includes(item.status));
  if (recoveryPending()) {
    if (kind === 'syncing') return 'Continuing this device’s cloud download…';
    if (kind === 'offline' || !navigator.onLine) return 'Cloud recovery paused while offline. Reconnect to continue the download; local work remains on this device.';
    const failure = error?.message || state.state.initialSyncState?.error;
    const preserved = state.readBackup(state.state.initialSyncState?.backupId)
      ? 'Your original safety backup is preserved.' : 'Your current work remains on this device.';
    return `Cloud recovery paused${failure ? ` — ${failure}` : ''}. ${preserved}`;
  }
  if (conflicts) return `${conflicts} change${conflicts === 1 ? '' : 's'} need review`;
  if (kind === 'syncing') return 'Syncing…';
  if (kind === 'offline' || !navigator.onLine) return `Offline — changes saved locally${waiting ? ` · ${waiting} waiting` : ''}`;
  if (blocked.length) {
    const labels = [...new Set(blocked.map(item => DOMAIN_LABELS[item.table] || item.table.replaceAll('_', ' ')))];
    return `${blocked.length} change${blocked.length === 1 ? '' : 's'} could not sync · ${labels.join(', ')}`;
  }
  if (kind === 'problem') return `Sync problem${error?.message ? ` — ${error.message}` : ''}`;
  if (waiting) return `${waiting} change${waiting === 1 ? '' : 's'} waiting`;
  if (!context?.homesteadId) return 'Cloud synchronization is disconnected.';
  if (!state.state.enabled || !state.state.initialSyncCompleted) return 'Cloud Sync is included with Premium. Finish this device’s one-time setup below; local changes remain on this device until then.';
  return 'Synced';
}

function headerStatusSnapshot(kind) {
  if (!bindingCompatible() && context?.homesteadId) return { state: 'issue', label: 'Sync stopped', detail: 'Different Homestead · local work is safe' };
  if (!context?.session) return { state: 'local', label: 'Local only', detail: 'Saved on this device' };
  if (context?.homesteadId && !premiumSyncAvailable(context)) return { state: 'issue', label: 'Sync paused', detail: 'Premium needed · local work is safe' };
  const conflicts = state.state.conflicts.some(item => item.status === 'unresolved');
  const blocked = state.state.outbox.some(item => ['blocked', 'dependency'].includes(item.status));
  if (!context?.homesteadId) return { state: 'local', label: 'Local only', detail: 'Saved on this device' };
  if (recoveryPending()) {
    if (kind === 'syncing') return { state: 'syncing', label: 'Recovering cloud copy', detail: 'Continuing this device’s download', recovery: true };
    if (kind === 'offline' || !navigator.onLine) return { state: 'offline', label: 'Sync recovery', detail: 'Reconnect to continue the cloud download', recovery: true };
    return { state: 'issue', label: 'Sync recovery', detail: 'Cloud download paused · local work preserved', recovery: true };
  }
  if (!state.state.enabled || !state.state.initialSyncCompleted) return { state: 'issue', label: 'Sync setup', detail: 'Finish connecting this device' };
  if (kind === 'offline' || !navigator.onLine) return { state: 'offline', label: 'Offline', detail: 'Cloud sync unavailable' };
  if (conflicts || blocked || kind === 'problem' || kind === 'attention') return { state: 'issue', label: 'Sync issue', detail: 'Some changes could not sync' };
  if (kind === 'syncing' || state.state.outbox.length) return { state: 'syncing', label: 'Syncing', detail: 'Changes are being synchronized' };
  return { state: 'synced', label: 'Synced', detail: state.state.lastSuccessfulSyncAt ? 'Just now' : 'Everything is up to date' };
}

function renderHeaderStatus(kind) {
  if (!headerStatus) return;
  const snapshot = headerStatusSnapshot(kind);
  headerStatus.className = `header-sync-status is-${snapshot.state}`;
  headerStatus.dataset.state = snapshot.state;
  headerStatus.setAttribute('aria-label', `${snapshot.label}. ${snapshot.detail}`);
  headerStatus.title = `${snapshot.label} — ${snapshot.detail}`;
  headerStatus.querySelector('svg').innerHTML = HEADER_STATUS_ICONS[snapshot.state];
  headerStatusLabel.textContent = snapshot.label;
  headerStatusDetail.textContent = snapshot.detail;
  window.dispatchEvent(new CustomEvent('regula-rustica:sync-status', { detail: snapshot }));
}

function render(kind = 'ready', error = null) {
  lastStatusKind = kind;
  status.textContent = message(kind, error);
  if (kind === 'problem' && error) {
    const code = supportErrorCode(error);
    lastSyncFailure = code.startsWith('DEVICE_STORAGE_') ? 'This device could not open or save its working copy.' : ['FETCH', 'NETWORK_ERROR', '408', '429', '500', '502', '503', '504'].includes(code) ? 'The connection could not complete the sync.' : 'The app could not finish the sync.';
  }
  if (!state.state.outbox.length && !state.state.conflicts.some(item => item.status === 'unresolved') && ['ready', 'synced'].includes(kind)) lastSyncFailure = null;
  latestAttempt.hidden = !lastSyncFailure;
  latestAttempt.textContent = latestAttempt.hidden ? '' : `A recent sync attempt stopped: ${lastSyncFailure} Your queued changes remain on this device. Any older item error is listed below.`;
  renderHeaderStatus(kind);
  const recoveryInProgress = recoveryPending();
  status.classList.toggle('error', !bindingCompatible() || kind === 'problem' || kind === 'attention' || (recoveryInProgress && kind !== 'syncing') || state.state.outbox.some(item => item.status === 'blocked'));
  syncNow.classList.toggle('hidden', !premiumSyncAvailable(context) || !state.state.initialSyncCompleted || recoveryInProgress);
  syncRecovery.classList.toggle('hidden', !premiumSyncAvailable(context) || (!state.state.initialSyncCompleted && !recoveryInProgress));
  recoveryActions.classList.toggle('hidden', !premiumSyncAvailable(context) || !recoveryInProgress);
  const canContinue = engine.canResumeCloudRecovery(context?.homesteadId);
  recoveryDescription.textContent = canContinue
    ? 'This device already chose the cloud Homestead. Continue its interrupted download using the original safety backup. Cloud data is not changed.'
    : 'Local changes or an unavailable safety backup prevent automatic recovery. Download a backup and confirm replacing this device’s copy with the cloud Homestead. Nothing is uploaded or merged automatically.';
  retryCloudRecovery.textContent = canContinue ? 'Retry cloud download' : 'Back up and retry cloud download';
  actions.classList.toggle('hidden', !premiumSyncAvailable(context) || !firstCase || state.state.initialSyncCompleted || recoveryInProgress);
  const firstDescriptions = {
    A: 'This device has saved work and the cloud Homestead is empty. Move this device’s work to the cloud to begin syncing.',
    B: 'The cloud Homestead has saved work and this device has no meaningful work. Download the cloud copy to this device.',
    C: 'Both this device and the cloud have saved work. Back up this device first, then replace its working copy with the cloud Homestead. Nothing is merged automatically.',
    D: 'Both this device and the cloud are empty. Start Cloud Sync without changing any saved work.'
  };
  firstDescription.textContent = firstDescriptions[firstCase] || 'Choose how this device should begin. Nothing is merged automatically.';
  actions.querySelectorAll('[data-cases]').forEach(button => {
    button.classList.toggle('hidden', !button.dataset.cases.includes(firstCase));
  });
  [syncNow, syncResetFromCloud, retryCloudRecovery, ...actions.querySelectorAll('[data-cases]')].forEach(button => {
    button.disabled = !premiumSyncAvailable(context) || !cloudConnected() || actionInProgress || kind === 'syncing' || !navigator.onLine;
  });
  renderSupportDetails();
  const diagnostics = syncDiagnosticSummary(state.state);
  syncDiagnostics.classList.toggle('hidden', diagnostics.total === 0);
  if (diagnostics.total) {
    syncDiagnosticsSummary.textContent = `${diagnostics.total} change${diagnostics.total === 1 ? '' : 's'} waiting`;
    const domainList = document.createElement('ul');
    domainList.className = 'sync-diagnostic-list';
    Object.entries(diagnostics.byTable).forEach(([table, count]) => {
      const row = document.createElement('li');
      row.textContent = `${DOMAIN_LABELS[table] || table.replaceAll('_', ' ')} — ${count}`;
      domainList.append(row);
    });
    const statusLabels = { pending: 'pending', blocked: 'blocked', retryable: 'retryable', dependency: 'waiting on related changes', conflict: 'need review' };
    const statusText = Object.entries(diagnostics.byStatus)
      .map(([key, count]) => `${count} ${statusLabels[key] || key}`)
      .join(' · ');
    const statusRow = document.createElement('p');
    statusRow.textContent = statusText;
    syncDiagnosticsBody.replaceChildren(domainList, statusRow);
  }
  const unresolved = state.state.conflicts.filter(item => item.status === 'unresolved');
  conflictList.innerHTML = '';
  unresolved.forEach(conflict => {
    const item = document.createElement('div');
    item.className = 'sync-conflict';
    const presentation = conflictPresentation(conflict, window.RegulaRusticaLocal.read());
    const title = document.createElement('p');
    const strong = document.createElement('strong');
    strong.textContent = presentation.title;
    title.appendChild(strong);
    item.appendChild(title);
    if (presentation.detail) {
      const detail = document.createElement('p');
      detail.className = 'muted';
      detail.textContent = presentation.detail;
      item.appendChild(detail);
    }
    const choices = document.createElement('div');
    choices.className = 'quick';
    [['cloud', 'secondary', 'Keep cloud version'], ['local', 'primary', 'Use my version']].forEach(([choice, style, label]) => {
      const button = document.createElement('button');
      button.className = `btn ${style}`;
      button.dataset.choice = choice;
      button.textContent = label;
      button.disabled = !premiumSyncAvailable(context) || !cloudConnected() || !navigator.onLine || actionInProgress;
      button.addEventListener('click', () => run(() => engine.resolveConflict(conflict.id, choice)));
      choices.appendChild(button);
    });
    item.appendChild(choices);
    conflictList.appendChild(item);
  });
  state.state.outbox.filter(item => ['blocked', 'dependency'].includes(item.status)).forEach(operation => {
    const item = document.createElement('div');
    item.className = 'sync-conflict';
    const title = document.createElement('p');
    const strong = document.createElement('strong');
    strong.textContent = DOMAIN_LABELS[operation.table] || operation.table.replaceAll('_', ' ');
    title.append(strong, ` ${operation.type || 'change'} could not sync.`);
    const detail = document.createElement('p');
    detail.className = 'muted';
    detail.textContent = `Item ${operation.localId || 'unknown'} · ${operation.attempts || 0} attempt${operation.attempts === 1 ? '' : 's'} · ${operation.lastErrorCode || 'SYNC_BLOCKED'} · ${operation.lastErrorAt || 'not attempted'}`;
    item.append(title, detail);
    conflictList.appendChild(item);
  });
}

async function run(action, { manual = false } = {}) {
  if (actionInProgress || !premiumSyncAvailable(context) || !cloudConnected() || !navigator.onLine) return;
  const generation = contextGeneration;
  actionInProgress = true;
  if (manual) { lastSyncFailure = null; lastManualAttempt = { startedAt: new Date().toISOString(), finishedAt: null, outcome: 'running' }; }
  render('syncing');
  let kind = 'ready';
  let failure = null;
  try { await action(); }
  catch (error) { kind = navigator.onLine ? 'problem' : 'offline'; failure = error; }
  finally {
    if (manual && generation === contextGeneration) lastManualAttempt = { ...lastManualAttempt, finishedAt: new Date().toISOString(), outcome: failure ? 'failed' : (state.state.outbox.length || state.state.conflicts.some(item => item.status === 'unresolved') ? 'completed_waiting' : 'completed'), errorCode: failure ? supportErrorCode(failure) : null };
    actionInProgress = false;
    render(generation === contextGeneration ? kind : 'ready', generation === contextGeneration ? failure : null);
  }
}

function canSync() {
  return navigator.onLine && premiumSyncAvailable(context) && cloudConnected() && state.state.initialSyncCompleted && !recoveryPending();
}

function startAttachmentSync(generation = contextGeneration) {
  if (generation !== contextGeneration) return null;
  if (attachmentRun || !canSync() || !window.RegulaRustica?.syncLocalAttachments) return attachmentRun;
  const attachedEngine = engine;
  attachmentRun = window.RegulaRustica.syncLocalAttachments({ requireAll: false })
    .catch(() => null)
    .finally(() => {
      attachmentRun = null;
      if (generation === contextGeneration && engine === attachedEngine && canSync()) run(() => attachedEngine.sync());
    });
  return attachmentRun;
}

function scheduleSync({ retryBlocked = false } = {}) {
  const canContinueRecovery = () => navigator.onLine && premiumSyncAvailable(context) && cloudConnected() && engine.canResumeCloudRecovery(context?.homesteadId);
  if (!canSync() && !canContinueRecovery()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    if (recoveryPending()) {
      if (canContinueRecovery()) run(() => engine.resumeCloudRecovery(context.homesteadId));
      return;
    }
    if (!canSync()) return;
    run(() => engine.sync({ retryBlocked }));
    startAttachmentSync();
  }, 500);
}

async function connect(nextContext) {
  clearTimeout(syncTimer);
  invalidatePrivateDateReview();
  const generation = ++contextGeneration;
  lastManualAttempt = null; lastSyncFailure = null; supportCopyText.hidden = true; supportCopyText.value = ''; supportCopyStatus.textContent = '';
  context = nextContext;
  engine = offlineEngine;
  firstCase = null;
  // Reset visible connection-scoped diagnostics before any early return.
  latestAttempt.hidden = true; latestAttempt.textContent = '';
  renderSupportDetails();
  if (!context?.session || !context.homesteadId) {
    render('ready');
    return;
  }
  if (!premiumSyncAvailable(context)) {
    render('ready');
    return;
  }
  if (state.state.homesteadId && state.state.homesteadId !== context.homesteadId) {
    render('attention');
    return;
  }
  engine = new SyncEngine({
    state,
    cloud: new SupabaseSyncAdapter(context.client),
    readLocal: () => window.RegulaRusticaLocal.read(),
    writeLocal: (data, source) => window.RegulaRusticaLocal.write(data, source),
    onStatus: (kind, error) => { if (generation === contextGeneration) render(kind, error); }
  });
  if (recoveryPending()) {
    if (navigator.onLine && engine.canResumeCloudRecovery(context.homesteadId)) {
      await run(() => engine.resumeCloudRecovery(context.homesteadId));
    } else render('ready');
  } else if (state.state.initialSyncCompleted) scheduleSync();
  else if (engine.canResumeQueuedSync(context.homesteadId)) {
    await run(() => engine.resumeQueuedSync(context.homesteadId));
  } else await run(async () => {
    const inspection = await engine.inspectFirstSync(context.homesteadId);
    if (generation !== contextGeneration) return;
    firstCase = inspection.case;
    render('ready');
  });
}

window.addEventListener('regula-rustica:cloud-context', event => {
  connectPromise = connect(event.detail);
});
window.addEventListener('regula-rustica:data-saved', event => {
  if (event.detail.source === 'sync') return;
  engine.queueLocalChanges(event.detail.before, event.detail.after);
  render(navigator.onLine ? 'ready' : 'offline');
  scheduleSync();
  if (event.detail.source !== 'attachment-sync') startAttachmentSync();
});
window.addEventListener('regula-rustica:storage-error', event => render('problem', event.detail));
window.addEventListener('online', () => scheduleSync());
window.addEventListener('offline', () => render('offline'));
window.addEventListener('focus', () => { invalidatePrivateDateReview(); scheduleSync(); });
window.addEventListener('pagehide', invalidatePrivateDateReview);
window.addEventListener('pageshow', invalidatePrivateDateReview);
document.querySelector('#accountCloudDeviceDetails').addEventListener('close', invalidatePrivateDateReview);
document.addEventListener('visibilitychange', () => {
  invalidatePrivateDateReview();
  if (document.visibilityState === 'visible') {
    if (context?.homesteadId && !premiumSyncAvailable(context)) render('ready');
    else scheduleSync();
  }
});
setInterval(() => {
  if (document.visibilityState === 'visible') {
    if (context?.homesteadId && !premiumSyncAvailable(context)) render('ready');
    else scheduleSync();
  }
}, 60000);

syncNow.addEventListener('click', () => {
  if (!canSync()) return;
  run(() => engine.sync({ retryBlocked: true }), { manual: true });
  startAttachmentSync();
});
function confirmCloudReplacement() {
  if (actionInProgress || !premiumSyncAvailable(context) || !cloudConnected() || !navigator.onLine) return;
  const confirmed = window.confirm('Are you sure? This will discard this device\'s queued changes, conflicts, retry history, sync mappings, and local working copy, then establish the current cloud Homestead as its clean baseline. Cloud data will not be deleted. A safety backup will be saved first.');
  if (!confirmed) return;
  window.RegulaRusticaLocal.exportBackup();
  run(() => engine.resetDeviceFromCloud(context.homesteadId));
}
syncResetFromCloud.addEventListener('click', confirmCloudReplacement);
retryCloudRecovery.addEventListener('click', () => {
  if (engine.canResumeCloudRecovery(context?.homesteadId)) run(() => engine.resumeCloudRecovery(context.homesteadId));
  else confirmCloudReplacement();
});
headerStatus?.addEventListener('click', () => {
  document.querySelector('.nav button[data-view="settings"]')?.click();
  requestAnimationFrame(() => document.querySelector('[data-settings-category="cloud"]')?.click());
});
document.querySelector('#syncUpload').addEventListener('click', () => run(async () => {
  const generation = contextGeneration;
  await engine.initialize('upload', context.homesteadId);
  startAttachmentSync(generation);
}));
document.querySelector('#syncDownload').addEventListener('click', () => run(() => engine.initialize('download', context.homesteadId)));
document.querySelector('#syncUseCloud').addEventListener('click', () => {
  if (!cloudConnected() || !navigator.onLine || !premiumSyncAvailable(context) || actionInProgress) return;
  window.RegulaRusticaLocal.exportBackup();
  run(() => engine.initialize('cloud', context.homesteadId));
});
document.querySelector('#syncInitializeEmpty').addEventListener('click', () => run(async () => {
  const generation = contextGeneration;
  await engine.initialize('empty', context.homesteadId);
  startAttachmentSync(generation);
}));
document.querySelector('#syncCancel').addEventListener('click', () => { document.querySelector('#accountCloudDeviceDetails').close(); });

render();
if (window.REGULA_RUSTICA_CLOUD_CONTEXT) connectPromise = connect(window.REGULA_RUSTICA_CLOUD_CONTEXT);
