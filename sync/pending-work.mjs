import {DOMAIN_ORDER,COLLECTIONS,attachmentCloudReady} from './entities.mjs';

// Read-only: never reconcile/enqueue or create mappings while asking whether to
// sign out. Counts come from the live sync owner and current local working copy.
export function pendingWorkSnapshot(state, data, homesteadId, {uncommitted = false} = {}) {
  const unknown = () => Object.freeze({hasPending:true,unknown:true, ...(uncommitted ? {uncommitted:true} : {})});
  if (!state || !data || !Array.isArray(state.outbox) || !Array.isArray(state.conflicts)
    || !state.entities || typeof state.entities !== 'object' || Array.isArray(state.entities)) return unknown();
  for (const collection of Object.values(COLLECTIONS)) {
    if (data[collection] != null && (!Array.isArray(data[collection]) || data[collection].some(row => !row || typeof row !== 'object'))) return unknown();
  }
  if (state.outbox.some(row => !row || typeof row !== 'object') || state.conflicts.some(row => !row || typeof row !== 'object')) return unknown();
  const outbox = Array.isArray(state.outbox) ? state.outbox : [];
  const conflicts = (Array.isArray(state.conflicts) ? state.conflicts : []).filter(item => item.status === 'unresolved');
  const queued = outbox.length;
  const blocked = outbox.filter(item => ['blocked','dependency','retryable','failed'].includes(item.status)).length;
  const attachments = (data.attachments || []).filter(item => item.deletedAt
    ? Boolean(item.storagePath) && item.syncState !== 'synced'
    : !item.storagePath || item.syncState !== 'synced').length;
  const pending = data.settings?.identityPending;
  if (pending != null && (pending.version !== 1 || !pending.homesteads || typeof pending.homesteads !== 'object' || Array.isArray(pending.homesteads))) return unknown();
  const identities = pending?.version === 1 && pending.homesteads && typeof pending.homesteads === 'object' ? pending.homesteads : {};
  const identity = homesteadId && Object.hasOwn(identities,homesteadId) ? 1 : 0;
  const otherIdentity = Object.keys(identities).some(id => id !== homesteadId);
  let localEntries = 0;
  for (const table of DOMAIN_ORDER) {
    for (const row of data[COLLECTIONS[table]] || []) {
      if (row.deletedAt || row.removedAt || (table === 'record_attachments' && !attachmentCloudReady(row))) continue;
      if (outbox.some(item => item.table === table && item.localId === row.id)
        || conflicts.some(item => item.table === table && item.localId === row.id)) continue;
      const key = `${table}:${row.id}`;
      const entity = Object.hasOwn(state.entities,key) ? state.entities[key] : null;
      // A known version without a retained baseline is a supported older state,
      // not evidence that the row was never shared.
      if (!state.initialSyncCompleted || entity?.cloudVersion == null) localEntries++;
    }
  }
  const otherHomestead = Boolean(state.homesteadId && homesteadId && state.homesteadId !== homesteadId && (queued || conflicts.length || localEntries)) || otherIdentity;
  return Object.freeze({queued,blocked,conflicts:conflicts.length,attachments,identity,localEntries,uncommitted:Boolean(uncommitted),otherHomestead,
    hasPending:Boolean(queued || conflicts.length || attachments || identity || localEntries || uncommitted || otherHomestead),unknown:false});
}
