import { COLLECTIONS, DOMAIN_ORDER, attachmentCloudReady, fromCloud, hasMeaningfulData, meaningfulCounts, operationOrder, toCloud } from './entities.mjs';
import { isLegacyOperation, legacyOperationAlreadySatisfied, legacyOperationOrder, validateLegacyOperation } from './legacy-recovery.mjs';

const totals = counts => Object.values(counts).reduce((sum, count) => sum + count, 0);

const RETRYABLE_CODES = new Set(['FETCH', 'NETWORK_ERROR', '408', '425', '429', '500', '502', '503', '504', '520', '522', '524', '40001', '40P01', '53300', '57014', '57P01']);
const LEGACY_PAYLOAD_REFRESH_CODES = new Set(['23503', '23505', '23514', 'P0002', 'LEGACY_TARGET_MISSING', 'SYNC_DEPENDENCY']);

export function isRetryableSyncError(error) {
  const code = String(error?.code || error?.status || error?.statusCode || '').toUpperCase();
  const status = Number(error?.status || error?.statusCode || 0);
  if (RETRYABLE_CODES.has(code) || status >= 500) return true;
  return /failed to fetch|network|timeout|temporar|connection|offline/i.test(String(error?.message || error || ''));
}

const DEPENDENCIES = Object.freeze({
  records: [['homestead_people', 'stewardship.responsiblePersonId'], ['record_attachments', 'primary_photo_id']],
  record_documents: [['records', 'record_id']],
  record_attachments: [['record_documents', 'document_id'], ['records', 'record_id']],
  tasks: [['records', 'record_id'], ['tasks', 'parent_task_id'], ['chore_windows', 'chore_window_id']],
  routines: [['records', 'record_id'], ['chore_windows', 'chore_window_id'], ['homestead_people', 'person_id']],
  routine_occurrences: [['routines', 'routine_id'], ['tasks', 'legacy_task_id']],
  record_relationships: [['records', 'source_record_id'], ['records', 'target_record_id']],
  task_assignments: [['tasks', 'task_id'], ['homestead_people', 'person_id']],
  chronicle_entries: [['records', 'record_id'], ['tasks', 'task_id'], ['chronicle_entries', 'corrects_entry_id']],
  calendar_events: [['records', 'record_id']],
  yield_entries: [['records', 'record_id'], ['tasks', 'task_id'], ['routine_occurrences', 'routine_occurrence_id']],
  notes: [['records', 'record_id']],
  ledger_entries: [['records', 'record_id']],
  ledger_allocations: [['ledger_entries', 'ledger_entry_id'], ['records', 'record_id']]
});

const valueAt = (value, path) => path.split('.').reduce((current, key) => current?.[key], value);
const canonicalValue = value => {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalValue(value[key])]));
};
const comparablePayload = payload => {
  const value = structuredClone(payload || {});
  delete value.id;
  delete value.client_updated_at;
  delete value.source;
  return canonicalValue(value);
};

function dependencyBlockers(operation, outbox) {
  if (operation.type === 'soft_delete') return [];
  return (DEPENDENCIES[operation.table] || []).flatMap(([table, path]) => {
    const rowId = valueAt(operation.payload, path)
      || (operation.table === 'yield_entries' && path === 'task_id' ? operation.payload?.details?.task_id : null);
    if (!rowId) return [];
    return outbox.filter(item => item.id !== operation.id && item.table === table && item.rowId === rowId && ['create', 'restore'].includes(item.type));
  });
}

export class SyncEngine {
  constructor({ state, cloud, readLocal, writeLocal, onStatus = () => {} }) {
    this.state = state;
    this.cloud = cloud;
    this.readLocal = readLocal;
    this.writeLocal = writeLocal;
    this.onStatus = onStatus;
    this.running = null;
  }

  async inspectFirstSync(homesteadId) {
    if (this.state.state.homesteadId && this.state.state.homesteadId !== homesteadId) return { case: 'boundary' };
    if (this.state.state.homesteadId === homesteadId && !this.state.state.initialSyncCompleted
      && ['running', 'failed'].includes(this.state.state.initialSyncState?.status)) {
      return { case: this.state.state.initialSyncState.case, cloudCounts: await this.cloud.counts(), resume: true };
    }
    const local = hasMeaningfulData(this.readLocal());
    const cloudCounts = await this.cloud.counts();
    const cloud = totals(cloudCounts) > 0;
    return { case: local ? (cloud ? 'C' : 'A') : (cloud ? 'B' : 'D'), cloudCounts };
  }

  queueLocalChanges(before, after) {
    // Once a device is bound, preserve edits in the durable outbox even while
    // first-sync/recovery is incomplete. Pushing still waits for initialization.
    if (!this.state.state.enabled || !this.state.state.homesteadId) return;
    for (const table of DOMAIN_ORDER) {
      const collection = COLLECTIONS[table];
      const cloudRows = rows => table === 'record_attachments' ? rows.filter(attachmentCloudReady) : rows;
      const previous = new Map(cloudRows(before[collection] || []).map(row => [row.id, row]));
      const current = new Map(cloudRows(after[collection] || []).map(row => [row.id, row]));
      for (const [id, row] of current) {
        if (table === 'yield_entries' && row.taskId) this.state.linkEntityIdentity(table, id, 'tasks', row.taskId);
        const old = previous.get(id);
        if (!old) {
          this.state.enqueue({ table, localId: id, type: 'create', payload: toCloud(table, row, this.state), clientUpdatedAt: row.updatedAt });
          if (row.deletedAt || row.removedAt) this.state.enqueue({ table, localId: id, type: 'soft_delete', payload: toCloud(table, row, this.state), clientUpdatedAt: row.updatedAt });
        }
        else {
          const wasDeleted = Boolean(old.deletedAt || old.removedAt);
          const isDeleted = Boolean(row.deletedAt || row.removedAt);
          // Once a tombstone is in place, local normalization must not keep
          // rewriting obsolete historical rows back to the cloud.
          if (wasDeleted && isDeleted) continue;
          const oldPayload = comparablePayload(toCloud(table, old, this.state));
          const currentPayload = comparablePayload(toCloud(table, row, this.state));
          if (JSON.stringify(oldPayload) === JSON.stringify(currentPayload) && wasDeleted === isDeleted) continue;
          const type = !wasDeleted && isDeleted ? 'soft_delete' : wasDeleted && !isDeleted ? 'restore' : 'update';
          this.state.enqueue({ table, localId: id, type, payload: toCloud(table, row, this.state), clientUpdatedAt: row.updatedAt });
        }
      }
      for (const [id, row] of previous) {
        if (!current.has(id)) this.state.enqueue({ table, localId: id, type: 'soft_delete', payload: toCloud(table, { ...row, deletedAt: new Date().toISOString() }, this.state) });
      }
    }
  }

  reconcileUntrackedLocalChanges() {
    if (!this.state.state.initialSyncCompleted) return 0;
    const local = this.readLocal();
    let reconciled = null;
    let queued = 0;
    for (const table of DOMAIN_ORDER) {
      const collection = COLLECTIONS[table];
      const rows = table === 'record_attachments'
        ? (local[collection] || []).filter(attachmentCloudReady)
        : (local[collection] || []);
      for (const row of rows) {
        if (this.state.state.outbox.some(item => item.table === table && item.localId === row.id)) continue;
        if (this.state.state.conflicts.some(item => item.table === table && item.localId === row.id && item.status === 'unresolved')) continue;
        const entity = this.state.entity(table, row.id);
        const currentPayload = toCloud(table, row, this.state);
        // Older device state can know the cloud version without retaining the
        // last cloud payload. That is not evidence that the row is missing.
        if (!entity.cloudRow && entity.cloudVersion != null) continue;
        if (!entity.cloudRow || entity.cloudVersion == null) {
          // A local tombstone with no known cloud row is already converged.
          // Do not recreate historical data merely to delete it again.
          if (row.deletedAt || row.removedAt) continue;
          this.state.enqueue({ table, localId: row.id, type: 'create', payload: currentPayload, clientUpdatedAt: row.updatedAt });
          queued += 1;
          continue;
        }
        const cloudLocal = fromCloud(table, entity.cloudRow, this.state);
        const cloudPayload = toCloud(table, cloudLocal, this.state);
        const cloudDeleted = Boolean(entity.cloudRow.deleted_at || entity.cloudRow.removed_at);
        const localDeleted = Boolean(row.deletedAt || row.removedAt);
        // Once both sides agree that a row is deleted, representation differences
        // in historical payload fields are not a new local change. In particular,
        // current Task normalization intentionally drops obsolete recurrence
        // metadata that may remain on an old cloud tombstone.
        if (cloudDeleted && localDeleted) continue;
        if (cloudDeleted && !localDeleted) {
          reconciled ||= structuredClone(local);
          const index = (reconciled[collection] || []).findIndex(item => item.id === row.id);
          if (index >= 0) reconciled[collection][index] = cloudLocal;
          continue;
        }
        if (JSON.stringify(comparablePayload(currentPayload)) === JSON.stringify(comparablePayload(cloudPayload))
          && cloudDeleted === localDeleted) continue;
        const type = !cloudDeleted && localDeleted ? 'soft_delete' : 'update';
        this.state.enqueue({ table, localId: row.id, type, payload: currentPayload, clientUpdatedAt: row.updatedAt });
        queued += 1;
      }
    }
    if (reconciled) this.writeLocal(reconciled, 'sync');
    return queued;
  }

  async initialize(choice, homesteadId) {
    if (this.hasPendingCloudRecovery(homesteadId)) throw new Error('Continue this device’s cloud recovery before starting another setup.');
    const inspection = await this.inspectFirstSync(homesteadId);
    if (inspection.case === 'boundary') throw new Error('This device contains a different Homestead. Synchronization was stopped.');
    if (inspection.case === 'C' && choice !== 'cloud') throw new Error('Two populated Homesteads cannot be merged automatically.');
    this.state.bind(homesteadId);
    this.state.state.initialSyncState = { case: inspection.case, status: 'running', startedAt: new Date().toISOString() };
    this.state.save();
    try {
      if (inspection.case === 'A' && choice === 'upload') await this.uploadInitial();
      else if ((inspection.case === 'B' && choice === 'download') || (inspection.case === 'C' && choice === 'cloud')) {
        if (inspection.case === 'C') await this.state.createVerifiedBackup(this.readLocal(), 'before-cloud-replacement');
        await this.downloadInitial();
      } else if (inspection.case !== 'D') throw new Error('Choose the safe first-sync action shown.');
      this.state.state.initialSyncCompleted = true;
      this.state.state.initialSyncState = { ...this.state.state.initialSyncState, status: 'complete', completedAt: new Date().toISOString() };
      this.state.save();
      await this.sync();
    } catch (error) {
      this.state.state.initialSyncState = { ...this.state.state.initialSyncState, status: 'failed', error: error.message };
      this.state.save();
      throw error;
    }
  }

  async uploadInitial() {
    const local = this.readLocal();
    const expected = Object.fromEntries(DOMAIN_ORDER.map(table => [table, []]));
    await this.state.createVerifiedBackup(local, 'before-first-cloud-migration');
    for (const table of DOMAIN_ORDER) {
      const rows = table === 'record_attachments' ? (local[COLLECTIONS[table]] || []).filter(attachmentCloudReady) : (local[COLLECTIONS[table]] || []);
      for (const row of rows) {
        if (table === 'yield_entries' && row.taskId) this.state.linkEntityIdentity(table, row.id, 'tasks', row.taskId);
        const payload = toCloud(table, row, this.state, 'migration');
        expected[table].push(payload);
        const entity = this.state.entity(table, row.id);
        const pending = this.state.state.outbox.filter(item => item.table === table && item.localId === row.id);
        if (entity.cloudVersion == null && !pending.length) this.state.enqueue({ table, localId: row.id, type: 'create', payload });
        if ((row.deletedAt || row.removedAt) && entity.cloudVersion == null && !pending.some(item => item.type === 'soft_delete')) {
          this.state.enqueue({ table, localId: row.id, type: 'soft_delete', payload });
        }
      }
    }
    await this.push();
    if (this.state.state.outbox.length) throw new Error('Initial upload is incomplete; pending changes were preserved.');
    if (this.state.state.conflicts.some(item => item.status === 'unresolved')) throw new Error('Initial upload needs conflict review and was not marked complete.');
    const localCounts = meaningfulCounts(local);
    const cloudCounts = await this.cloud.counts();
    for (const table of DOMAIN_ORDER) {
      if (cloudCounts[table] < localCounts[table]) throw new Error(`Migration verification failed for ${table}.`);
    }
    await this.cloud.verifyMigration(expected);
  }

  async downloadInitial() {
    const empty = { ...this.readLocal() };
    DOMAIN_ORDER.forEach(table => { empty[COLLECTIONS[table]] = []; });
    await this.writeLocal(empty, 'sync');
    this.state.state.cursors = {};
    this.state.save();
    await this.pull();
  }

  hasPendingCloudRecovery(homesteadId) {
    const value = this.state.state;
    return Boolean(homesteadId && value.homesteadId === homesteadId
      && value.initialSyncState?.case === 'device-cloud-recovery'
      && (!value.initialSyncCompleted || value.initialSyncState.status !== 'complete'));
  }

  canResumeCloudRecovery(homesteadId) {
    if (!this.cloud || !this.state.state.enabled || !this.hasPendingCloudRecovery(homesteadId)
      || this.state.state.outbox.length
      || this.state.state.conflicts.some(item => item.status === 'unresolved')) return false;
    const backup = this.state.readBackup(this.state.state.initialSyncState?.backupId);
    return Boolean(backup && !this.hasUnbackedRecoveryWork(backup));
  }

  hasUnbackedRecoveryWork(backup) {
    // A working-copy commit can survive a close before its outbox commit. An
    // empty queue alone is therefore not proof that there are no newer edits.
    // Compare using isolated mappings so this inspection cannot mutate state.
    const comparison = Object.create(this.state);
    comparison.state = structuredClone(this.state.state);
    comparison.save = () => comparison.state;
    const local = this.readLocal();
    const payload = (table, row) => ({ ...comparablePayload(toCloud(table, row, comparison)), deleted: row.deletedAt || row.removedAt || null });
    const same = (table, a, b) => JSON.stringify(payload(table, a)) === JSON.stringify(payload(table, b));
    try {
      for (const table of DOMAIN_ORDER) {
        const collection = COLLECTIONS[table];
        const rows = local[collection] || [];
        const original = new Map((backup?.data[collection] || []).map(row => [row.id, row]));
        for (const row of rows) {
          if (original.has(row.id) && same(table, row, original.get(row.id))) continue;
          const entity = this.state.state.entities[this.state.entityKey(table, row.id)];
          if (!entity?.cloudRow || !same(table, row, fromCloud(table, entity.cloudRow, comparison))) return true;
        }
        if (Object.entries(this.state.state.entities).some(([key, entity]) => key.startsWith(`${table}:`)
          && entity.cloudRow && !rows.some(row => row.id === entity.localId))) return true;
      }
      return false;
    } catch { return true; } // Unknown or malformed work requires an explicit choice.
  }

  async resumeCloudRecovery(homesteadId) {
    if (!this.canResumeCloudRecovery(homesteadId)) {
      throw new Error('Cloud recovery is paused. Preserve local changes in a backup before choosing cloud replacement.');
    }
    return this.resetDeviceFromCloud(homesteadId, { resume: true });
  }

  async resetDeviceFromCloud(homesteadId, { resume = false } = {}) {
    if (!this.cloud || !homesteadId) throw new Error('Sign in to a cloud Homestead before resetting this device.');
    if (this.state.state.homesteadId && this.state.state.homesteadId !== homesteadId) {
      throw new Error('This device contains a different Homestead. Cloud recovery was stopped.');
    }
    const cloudCounts = await this.cloud.counts();
    if (totals(cloudCounts) === 0) throw new Error('The cloud Homestead is empty. This device was not reset.');
    // Cloud counts can take time. Recheck after awaiting them so work entered
    // during that request never becomes permission to replace the local copy.
    if (resume && !this.canResumeCloudRecovery(homesteadId)) {
      throw new Error('Cloud recovery is paused. Preserve local changes in a backup before choosing cloud replacement.');
    }
    const recoveryCopy = this.readLocal();
    const preserveWorkingCopy = this.hasPendingCloudRecovery(homesteadId)
      && this.hasUnbackedRecoveryWork(this.state.readBackup(this.state.state.initialSyncState?.backupId));
    await this.state.prepareCloudRecovery(recoveryCopy, homesteadId, { preserveWorkingCopy });
    try {
      await this.state.flush();
      if (resume && (this.state.state.outbox.length
        || this.state.state.conflicts.some(item => item.status === 'unresolved')
        || JSON.stringify(this.readLocal()) !== JSON.stringify(recoveryCopy))) {
        throw new Error('Cloud recovery is paused. Preserve local changes in a backup before choosing cloud replacement.');
      }
      await this.downloadInitial();
      this.state.state.initialSyncCompleted = true;
      this.state.state.initialSyncState = {
        ...this.state.state.initialSyncState,
        status: 'complete',
        completedAt: new Date().toISOString()
      };
      this.state.save();
      // Reset to Cloud is cloud-authoritative and must never turn the downloaded
      // baseline into outbound writes. Reconcile only as an invariant check; a
      // non-zero result is a client mapping defect, not permission to edit cloud.
      const baselineChanges = this.reconcileUntrackedLocalChanges();
      const unresolved = this.state.state.conflicts.some(item => item.status === 'unresolved');
      if (baselineChanges || this.state.state.outbox.length || unresolved) {
        throw new Error('The downloaded cloud baseline could not be accepted cleanly. No cloud changes were sent.');
      }
      this.state.state.lastSuccessfulSyncAt = new Date().toISOString();
      this.state.save();
      await this.state.flush();
      this.onStatus('synced');
    } catch (error) {
      this.state.state.initialSyncCompleted = false;
      this.state.state.initialSyncState = {
        ...this.state.state.initialSyncState,
        status: 'failed',
        error: error.message
      };
      this.state.save();
      throw error;
    }
  }

  canResumeQueuedSync(homesteadId) {
    return Boolean(
      this.cloud
      && homesteadId
      && this.state.state.enabled
      && this.state.state.homesteadId === homesteadId
      && !this.state.state.initialSyncCompleted
      && !this.hasPendingCloudRecovery(homesteadId)
      && this.state.state.outbox.length
    );
  }

  async resumeQueuedSync(homesteadId) {
    if (!this.canResumeQueuedSync(homesteadId)) {
      throw new Error('This device does not have a resumable cloud sync queue.');
    }
    if (this.state.state.outbox.some(operation => operation.homesteadId !== homesteadId)) {
      throw new Error('A queued change belongs to a different Homestead.');
    }
    this.state.state.initialSyncCompleted = true;
    this.state.state.initialSyncState = {
      case: 'queued-sync-recovery',
      status: 'running',
      startedAt: new Date().toISOString()
    };
    this.state.save();
    try {
      await this.sync({ retryBlocked: true });
      this.state.state.initialSyncState = {
        ...this.state.state.initialSyncState,
        status: 'complete',
        completedAt: new Date().toISOString()
      };
      this.state.save();
    } catch (error) {
      // Keep normal sync enabled so a transient failure cannot strand the
      // durable outbox behind first-sync controls again.
      this.state.state.initialSyncState = {
        ...this.state.state.initialSyncState,
        status: 'failed',
        error: error.message
      };
      this.state.save();
      throw error;
    }
  }

  async sync({ retryBlocked = false } = {}) {
    if (this.hasPendingCloudRecovery(this.state.state.homesteadId)) {
      throw new Error('Cloud recovery must finish before uploading changes.');
    }
    if (this.running) return this.running;
    // Defer the body until the active promise is installed, including synchronous failures.
    this.running = Promise.resolve().then(async () => {
      try {
        this.onStatus('syncing');
        this.reconcileUntrackedLocalChanges();
        await this.push({ retryBlocked });
        await this.pull();
        this.reconcileUntrackedLocalChanges();
        if (this.state.state.outbox.some(item => item.status === 'pending')) {
          await this.push();
          await this.pull();
          this.reconcileUntrackedLocalChanges();
        }
        const waiting = this.state.state.outbox.length > 0
          || this.state.state.conflicts.some(item => item.status === 'unresolved');
        if (!waiting) this.state.state.lastSuccessfulSyncAt = new Date().toISOString();
        this.state.save();
        await this.state.flush();
        this.onStatus(waiting ? 'attention' : 'synced');
      } catch (error) {
        this.onStatus(navigator.onLine ? 'problem' : 'offline', error);
        throw error;
      } finally { this.running = null; }
    });
    return this.running;
  }

  async push({ retryBlocked = false } = {}) {
    if (retryBlocked) this.state.retryBlocked();
    const queue = [...this.state.state.outbox].sort((a, b) => legacyOperationOrder(a, operationOrder) - legacyOperationOrder(b, operationOrder));
    for (const operation of queue) {
      if (operation.homesteadId !== this.state.state.homesteadId) throw new Error('A queued change belongs to a different Homestead.');
      if (operation.status === 'blocked') continue;
      const legacyError = validateLegacyOperation(operation);
      if (legacyError) {
        this.state.fail(operation, legacyError);
        continue;
      }
      // Only a definite FK rejection permits changing this queued request.
      // A network failure may have committed, even when attempts was zero.
      const repairedTaskReference = this.repairRejectedYieldTaskReference(operation);
      if (repairedTaskReference) await this.state.flush();
      if (!repairedTaskReference && isLegacyOperation(operation) && operation.attempts > 0
        && LEGACY_PAYLOAD_REFRESH_CODES.has(String(operation.lastErrorCode || '').toUpperCase())) {
        const collection = COLLECTIONS[operation.table];
        const localRow = (this.readLocal()[collection] || []).find(item => item.id === operation.localId);
        if (localRow) {
          const entity = this.state.entity(operation.table, operation.localId);
          operation.payload = toCloud(operation.table, localRow, this.state);
          operation.rowId = entity.cloudId;
          if (operation.type !== 'create') operation.baseVersion = entity.cloudVersion;
          operation.idempotencyKey = crypto.randomUUID();
          this.state.save();
        }
      }
      const blockers = dependencyBlockers(operation, this.state.state.outbox);
      if (blockers.length) {
        this.state.waitForDependencies(operation, blockers);
        continue;
      }
      operation.status = 'pending';
      operation.blockedBy = [];
      // An operation's identity and idempotency key must be durable before any
      // cloud mutation can run. A local storage failure pauses the push.
      await this.state.flush();
      try {
        if (operation.table === 'chore_windows' && operation.type === 'create'
          && operation.payload?.system_key && typeof this.cloud.inspectLegacy === 'function') {
          const inspection = await this.cloud.inspectLegacy(operation);
          if (inspection.supported && inspection.row?.system_key === operation.payload.system_key) {
            await this.adoptSystemChoreWindow(operation, inspection.row);
            continue;
          }
        }
        if (isLegacyOperation(operation) && typeof this.cloud.inspectLegacy === 'function') {
          const inspection = await this.cloud.inspectLegacy(operation);
          if (inspection.supported && legacyOperationAlreadySatisfied(operation, inspection.row)) {
            this.state.complete(operation, inspection.row);
            continue;
          }
          if (inspection.supported && operation.type === 'create' && inspection.row) {
            this.state.addConflict(operation, inspection.row);
            continue;
          }
          if (inspection.supported && operation.type !== 'create' && !inspection.row) {
            const error = new Error('The historical target is not present in this Homestead; the change was preserved.');
            error.code = 'LEGACY_TARGET_MISSING';
            this.state.fail(operation, error);
            continue;
          }
          if (inspection.supported && operation.type !== 'create' && operation.baseVersion == null) {
            this.state.addConflict(operation, inspection.row);
            continue;
          }
        }
        const result = await this.cloud.apply(operation);
        if (result.status === 'conflict' && legacyOperationAlreadySatisfied(operation, result.row)) this.state.complete(operation, result.row);
        else if (result.status === 'conflict') this.state.addConflict(operation, result.row);
        else this.state.complete(operation, result.row);
      } catch (error) {
        // A recurring Task may have acquired its one allowed successor on
        // another device. Do not discard this device's changes or retry an
        // impossible update indefinitely: present the existing cloud row as
        // a conflict that the steward can explicitly resolve.
        if (operation.table === 'tasks' && operation.type === 'update'
          && String(error?.code || '') === '23505'
          && typeof this.cloud.getRow === 'function') {
          try {
            const cloudRow = await this.cloud.getRow('tasks', operation.rowId);
            if (cloudRow?.id && cloudRow.version != null) {
              this.state.addConflict(operation, cloudRow);
              continue;
            }
          } catch (_) {
            // Preserve the original error if the conflict lookup fails.
          }
        }
        this.state.fail(operation, error, { retryable: isRetryableSyncError(error) });
        if (this.repairRejectedYieldTaskReference(operation)) {
          // One bounded retry; persist the changed request/key before sending.
          await this.state.flush();
          try {
            const result = await this.cloud.apply(operation);
            if (result.status === 'conflict') this.state.addConflict(operation, result.row);
            else this.state.complete(operation, result.row);
          } catch (retryError) {
            this.state.fail(operation, retryError, { retryable: isRetryableSyncError(retryError) });
          }
        }
      }
    }
    await this.state.flush();
  }

  repairRejectedYieldTaskReference(operation) {
    if (operation.table !== 'yield_entries' || operation.type !== 'create'
      || String(operation.lastErrorCode) !== '23503' || !(operation.attempts > 0)
      || operation.homesteadId !== this.state.state.homesteadId) return false;
    const payload = operation.payload;
    const top = payload?.task_id;
    const detail = payload?.details?.task_id;
    if ((top && detail && top !== detail) || (!top && !detail)) return false;
    const previousId = top || detail;
    const local = this.readLocal();
    const entry = (local.yieldEntries || []).find(item => item.id === operation.localId);
    const task = (local.tasks || []).find(item => item.id === entry?.taskId);
    if (!entry || entry.deletedAt || !task || task.deletedAt) return false;
    const entity = this.state.state.entities[this.state.entityKey('tasks', task.id)];
    const canonical = entity?.cloudRow;
    if (!entity?.cloudId || entity.cloudId === previousId || canonical?.id !== entity.cloudId
      || canonical.homestead_id !== operation.homesteadId || canonical.deleted_at
      || !(previousId === task.id || entity.previousCloudIds?.includes(previousId))) return false;
    operation.payload = { ...payload, task_id: entity.cloudId,
      details: { ...payload.details, task_id: entity.cloudId } };
    operation.idempotencyKey = crypto.randomUUID();
    operation.status = 'pending';
    operation.blockedBy = [];
    this.state.save();
    return true;
  }

  async adoptSystemChoreWindow(operation, cloudRow) {
    const next = structuredClone(this.readLocal());
    const duplicateIds = new Set(
      (next.choreWindows || [])
        .filter(item => !item.deletedAt && item.systemKey === cloudRow.system_key)
        .map(item => item.id)
    );
    duplicateIds.add(cloudRow.id);
    duplicateIds.add(operation.localId);
    this.state.adoptCloudIdentity('chore_windows', operation.localId, cloudRow, duplicateIds);
    const adopted = fromCloud('chore_windows', cloudRow, this.state);
    const firstIndex = Math.max(0, (next.choreWindows || []).findIndex(item => duplicateIds.has(item.id)));
    next.choreWindows = (next.choreWindows || []).filter(item => !duplicateIds.has(item.id));
    next.choreWindows.splice(Math.min(firstIndex, next.choreWindows.length), 0, adopted);
    for (const task of next.tasks || []) {
      if (duplicateIds.has(task.choreWindowId)) task.choreWindowId = operation.localId;
    }
    for (const routine of next.routines || []) {
      if (duplicateIds.has(routine.choreWindowId)) routine.choreWindowId = operation.localId;
    }
    await this.writeLocal(next, 'sync');
    this.state.complete(operation, cloudRow);
  }

  async pull() {
    await this.state.flush();
    if (typeof this.cloud.memberDirectory === 'function') {
      const rows = await this.cloud.memberDirectory();
      const next = structuredClone(this.readLocal());
      next.people ||= [];
      for (const row of rows) {
        const converted = fromCloud('homestead_people', row, this.state);
        const index = next.people.findIndex(item => item.id === converted.id);
        if (index < 0) next.people.push(converted); else next.people[index] = converted;
        const entity = this.state.entity('homestead_people', converted.id);
        entity.cloudVersion = row.version ?? entity.cloudVersion;
        entity.cloudRow = row;
      }
      await this.writeLocal(next, 'sync');
      this.state.save();
      await this.state.flush();
    }
    for (const table of DOMAIN_ORDER) {
      for await (const page of this.cloud.changes(table, this.state.state.cursors[table])) {
        const next = structuredClone(this.readLocal());
        const collection = COLLECTIONS[table];
        next[collection] ||= [];
        for (const row of page.rows) {
          const localId = this.state.localIdForCloud(table, row.id);
          const entity = this.state.entity(table, localId);
          const pending = this.state.state.outbox.find(item => item.table === table && item.localId === localId);
          if (pending && (entity.cloudVersion != null || this.hasPendingCloudRecovery(this.state.state.homesteadId))) {
            // The known cloud version is the base of this queued local edit,
            // not a replacement for it. In-flight pulls must not undo a
            // reopen, Yield deletion, or other change that has yet to push.
            // Recovery may receive an edit before that row's first cloud
            // version is known; retain it for review instead of overwriting it.
            if (row.version !== entity.cloudVersion) this.state.addConflict(pending, row);
            continue;
          }
          const converted = fromCloud(table, row, this.state);
          const index = next[collection].findIndex(item => item.id === converted.id);
          if (index < 0) next[collection].push(converted); else next[collection][index] = converted;
          entity.cloudVersion = row.version ?? entity.cloudVersion;
          entity.cloudRow = row;
        }
        await this.writeLocal(next, 'sync');
        this.state.state.cursors[table] = page.cursor;
        this.state.save();
        await this.state.flush();
      }
    }
  }

  async resolveConflict(conflictId, choice) {
    const conflict = this.state.state.conflicts.find(item => item.id === conflictId && item.status === 'unresolved');
    if (!conflict) return;
    if ((!conflict.cloudRow?.id || conflict.cloudRow.version == null) && typeof this.cloud?.getRow === 'function') {
      conflict.cloudRow = await this.cloud.getRow(conflict.table, conflict.rowId);
      this.state.save();
    }
    const collection = COLLECTIONS[conflict.table];
    const localRow = (this.readLocal()[collection] || []).find(item => item.id === conflict.localId || item.id === conflict.rowId);
    const localDeleted = Boolean(localRow?.deletedAt || localRow?.removedAt);
    if (!conflict.cloudRow?.id || conflict.cloudRow.version == null) {
      if (choice === 'cloud' || localDeleted) {
        const next = structuredClone(this.readLocal());
        next[collection] = (next[collection] || []).filter(item => ![conflict.localId, conflict.rowId].includes(item.id));
        await this.writeLocal(next, 'sync');
        conflict.status = choice === 'cloud' ? 'kept_cloud_absent' : 'local_delete_already_applied';
        conflict.resolvedAt = new Date().toISOString();
        this.state.save();
        await this.sync();
        return;
      }
      if (choice === 'local') {
        const entity = this.state.entity(conflict.table, conflict.localId);
        entity.cloudVersion = null;
        entity.cloudRow = null;
        this.state.enqueue({ table: conflict.table, localId: conflict.localId, type: 'create', payload: conflict.localPayload, baseVersion: null, clientUpdatedAt: conflict.clientUpdatedAt });
        conflict.status = 'use_local_create_queued';
        conflict.resolvedAt = new Date().toISOString();
        this.state.save();
        await this.sync();
        return;
      }
      throw new Error('Unknown conflict resolution.');
    }
    const entity = this.state.entity(conflict.table, conflict.localId);
    entity.cloudId = conflict.cloudRow.id;
    entity.cloudVersion = conflict.cloudRow.version;
    entity.cloudRow = conflict.cloudRow;
    if (choice === 'cloud') {
      const next = structuredClone(this.readLocal());
      next[collection] ||= [];
      const resolved = fromCloud(conflict.table, conflict.cloudRow, this.state);
      let index = next[collection].findIndex(item => item.id === conflict.localId || item.id === conflict.cloudRow.id);
      if (index < 0) { next[collection].push(resolved); index = next[collection].length - 1; } else next[collection][index] = resolved;
      next[collection] = next[collection].filter((item, itemIndex) => itemIndex === index || ![conflict.localId, conflict.cloudRow.id].includes(item.id));
      await this.writeLocal(next, 'sync');
      conflict.status = 'kept_cloud';
    } else if (choice === 'local') {
      const payload = { ...conflict.localPayload, id: conflict.cloudRow.id };
      const operationType = conflict.operationType === 'create'
        ? 'update'
        : (conflict.operationType || (localDeleted ? 'soft_delete' : 'update'));
      this.state.enqueue({ table: conflict.table, localId: conflict.localId, type: operationType, payload, baseVersion: conflict.cloudRow.version, clientUpdatedAt: conflict.clientUpdatedAt });
      conflict.status = 'use_local_queued';
    } else throw new Error('Unknown conflict resolution.');
    conflict.resolvedAt = new Date().toISOString();
    this.state.save();
    await this.sync();
  }
}
