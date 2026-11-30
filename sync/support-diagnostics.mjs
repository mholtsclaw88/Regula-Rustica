// Deliberately allowlisted support metadata. Never spread application objects.
export const SYNC_SUPPORT_BUILD = 'sync-running-recovery-v1';
const ERROR_CODES = new Set(['23503', '23505', '23514', 'P0002', 'FETCH', 'NETWORK_ERROR', 'DEVICE_STORAGE_READ', 'DEVICE_STORAGE_WRITE', 'DEVICE_STORAGE_UNAVAILABLE', 'SYNC_DEPENDENCY', 'LEGACY_TARGET_MISSING', 'SYNC_BLOCKED', 'SYNC_RETRYABLE', '408', '425', '429', '500', '502', '503', '504']);
export function supportErrorCode(error) {
  const value = String(error?.code || error?.status || error?.statusCode || '').toUpperCase();
  return ERROR_CODES.has(value) ? value : 'OTHER_ERROR';
}
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
export function yieldRepairReason(operation, state, local) {
  if (operation.table !== 'yield_entries' || operation.type !== 'create') return 'NOT_YIELD_CREATE';
  if (String(operation.lastErrorCode) !== '23503' || !(operation.attempts > 0)) return 'NO_DEFINITE_FK_REJECTION';
  if (operation.homesteadId !== state.homesteadId) return 'CONTEXT_MISMATCH';
  const top = operation.payload?.task_id, detail = operation.payload?.details?.task_id;
  if (top && detail && top !== detail) return 'TASK_LINKS_DISAGREE';
  const prior = top || detail;
  if (!prior) return 'NO_TASK_LINK';
  if (!local) return 'LOCAL_COPY_UNAVAILABLE';
  const entry = (local.yieldEntries || []).find(row => row.id === operation.localId);
  if (!entry) return 'LOCAL_YIELD_MISSING';
  if (entry.deletedAt) return 'LOCAL_YIELD_DELETED';
  const task = (local.tasks || []).find(row => row.id === entry.taskId);
  if (!task) return 'LOCAL_TASK_MISSING';
  if (task.deletedAt) return 'LOCAL_TASK_DELETED';
  const entity = state.entities?.[`tasks:${task.id}`], canonical = entity?.cloudRow;
  if (!entity?.cloudId) return 'CANONICAL_TASK_UNKNOWN';
  if (entity.cloudId === prior) return 'TASK_LINK_UNCHANGED';
  if (canonical?.id !== entity.cloudId) return 'CANONICAL_TASK_UNVERIFIED';
  if (canonical.homestead_id !== operation.homesteadId) return 'CANONICAL_CONTEXT_MISMATCH';
  if (canonical.deleted_at) return 'CANONICAL_TASK_DELETED';
  if (prior !== task.id && !entity.previousCloudIds?.includes(prior)) return 'PRIOR_TASK_LINK_UNPROVEN';
  return 'PROVEN_CANONICAL_TASK_CHANGE';
}
export function syncSupportReport({ state = {}, local, context, online, manual, recoveryPending = false, activity = {}, button = {} } = {}) {
  const waiting = Array.isArray(state.outbox) ? state.outbox : [];
  const outcomes = ['running', 'completed', 'completed_waiting', 'failed'];
  return {
    formatVersion: 1,
    loadedBuild: SYNC_SUPPORT_BUILD,
    connection: {
      online: online === true,
      sessionPresent: Boolean(context?.session),
      homesteadConnected: Boolean(context?.homesteadId),
      premiumAvailable: context?.premiumAvailable === true,
      engineConnected: context?.engineConnected === true,
      initialized: state.initialSyncCompleted === true,
      syncEnabled: state.enabled === true,
      contextMatches: Boolean(context?.homesteadId && state.homesteadId === context.homesteadId),
      recoveryPending: recoveryPending === true,
      localCopyReadable: Boolean(local)
    },
    activity: { actionInProgress: activity.actionInProgress === true, engineRunning: activity.engineRunning === true },
    syncNow: {
      visible: button.visible === true, disabled: button.disabled === true,
      prerequisite: !context?.session ? 'SIGN_IN_NEEDED' : !context?.homesteadId ? 'HOMESTEAD_NEEDED' : context?.premiumAvailable !== true ? 'PREMIUM_NEEDED'
        : state.homesteadId && state.homesteadId !== context.homesteadId ? 'CONTEXT_MISMATCH' : recoveryPending ? 'RECOVERY_PENDING' : !state.initialSyncCompleted ? 'SETUP_NEEDED'
          : context?.engineConnected !== true ? 'DISCONNECTED' : online !== true ? 'OFFLINE' : activity.actionInProgress || activity.engineRunning ? 'BUSY' : 'READY'
    },
    lastManualAttempt: manual && outcomes.includes(manual.outcome) ? {
      startedAt: date(manual.startedAt), finishedAt: date(manual.finishedAt),
      outcome: manual.outcome, errorCode: manual.outcome === 'failed' ? supportErrorCode({ code: manual.errorCode }) : null
    } : null,
    waitingCount: waiting.length,
    unresolvedConflicts: (Array.isArray(state.conflicts) ? state.conflicts : []).filter(row => row.status === 'unresolved').length,
    // Bounded size, with total count above. No IDs or business data are included.
    yieldChanges: waiting.filter(row => row.table === 'yield_entries').slice(0, 25).map(row => {
      const entry = local?.yieldEntries?.find(item => item.id === row.localId);
      const task = local?.tasks?.find(item => item.id === entry?.taskId);
      const entity = task && state.entities?.[`tasks:${task.id}`];
      return {
      kind: ['create', 'update', 'soft_delete', 'restore'].includes(row.type) ? row.type : 'other',
      status: ['blocked', 'dependency', 'pending', 'retryable'].includes(row.status) ? row.status : 'other',
      attempts: count(row.attempts), lastErrorCode: row.lastErrorCode ? supportErrorCode({ code: row.lastErrorCode }) : null,
      lastErrorAt: date(row.lastErrorAt), taskLinkCheck: yieldRepairReason(row, state, local),
      canonicalTaskMetadataKnown: Boolean(entity?.cloudRow?.id && entity.cloudRow.id === entity.cloudId),
      canonicalTaskMetadataActive: Boolean(entity?.cloudRow?.id && !entity.cloudRow.deleted_at),
      canonicalTaskContextMatches: Boolean(entity?.cloudRow?.homestead_id && entity.cloudRow.homestead_id === row.homesteadId),
      queuedTaskMatchesCanonical: Boolean(entity?.cloudId && entity.cloudId === (row.payload?.task_id || row.payload?.details?.task_id))
    }; })
  };
}
