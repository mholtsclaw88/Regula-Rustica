'use strict';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

const STORAGE_KEY = 'regulaRusticaV5';
const appStorage = window.RegulaRusticaStorage || localStorage;
const LEGACY_KEYS = ['regulaRusticaV4', 'regulaRusticaV3'];
const MIGRATION_BACKUP_KEY = 'regulaRusticaPreV5Backup';
const IMPORT_BACKUP_KEY = 'regulaRusticaBeforeImport';
const RECORD_TYPES = ['Animal', 'Land', 'Equipment', 'Structure', 'Work'];
const INACTIVE_RECORD_STATUSES = new Set(['Sold', 'Deceased', 'Processed', 'Archived', 'Inactive', 'Out of Service', 'Completed', 'Cancelled']);
const CURRENT_SCHEMA_VERSION = 14;
const SUPPORTED_SCHEMA_VERSIONS = [5, 6, 7, 8, 9, 10, 11, 12, 13, CURRENT_SCHEMA_VERSION];
let startupMigrationBefore = null;
let todayAvailableExpanded = false;

const RECORD_CONFIG = {
  Animal: {
    plural: 'Animals',
    statuses: ['Active', 'Sold', 'Deceased', 'Processed', 'Archived'],
    events: ['Weight', 'Treatment', 'Moved', 'Breeding', 'Birth / Hatch', 'Purchase', 'Sale', 'Death', 'Slaughtered / Processed']
  },
  Land: {
    plural: 'Land',
    statuses: ['Active', 'Resting', 'Inactive', 'Archived'],
    events: ['Seeded', 'Fertilized', 'Grazed', 'Rest Started', 'Mowed', 'Irrigated', 'Soil Test', 'Tilled', 'Limed / Amended']
  },
  Equipment: {
    plural: 'Equipment',
    statuses: ['Active', 'Out of Service', 'Sold', 'Archived'],
    events: ['Maintenance', 'Repair', 'Inspection', 'Cleaned', 'Fueled', 'Hour Meter', 'Used']
  },
  Structure: {
    plural: 'Structures',
    statuses: ['Active', 'Out of Service', 'Archived'],
    events: ['Inspected', 'Repaired', 'Cleaned', 'Painted / Finished', 'Modified', 'Damage Observed']
  },
  Work: {
    plural: 'Works',
    statuses: ['Planned', 'Active', 'Waiting', 'Completed', 'Cancelled', 'Archived'],
    events: ['Started', 'Progress Update', 'Inspection', 'Delay', 'Material Delivered', 'Milestone Reached', 'Completed']
  }
};

const nowIso = () => new Date().toISOString();
const localDateTime = (value = new Date()) => {
  const date = value instanceof Date ? value : new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
};
const today = () => localDateTime().slice(0, 10);
const uid = () => crypto.randomUUID();
const formatDate = date => date
  ? new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  : 'No date';
const formatMoney = value => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(Number(value || 0));
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);
const asArray = value => Array.isArray(value) ? value : [];
const normalizeProfileCrop = value => window.RegulaRusticaJournal?.normalizeProfileCrop(value) || {
  x: Number.isFinite(Number(value?.x)) ? Math.min(100, Math.max(0, Number(value.x))) : 50,
  y: Number.isFinite(Number(value?.y)) ? Math.min(100, Math.max(0, Number(value.y))) : 50,
  zoom: Number.isFinite(Number(value?.zoom)) ? Math.min(3, Math.max(1, Number(value.zoom))) : 1
};

function canonicalRecordType(type) {
  if (RECORD_TYPES.includes(type)) return type;
  if (type === 'Livestock') return 'Animal';
  if (type === 'Garden' || type === 'Pasture') return 'Land';
  if (type === 'Equipment') return 'Equipment';
  if (type === 'Project' || type === 'Dairy Batch' || type === 'Harvest' || type === 'Preservation') return 'Work';
  return 'Structure';
}

function normalizeRecord(record = {}) {
  const timestamp = record.createdAt || record.created || nowIso();
  return {
    id: record.id || uid(),
    type: canonicalRecordType(record.type),
    name: record.name || 'Unnamed record',
    status: record.status || 'Active',
    identity: record.identity && typeof record.identity === 'object' ? record.identity : {},
    stewardship: record.stewardship && typeof record.stewardship === 'object' ? record.stewardship : {},
    profilePhotoAttachmentId: record.profilePhotoAttachmentId || record.primaryPhotoId || null,
    profilePhotoCrop: normalizeProfileCrop(record.profilePhotoCrop),
    createdAt: timestamp.length === 10 ? `${timestamp}T12:00:00.000Z` : timestamp,
    updatedAt: record.updatedAt || timestamp,
    deletedAt: record.deletedAt || null
  };
}

function normalizeTask(task = {}) {
  const createdAt = task.createdAt || task.created || nowIso();
  const recurrenceRule = window.RegulaRusticaHousekeeping.normalizeRecurrenceRule(task.recurrenceRule);
  return {
    id: task.id || uid(),
    title: task.title || 'Untitled task',
    availableFrom: task.availableFrom ?? task.startDate ?? '',
    dueDate: task.dueDate ?? task.due ?? '',
    focusDate: task.focusDate || '',
    recordId: task.recordId || null,
    completed: Boolean(task.completed ?? task.done),
    description: task.description || '',
    status: task.status || (task.completed || task.done ? 'completed' : 'open'),
    priority: task.priority || 'normal',
    recurrenceRule,
    parentTaskId: task.parentTaskId || null,
    choreWindowId: task.choreWindowId || null,
    yieldType: window.RegulaRusticaTasks.YIELD_TYPES[task.yieldType] ? task.yieldType : null,
    suggestionKey: task.suggestionKey || null,
    createdAt,
    updatedAt: task.updatedAt || createdAt,
    completedAt: task.completedAt || (task.completed || task.done ? nowIso() : null),
    deletedAt: task.deletedAt || null
  };
}

function normalizePerson(person = {}) {
  const createdAt = person.createdAt || nowIso();
  return {
    id: person.id || uid(),
    personType: person.personType === 'member' ? 'member' : 'child',
    displayName: person.displayName || person.name || 'Unnamed person',
    memberId: person.memberId || null,
    status: person.status || 'active',
    active: person.active !== false,
    createdAt,
    updatedAt: person.updatedAt || createdAt,
    deletedAt: person.deletedAt || null,
    removedAt: person.removedAt || null
  };
}

function normalizeAssignment(assignment = {}, people = []) {
  const assignedAt = assignment.assignedAt || assignment.createdAt || nowIso();
  const matchedPerson = assignment.personId
    ? people.find(person => person.id === assignment.personId)
    : people.find(person => person.memberId && person.memberId === assignment.memberId);
  return {
    id: assignment.id || uid(),
    taskId: assignment.taskId || null,
    personId: matchedPerson?.id || assignment.personId || null,
    memberId: matchedPerson?.memberId || assignment.memberId || null,
    assignmentType: assignment.assignmentType || 'assignee',
    assignedAt,
    createdAt: assignment.createdAt || assignedAt,
    updatedAt: assignment.updatedAt || assignedAt,
    removedAt: assignment.removedAt || assignment.deletedAt || null
  };
}

function taskDateText(task) {
  if (task.availableFrom && task.dueDate) return `${formatDate(task.availableFrom)} – ${formatDate(task.dueDate)}`;
  if (task.availableFrom) return `Available ${formatDate(task.availableFrom)}`;
  if (task.dueDate) return `Due ${formatDate(task.dueDate)}`;
  return 'No date';
}

const isTaskVisible = task => !task.deletedAt && task.recurrenceRule?.enabled !== false && task.recurrenceRule?.seriesDeleted !== true;
const choreWindowForTask = task => data.choreWindows.find(choreWindow => !choreWindow.deletedAt && choreWindow.id === task.choreWindowId) || null;
const taskIsOverdue = (task, now = new Date()) => window.RegulaRusticaHousekeeping.taskIsOverdue(task, choreWindowForTask(task), now);
const clockTimeText = value => window.RegulaRusticaTasks.formatClockTime(value);
const choreWindowTimeText = choreWindow => {
  const start = clockTimeText(choreWindow.startTime);
  const end = clockTimeText(choreWindow.endTime);
  if (start && end) return `${start}–${end}`;
  if (start) return `From ${start}`;
  if (end) return `Until ${end}`;
  return '';
};

function createNextLocalOccurrence(task) {
  if (!window.RegulaRusticaTasks.recurrenceEnabled(task)) return;
  const dueDate = window.RegulaRusticaHousekeeping.nextRecurringDueDate(task, today());
  if (!dueDate) return;
  const seriesId = window.RegulaRusticaTasks.recurrenceSeriesId(task);
  if (data.tasks.some(item => window.RegulaRusticaTasks.recurrenceSeriesId(item) === seriesId && window.RegulaRusticaHousekeeping.taskWorkDate(item) === dueDate)) return;
  const timestamp = nowIso();
  data.tasks.push(normalizeTask({
    id: uid(),
    title: task.title,
    description: task.description,
    dueDate,
    focusDate: '',
    recordId: task.recordId,
    priority: task.priority,
    recurrenceRule: { ...task.recurrenceRule },
    parentTaskId: task.id,
    choreWindowId: task.choreWindowId,
    yieldType: task.yieldType,
    suggestionKey: task.suggestionKey,
    createdAt: timestamp,
    updatedAt: timestamp
  }));
}

function normalizeEvent(event = {}) {
  const createdAt = event.createdAt || (event.date?.includes('T') ? event.date : nowIso());
  return {
    id: event.id || uid(),
    recordId: event.recordId || null,
    eventType: event.eventType || 'Other',
    date: (event.date || event.createdAt || today()).slice(0, 10),
    occurredAt: event.occurredAt || (event.date?.includes('T') ? event.date : null),
    value: event.value ?? '',
    unit: event.unit || '',
    details: event.details || event.text || '',
    createdAt,
    updatedAt: event.updatedAt || createdAt,
    deletedAt: event.deletedAt || null
  };
}

function normalizeNote(note = {}) {
  return {
    id: note.id || uid(),
    recordId: note.recordId || null,
    text: note.text || '',
    createdAt: note.createdAt || note.created || note.date || nowIso(),
    updatedAt: note.updatedAt || note.createdAt || note.created || note.date || nowIso(),
    deletedAt: note.deletedAt || null
  };
}

function normalizeLedgerEntry(entry = {}) {
  const createdAt = entry.createdAt || nowIso();
  return {
    id: entry.id || uid(),
    type: entry.type === 'revenue' ? 'income' : entry.type === 'income' ? 'income' : 'expense',
    date: (entry.date || today()).slice(0, 10),
    amount: Number(entry.amount || 0),
    description: entry.description || '',
    recordId: entry.recordId || null,
    currencyCode: entry.currencyCode || 'USD',
    category: entry.category || null,
    vendorOrSource: entry.vendorOrSource || null,
    createdAt,
    updatedAt: entry.updatedAt || createdAt,
    deletedAt: entry.deletedAt || null
  };
}

function normalizeLedgerAllocation(allocation = {}) {
  const createdAt = allocation.createdAt || nowIso();
  return {
    id: allocation.id || uid(),
    ledgerEntryId: allocation.ledgerEntryId || null,
    recordId: allocation.recordId || null,
    amount: Number(allocation.amount || 0),
    createdAt,
    updatedAt: allocation.updatedAt || createdAt,
    deletedAt: allocation.deletedAt || null
  };
}

function normalizeCalendarEvent(event = {}) {
  const createdAt = event.createdAt || nowIso();
  return {
    id: event.id || uid(),
    title: event.title || 'Untitled event',
    startDate: (event.startDate || event.date || today()).slice(0, 10),
    endDate: (event.endDate || event.startDate || event.date || today()).slice(0, 10),
    allDay: event.allDay !== false,
    startTime: event.startTime || '',
    endTime: event.endTime || '',
    location: event.location || '',
    notes: event.notes || '',
    recordId: event.recordId || null,
    recurrenceRule: window.RegulaRusticaHousekeeping.normalizeCalendarRecurrenceRule(event.recurrenceRule),
    createdAt,
    updatedAt: event.updatedAt || createdAt,
    deletedAt: event.deletedAt || null
  };
}

function normalizeYieldEntry(entry = {}) {
  const createdAt = entry.createdAt || nowIso();
  const occurredAt = entry.occurredAt || `${entry.date || today()}T${entry.time || '12:00'}:00`;
  return {
    id: entry.id || uid(),
    recordId: entry.recordId || null,
    taskId: entry.taskId || null,
    type: window.RegulaRusticaTasks.YIELD_TYPES[entry.type] ? entry.type : 'milk',
    occurredAt,
    session: ['morning', 'evening', 'other'].includes(entry.session) ? entry.session : 'other',
    quantity: Number(entry.quantity ?? entry.value ?? 0),
    unit: entry.unit || (entry.type === 'eggs' ? 'eggs' : 'gal'),
    unusableQuantity: Number(entry.unusableQuantity ?? entry.loss ?? 0),
    details: entry.details || entry.notes || '',
    product: entry.product || '',
    legacyEventId: entry.legacyEventId || null,
    createdAt,
    updatedAt: entry.updatedAt || createdAt,
    deletedAt: entry.deletedAt || null
  };
}

function historicalYield(event) {
  const candidate = window.RegulaRusticaHousekeeping.historicalYieldCandidate(event);
  return candidate ? normalizeYieldEntry(candidate) : null;
}

function normalizeHomesteadLogo(value) {
  if (!value || (!value.id && !value.storagePath)) return null;
  return {
    id: value.id || `cloud:${value.storagePath}`,
    storagePath: value.storagePath || '',
    filename: value.filename || 'homestead-logo',
    mimeType: value.mimeType || 'image/jpeg',
    size: Number(value.size || 0),
    syncState: value.storagePath ? 'synced' : value.syncState || 'local',
    syncError: value.syncError || ''
  };
}

function normalizeOnboarding(value = {}) {
  return {
    version: 1,
    step: Math.min(8, Math.max(1, Number(value.step || 1))),
    mode: value.mode === 'shared' ? 'shared' : value.mode === 'local' ? 'local' : null,
    completed: value.completed !== false,
    dismissed: Boolean(value.dismissed)
  };
}

function normalizeSavedIdentity(value = {}) {
  return {
    homesteadName: String(value.homesteadName || 'My Homestead'),
    homesteadMotto: String(value.homesteadMotto || ''),
    homesteadLocation: String(value.homesteadLocation || ''),
    homesteadLogo: normalizeHomesteadLogo(value.homesteadLogo),
    homesteadLogoCrop: normalizeProfileCrop(value.homesteadLogoCrop)
  };
}

function normalizeIdentityPending(value) {
  if (value?.version !== 1) value = {};
  const entries = value?.version === 1 && value.homesteads && typeof value.homesteads === 'object' && !Array.isArray(value.homesteads) ? value.homesteads : {};
  return { version: 1, activeHomesteadId: String(value?.activeHomesteadId || ''), homesteads: Object.fromEntries(
    Object.entries(entries).filter(([id, entry]) => id && entry?.identity && typeof entry.identity === 'object' && !Array.isArray(entry.identity))
      .map(([id, entry]) => [id, { identity: normalizeSavedIdentity(entry.identity), savedAt: String(entry.savedAt || '') }])
  ) };
}

function normalizeData(source = {}, options = {}) {
  const sourceVersion = Number(source.schemaVersion || source.version || 0);
  const events = asArray(source.events).map(normalizeEvent);
  const yieldEntries = asArray(source.yieldEntries).map(normalizeYieldEntry);
  const people = asArray(source.people).map(normalizePerson);
  if (sourceVersion < 6) {
    const migratedIds = new Set(yieldEntries.map(entry => entry.legacyEventId).filter(Boolean));
    events.forEach(event => {
      if (migratedIds.has(event.id)) return;
      const migrated = historicalYield(event);
      if (migrated) yieldEntries.push(migrated);
    });
  }
  const records = asArray(source.records).map(normalizeRecord);
  const tasks = asArray(source.tasks).map(normalizeTask);
  records
    .filter(record => INACTIVE_RECORD_STATUSES.has(record.status))
    .forEach(record => window.RegulaRusticaTasks.disableRecordRecurringTasks(tasks, record.id));
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    settings: {
      homesteadName: source.settings?.homesteadName || 'My Homestead',
      homesteadMotto: source.settings?.homesteadMotto || '',
      homesteadLocation: source.settings?.homesteadLocation || '',
      homesteadLogo: normalizeHomesteadLogo(source.settings?.homesteadLogo),
      homesteadLogoCrop: normalizeProfileCrop(source.settings?.homesteadLogoCrop),
      ...(source.settings?.identityPending?.version === 1 ? { identityPending: normalizeIdentityPending(source.settings.identityPending) } : {}),
      onboarding: normalizeOnboarding(source.settings?.onboarding)
    },
    records,
    tasks,
    people,
    relationships: asArray(source.relationships),
    assignments: asArray(source.assignments).map(assignment => normalizeAssignment(assignment, people)),
    events,
    notes: asArray(source.notes).map(normalizeNote),
    documents: asArray(source.documents).map(normalizeDocument),
    attachments: asArray(source.attachments).map(normalizeAttachment),
    ledger: asArray(source.ledger).map(normalizeLedgerEntry),
    ledgerAllocations: asArray(source.ledgerAllocations).map(normalizeLedgerAllocation),
    calendarEvents: asArray(source.calendarEvents).map(normalizeCalendarEvent),
    yieldEntries,
    // Current-schema empty arrays are saved intent; only missing/legacy lists need defaults.
    choreWindows: (asArray(source.choreWindows).length
      ? asArray(source.choreWindows)
      : options.ensureDefaultChoreWindows === false
        || ((source.schemaVersion === CURRENT_SCHEMA_VERSION || source.version === CURRENT_SCHEMA_VERSION)
          && Array.isArray(source.choreWindows))
        ? [] : window.RegulaRusticaTasks.DEFAULT_WINDOWS)
      .map(value => window.RegulaRusticaTasks.normalizeWindow(value, { applyBuiltInDefaults: options.applyBuiltInDefaults !== false })),
    ...(source.legacy ? { legacy: source.legacy } : {})
  };
}

function legacyIdentity(record, type) {
  const details = record.details || {};
  if (type === 'Animal') {
    return {
      managedAs: 'Individual',
      species: /cow|cattle|jersey/i.test(details.kind || '') ? 'Cattle' : '',
      breed: /jersey/i.test(details.kind || '') ? 'Jersey' : '',
      purpose: details.purpose || 'Mixed',
      legacySummary: details.summary || details.kind || ''
    };
  }
  if (type === 'Land') {
    return {
      landType: record.type === 'Garden' ? 'Garden Plot' : record.type === 'Pasture' ? 'Pasture' : 'Other',
      legacySummary: details.summary || ''
    };
  }
  if (type === 'Equipment') return { equipmentType: details.kind || '', legacySummary: details.summary || '' };
  if (type === 'Work') return { workType: record.type || 'Work', startDate: details.made || details.plantDate || '', legacySummary: details.summary || '' };
  return { structureType: record.type || 'Structure', legacySummary: details.summary || details.kind || '' };
}

function legacyStewardship(record, type) {
  const details = record.details || {};
  return {
    location: details.location || '',
    currentUse: type === 'Land' ? details.purpose || '' : '',
    stage: details.nextAction || '',
    responsible: ''
  };
}

function migrateData(source = {}, sourceKey = 'imported legacy data') {
  const migratedAt = nowIso();
  const records = asArray(source.records).map(record => {
    const type = canonicalRecordType(record.type);
    const createdAt = record.createdAt || record.created || migratedAt;
    return {
      id: record.id || uid(),
      type,
      name: record.name || 'Unnamed record',
      status: record.status === 'Archived' ? 'Archived' : record.status || (type === 'Work' ? 'Active' : 'Active'),
      identity: legacyIdentity(record, type),
      stewardship: legacyStewardship(record, type),
      createdAt: createdAt.length === 10 ? `${createdAt}T12:00:00.000Z` : createdAt,
      updatedAt: migratedAt
    };
  });

  const events = [
    ...asArray(source.history).map(item => normalizeEvent({ ...item, eventType: 'Imported history', details: item.text })),
    ...asArray(source.chronicle).map(item => normalizeEvent({ ...item, eventType: 'Imported milestone', details: item.text })),
    ...asArray(source.milk).flatMap(item => [
      item.am ? normalizeEvent({ recordId: item.recordId, eventType: 'Morning Milk', date: item.date, value: item.am, unit: 'gal' }) : null,
      item.pm ? normalizeEvent({ recordId: item.recordId, eventType: 'Evening Milk', date: item.date, value: item.pm, unit: 'gal' }) : null
    ].filter(Boolean))
  ];

  for (const record of asArray(source.records)) {
    const details = record.details || {};
    if (details.lastGrazed) events.push(normalizeEvent({ recordId: record.id, eventType: 'Grazed', date: details.lastGrazed, details: 'Imported from prior record details' }));
  }

  return normalizeData({
    settings: source.settings,
    records,
    tasks: source.tasks,
    events,
    notes: source.notes,
    ledger: source.ledger,
    ledgerAllocations: source.ledgerAllocations,
    legacy: { sourceKey, migratedAt, snapshot: source }
  });
}

function isSupportedData(value) {
  return SUPPORTED_SCHEMA_VERSIONS.includes(value?.schemaVersion) || SUPPORTED_SCHEMA_VERSIONS.includes(value?.version);
}

const normalizeDocument = value => window.RegulaRusticaDocuments.normalizeDocument(value);
const normalizeAttachment = value => window.RegulaRusticaDocuments.normalizeAttachment(value);

function prepareImportedData(value, sourceName = 'backup') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Backup must contain a data object.');
  if (!Array.isArray(value.records)) throw new Error('Choose a Farm Book backup containing a Records list.');
  const version = value.schemaVersion ?? value.version;
  if (version != null && !isSupportedData(value) && ![3, 4].includes(version)) throw new Error('This backup version is not supported by this app.');
  return isSupportedData(value) ? normalizeData(value) : migrateData(value, sourceName);
}

function safelyStoreBackup(key, rawValue) {
  return appStorage.setItem(key, JSON.stringify({ savedAt: nowIso(), rawValue }));
}

function loadData() {
  const currentRaw = appStorage.getItem(STORAGE_KEY);
  if (currentRaw) {
    try {
      const current = JSON.parse(currentRaw);
      const beforeMigration = normalizeData({ ...current, schemaVersion: CURRENT_SCHEMA_VERSION }, { applyBuiltInDefaults: false });
      const normalized = isSupportedData(current) ? normalizeData(current) : migrateData(current, STORAGE_KEY);
      if (current.schemaVersion !== CURRENT_SCHEMA_VERSION) {
        safelyStoreBackup(MIGRATION_BACKUP_KEY, currentRaw);
        startupMigrationBefore = beforeMigration;
        appStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
      }
      return normalized;
    } catch (error) {
      console.warn('The v5 data could not be read; it has not been overwritten.', error);
      throw error;
    }
  }

  for (const key of LEGACY_KEYS) {
    const legacyRaw = appStorage.getItem(key);
    if (!legacyRaw) continue;
    try {
      const legacyData = JSON.parse(legacyRaw);
      safelyStoreBackup(MIGRATION_BACKUP_KEY, legacyRaw);
      const migrated = migrateData(legacyData, key);
      appStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
      return migrated;
    } catch (error) {
      console.warn(`Legacy data in ${key} could not be migrated and remains untouched.`, error);
      throw error;
    }
  }

  return structuredClone(FIRST_RUN_DATA);
}

function saveData(nextData = data, source = 'user') {
  // A cloud replacement deliberately writes empty collections before pulling.
  // Do not turn that empty Chore Window collection back into local defaults.
  data = normalizeData(nextData, { ensureDefaultChoreWindows: source !== 'sync' });
  const after = structuredClone(data);
  const saving = Promise.resolve(appStorage.setItem(STORAGE_KEY, JSON.stringify(after))).then(() => {
    // Read the preceding committed snapshot here: several saves can share a
    // transaction, and failed saves must be included in the next successful diff.
    const before = persistedData ? structuredClone(persistedData) : null;
    persistedData = structuredClone(after);
    renderAll();
    window.dispatchEvent(new CustomEvent('regula-rustica:data-saved', { detail: { before, after, source } }));
    return after;
  });
  saving.catch(error => console.warn('The Farm Book save did not finish.', error));
  return saving;
}

function materializeRecurringTasks(source = 'recurrence') {
  const before = JSON.stringify(data.tasks);
  window.RegulaRusticaTasks.stabilizeRecurringTasks(data.tasks, {
    targetDate: today(),
    nextDueDate: window.RegulaRusticaHousekeeping.nextRecurringDueDate,
    makeId: uid,
    now: nowIso()
  });
  if (before === JSON.stringify(data.tasks)) return false;
  saveData(data, source);
  return true;
}

async function syncLocalAttachments({ requireAll = false } = {}) {
  if (attachmentSyncPromise) return attachmentSyncPromise;
  if (!window.RegulaRusticaDocuments.canSync()) return { synced: 0, failed: 0 };
  attachmentSyncPromise = (async () => {
    let synced = 0;
    let failed = 0;
    let changed = false;
    for (const attachment of data.attachments) {
      if (attachment.deletedAt) {
        if (!attachment.storagePath || attachment.syncState === 'synced') continue;
        try {
          await window.RegulaRusticaDocuments.removeRemote([attachment.storagePath]);
          attachment.syncState = 'synced';
          attachment.syncError = '';
          synced += 1;
        } catch (error) {
          attachment.syncState = 'failed';
          attachment.syncError = error.message || 'Cloud deletion failed.';
          failed += 1;
        }
        changed = true;
        continue;
      }
      if (attachment.storagePath && attachment.syncState === 'synced') continue;
      let local;
      try { local = await window.RegulaRusticaDocuments.readLocal(attachment.id); }
      catch (_) { local = null; }
      if (!local?.blob) {
        attachment.syncState = 'failed';
        attachment.syncError = 'The local attachment copy is unavailable.';
        failed += 1;
        changed = true;
        continue;
      }
      attachment.syncState = 'pending';
      attachment.syncError = '';
      try {
        Object.assign(attachment, await window.RegulaRusticaDocuments.uploadStored(attachment));
        synced += 1;
      } catch (error) {
        attachment.syncState = 'failed';
        attachment.syncError = error.message || 'Cloud upload failed.';
        failed += 1;
      }
      changed = true;
    }
    if (changed) await saveData(data, 'attachment-sync');
    if (requireAll && failed) throw new Error(`${failed} attachment${failed === 1 ? '' : 's'} could not be synchronized. Local copies are still available.`);
    return { synced, failed };
  })().finally(() => { attachmentSyncPromise = null; });
  return attachmentSyncPromise;
}

function exportData() {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  link.download = `regula-rustica-v${CURRENT_SCHEMA_VERSION}-${today()}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
}

window.RegulaRusticaLocal = {
  read: () => structuredClone(data),
  // Cloud Task completion already materializes the next recurring occurrence.
  // Do not run recurrence normalization during every paginated sync write.
  write: (nextData, source = 'sync') => saveData(nextData, source),
  exportBackup: exportData,
  storageKey: STORAGE_KEY,
  materializeRecurringTasks
};

let pendingRestore = null;
let restoreBusy = false;

function restoreStatus(message) { $('#backupRestoreStatus').textContent = message; }

function finishRestoreDialog() {
  pendingRestore = null;
  $('#importData').value = '';
  $('#backupRestoreConfirm').close();
  $('#restoreBackup').focus();
}

function cancelRestore() {
  if (restoreBusy) return;
  finishRestoreDialog();
  restoreStatus('Restore cancelled. Your current Farm Book and safety copy have not changed.');
}

async function selectRestore(file) {
  if (!file || restoreBusy || pendingRestore) return;
  restoreBusy = true;
  $('#restoreBackup').disabled = true;
  try {
    const imported = prepareImportedData(JSON.parse(await file.text()), file.name || 'backup');
    pendingRestore = { imported, name: file.name || 'backup.json' };
    $('#backupRestoreFile').textContent = `Selected file: ${pendingRestore.name}. Homestead: ${imported.settings.homesteadName}. ${imported.records.length} Records.`;
    $('#backupRestoreConfirm').showModal();
    $('#backupRestoreCancel').focus();
    restoreStatus('Backup checked. Review the replacement before continuing.');
  } catch (error) {
    restoreStatus(`Backup could not be restored. ${error.message || 'The file could not be read.'} Your current Farm Book and safety copy have not changed.`);
  } finally {
    $('#importData').value = '';
    restoreBusy = false;
    $('#restoreBackup').disabled = false;
  }
}

async function confirmRestore() {
  if (restoreBusy || !pendingRestore) return;
  restoreBusy = true;
  const imported = pendingRestore.imported;
  const previousData = structuredClone(data);
  const previousRaw = appStorage.getItem(STORAGE_KEY) ?? JSON.stringify(previousData);
  let replacementStarted = false;
  for (const id of ['backupRestoreReplace', 'backupRestoreCancel', 'restoreBackup']) $(`#${id}`).disabled = true;
  restoreStatus('Saving and checking your current Farm Book before replacement…');
  try {
    const rawValue = JSON.stringify(data);
    await safelyStoreBackup(IMPORT_BACKUP_KEY, rawValue);
    // Read the committed device copy, rather than the staged in-memory value.
    const committed = await appStorage.backend.readAll();
    if (JSON.parse(committed.get(IMPORT_BACKUP_KEY) || 'null')?.rawValue !== rawValue) throw new Error('The safety copy could not be verified. Your Farm Book has not been replaced.');
    $('#downloadBeforeRestore').hidden = false;
    replacementStarted = true;
    await saveData(imported);
    finishRestoreDialog();
    restoreStatus('Backup restored and saved on this device. Download the pre-restore copy here if you need your previous work.');
  } catch (error) {
    if (replacementStarted) {
      // Failed ordinary edits remain drafts, but a failed replacement must not
      // become the next restore's pre-restore copy or an ordinary save's input.
      // setItem stages the prior bytes synchronously, even if disk retries fail.
      data = previousData;
      try { await appStorage.setItem(STORAGE_KEY, previousRaw); }
      catch { /* Original work remains staged for the shared Retry saving action. */ }
      renderAll();
    }
    restoreStatus(`Backup could not be restored. ${error.message || 'Saving was interrupted.'} Keep this app open; your pre-restore copy is available if it was saved.`);
    finishRestoreDialog();
  } finally {
    restoreBusy = false;
    for (const id of ['backupRestoreReplace', 'backupRestoreCancel', 'restoreBackup']) $(`#${id}`).disabled = false;
    $('#restoreBackup').focus();
  }
}

const seedTimestamp = nowIso();
const SEED_DATA = {
  schemaVersion: CURRENT_SCHEMA_VERSION,
  settings: { homesteadName: 'Wood Thief Homestead', onboarding: { version: 1, step: 8, completed: true } },
  records: [
    { id: 'daisy', type: 'Animal', name: 'Daisy', status: 'Active', identity: { managedAs: 'Individual', species: 'Cattle', breed: 'Jersey', purpose: 'Dairy' }, stewardship: { location: 'Barn and east pasture', responsible: '', currentUse: 'Milk cow', stage: '' }, createdAt: seedTimestamp, updatedAt: seedTimestamp },
    { id: 'north', type: 'Land', name: 'North Paddock', status: 'Resting', identity: { landType: 'Pasture', size: '2 acres' }, stewardship: { currentUse: 'Rotational grazing', currentOccupants: '', rotationStage: 'Resting' }, createdAt: seedTimestamp, updatedAt: seedTimestamp },
    { id: 'tractor', type: 'Equipment', name: 'Ford 8N', status: 'Active', identity: { equipmentType: 'Tractor', make: 'Ford', model: '8N' }, stewardship: { location: 'Machine shed', responsible: '', serviceInterval: '' }, createdAt: seedTimestamp, updatedAt: seedTimestamp },
    { id: 'woodshed', type: 'Work', name: 'Build Woodshed', status: 'Planned', identity: { workType: 'Construction', startDate: '', targetDate: '', linkedRecordId: '' }, stewardship: { responsible: '', stage: 'Planning', blockedBy: '' }, createdAt: seedTimestamp, updatedAt: seedTimestamp }
  ],
  tasks: [{ id: uid(), title: 'Check Daisy and record morning milk', dueDate: today(), recordId: 'daisy', completed: false, createdAt: seedTimestamp, completedAt: null }],
  people: [],
  assignments: [],
  events: [],
  notes: [],
  documents: [],
  attachments: [],
  ledger: [],
  calendarEvents: [],
  yieldEntries: [],
  choreWindows: window.RegulaRusticaTasks.DEFAULT_WINDOWS.map(window.RegulaRusticaTasks.normalizeWindow)
};

const FIRST_RUN_DATA = {
  schemaVersion: CURRENT_SCHEMA_VERSION,
  settings: { homesteadName: 'My Homestead', onboarding: { version: 1, step: 1, mode: null, completed: false, dismissed: false } },
  records: [], tasks: [], people: [], assignments: [], events: [], notes: [], documents: [], attachments: [],
  ledger: [], ledgerAllocations: [], calendarEvents: [], yieldEntries: [], relationships: [],
  choreWindows: window.RegulaRusticaTasks.DEFAULT_WINDOWS.map(window.RegulaRusticaTasks.normalizeWindow)
};

let data = loadData();
let persistedData = structuredClone(data);
let currentRecordId = null;
let priorView = 'records';
let modalMode = '';
let editId = null;
let contextRecordId = null;
let calendarMonth = new Date();
let calendarView = 'month';
let calendarDefaultDate = null;
let yieldCompletionTaskId = null;
let pendingDocumentFiles = [];
let pendingDocumentAttachments = new Map();
let pendingDocumentFileKeys = new WeakMap();
let eventDraftRecordState = null;
let attachmentSyncPromise = null;
let journalFilter = 'all';
let profileCropAttachmentId = null;
let pendingHomesteadLogoFile = null;
let preparedHomesteadLogo = null;
let identitySaveInProgress = false;
let identityContextDeferred = false;
let removeHomesteadLogoRequested = false;
let homesteadLogoPreviewUrl = '';
let homesteadLogoCropDraft = normalizeProfileCrop(data.settings.homesteadLogoCrop);
let profileCropDraft = normalizeProfileCrop();
let settingsSection = 'home';

function recordById(id) {
  return data.records.find(record => record.id === id);
}

function recordName(id) {
  return recordById(id)?.name || '';
}

function activePeople() {
  const seen = new Set();
  return data.people.filter(person => {
    const status = String(person.status || '').toLowerCase();
    if (!person.id || person.deletedAt || person.removedAt || person.active === false
      || ['inactive', 'archived', 'removed', 'suspended'].includes(status)) return false;
    const key = person.memberId ? `member:${person.memberId}` : `person:${person.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => personDisplayName(a).localeCompare(personDisplayName(b)));
}

function personDisplayName(person = {}) {
  return person.displayName || person.name || 'Unnamed person';
}

function assignmentForTask(taskId) {
  return data.assignments.find(assignment => assignment.taskId === taskId && !assignment.removedAt && assignment.assignmentType === 'assignee');
}

function personForAssignment(assignment) {
  if (!assignment) return null;
  return data.people.find(person => person.id === assignment.personId)
    || data.people.find(person => person.memberId && person.memberId === assignment.memberId)
    || null;
}

function assigneeName(taskId) {
  const assignment = assignmentForTask(taskId);
  if (!assignment) return '';
  return personForAssignment(assignment)?.displayName || 'Former household person';
}

function setTaskAssignee(taskId, personId) {
  const timestamp = nowIso();
  const current = data.assignments.filter(assignment => assignment.taskId === taskId && !assignment.removedAt && assignment.assignmentType === 'assignee');
  if (current.length === 1 && current[0].personId === personId) return;
  current.forEach(assignment => {
    assignment.removedAt = timestamp;
    assignment.updatedAt = timestamp;
  });
  if (!personId) return;
  const person = data.people.find(item => item.id === personId && !item.deletedAt);
  if (!person) return;
  data.assignments.push(normalizeAssignment({
    id: uid(), taskId, personId: person.id, memberId: person.memberId,
    assignmentType: 'assignee', assignedAt: timestamp, createdAt: timestamp, updatedAt: timestamp
  }, data.people));
}

function addEvent(recordId, eventType, details = '', options = {}) {
  data.events.unshift(normalizeEvent({
    id: uid(),
    recordId,
    eventType,
    date: options.date || today(),
    value: options.value || '',
    unit: options.unit || '',
    details,
    createdAt: nowIso()
  }));
}

function showView(id) {
  if (id !== 'settings') closeAccountCloudDialogs();
  $$('.view,.record-shell').forEach(element => element.classList.remove('active'));
  $$('.nav button').forEach(button => button.classList.toggle('active', button.dataset.view === id));
  $(`#${id}`).classList.add('active');
  priorView = id;
  if (id === 'records') renderRecords();
  if (id === 'settings') showSettingsSection('home', false);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function settingsOperatingMode() {
  const context = window.REGULA_RUSTICA_CLOUD_CONTEXT;
  if (context?.homesteadId) {
    if ($('#premiumStatus')?.classList.contains('error')) return 'Cloud Sync paused · plan check unavailable';
    const premium = context.premium;
    const premiumEndsAt = premium?.ends_at ? Date.parse(premium.ends_at) : Infinity;
    if (premium?.status !== 'active' || premium.plan_key !== 'premium' || premiumEndsAt <= Date.now())
      return 'Cloud Sync paused · Premium needed';
    if (!window.RegulaRusticaSync) return 'Checking Cloud Sync';
    const sync = window.RegulaRusticaSync?.getStatus?.();
    if (sync?.recovery) return sync.state === 'syncing' ? 'Recovering cloud copy' : 'Cloud recovery paused';
    if (sync?.label === 'Sync setup' || window.RegulaRusticaSync?.isInitialized() === false) return 'Cloud setup needed on this device';
    if (sync?.state === 'issue') return 'Sync needs attention';
    if (sync?.state === 'offline') return 'Offline · local work safe';
    return 'Cloud connected';
  }
  if (context?.session) return 'Signed in · local until joined';
  return 'Local only';
}

function renderAccountCloudOverview() {
  if (!$('#accountCloudAccountState')) return;
  const context = window.REGULA_RUSTICA_CLOUD_CONTEXT;
  const configured = Boolean(window.REGULA_RUSTICA_CLOUD?.url && window.REGULA_RUSTICA_CLOUD?.publishableKey);
  const authError = !context && $('#cloudStatus')?.classList.contains('error');
  const signedIn = Boolean(context?.session);
  const joined = Boolean(context?.homesteadId);
  const premium = context?.premium;
  const premiumError = joined && $('#premiumStatus')?.classList.contains('error');
  const premiumEndsAt = premium?.ends_at ? Date.parse(premium.ends_at) : Infinity;
  const premiumActive = joined && premium?.status === 'active' && premium.plan_key === 'premium' && premiumEndsAt > Date.now();
  const sync = window.RegulaRusticaSync?.getStatus?.();
  const accountState = !configured || authError ? 'Cloud unavailable' : !context ? 'Checking account…' : signedIn ? 'Signed in' : 'Not signed in';
  $('#accountCloudAccountState').textContent = accountState;
  $('#accountCloudAccountDetail').textContent = joined
    ? `${context.role || 'Member'} of ${context.homesteadIdentity?.name || 'this Homestead'}`
    : signedIn ? 'Create a Homestead or accept an invitation.' : 'Local work remains available without an account.';
  $('#accountCloudPremiumState').textContent = !joined ? 'Available after joining' : premiumError ? 'Status unavailable' : premiumActive ? 'Active' : 'Not active';
  $('#accountCloudPremiumDetail').textContent = premiumError ? 'Plan status could not be checked. Local work remains safe.' : premiumActive
    ? 'Cloud Sync and Cyril are included for this Homestead.'
    : joined ? 'A Steward can activate Premium for this Homestead.' : 'Premium is tied to a shared Homestead.';
  $('#accountCloudDeviceState').textContent = joined ? (sync?.label || 'Checking sync…') : 'Local only';
  $('#accountCloudDeviceDetail').textContent = joined ? (sync?.detail || 'Checking this device…') : 'Saved on this device.';

  let title = 'Your Farm Book works on this device';
  let detail = 'An account is optional until you are ready to connect a Homestead.';
  let action = 'Sign in';
  let target = 'accountCloudAccountDetails';
  if (!configured) { title = 'Cloud access needs app setup'; detail = 'The person who provided this app must configure its cloud connection. You can keep working on this device and download backups.'; action = 'Open backups'; target = 'accountCloudBackupDetails'; }
  else if (authError) { title = 'Cloud access is unavailable'; detail = 'Local records and backups remain available. Review the account details for the error.'; action = 'Review account'; }
  else if (!context) { title = 'Checking your account…'; detail = 'Your local records remain available.'; action = ''; }
  else if (signedIn && !joined) { title = 'Connect your Homestead'; detail = 'Create one or accept a private invitation before activating Cloud Sync.'; action = 'Continue'; }
  else if (premiumError) { title = 'Premium status could not be checked'; detail = 'Cloud Sync is paused; your changes remain saved on this device.'; action = 'Review plan'; target = 'accountCloudPremiumDetails'; }
  else if (joined && !premiumActive) { title = 'Premium is needed for Cloud Sync'; detail = 'Your changes remain saved on this device.'; action = 'View plan'; target = 'accountCloudPremiumDetails'; }
  else if (sync?.recovery) { title = sync.state === 'syncing' ? 'Continuing this device’s cloud download' : 'Cloud recovery needs attention'; detail = sync.detail; action = sync.state === 'syncing' ? '' : 'Review recovery'; target = 'accountCloudDeviceDetails'; }
  else if (sync?.label === 'Sync setup') { title = 'Finish syncing this device'; detail = 'Premium is active; choose how this device should begin. Nothing is merged automatically.'; action = 'Finish setup'; target = 'accountCloudDeviceDetails'; }
  else if (sync?.state === 'issue') { title = 'Sync needs attention'; detail = 'Review this device’s sync details before retrying.'; action = 'Review issue'; target = 'accountCloudDeviceDetails'; }
  else if (sync?.state === 'offline') { title = 'You are offline'; detail = 'Your work remains on this device until Cloud Sync can resume.'; action = ''; }
  else if (sync?.state === 'syncing') { title = 'Syncing your Homestead'; detail = 'Changes are being synchronized.'; action = ''; }
  else if (sync?.state === 'synced') { title = 'Your Homestead is in step'; detail = 'This device has completed Cloud Sync.'; action = ''; }
  else if (premiumActive) { title = 'Checking this device…'; detail = 'Premium is active. Your local records remain available.'; action = ''; }
  $('#accountCloudNextTitle').textContent = title;
  $('#accountCloudNextDetail').textContent = detail;
  const next = $('#accountCloudNextAction');
  next.textContent = action;
  next.dataset.accountCloudOpen = target;
  next.classList.toggle('hidden', !action);
}

function renderSettingsSummary() {
  if (!$('#settingsSummaryName')) return;
  const people = activePeople().length;
  const windows = data.choreWindows.filter(item => !item.deletedAt && item.enabled).length;
  $('#settingsSummaryName').textContent = data.settings.homesteadName || 'My Homestead';
  $('#settingsSummaryPeople').textContent = `${people} ${people === 1 ? 'person' : 'people'}`;
  $('#settingsSummaryWindows').textContent = `${windows} active`;
  $('#settingsSummaryMode').textContent = settingsOperatingMode();
  renderAccountCloudOverview();
}

function showSettingsSection(section = 'home', focus = true) {
  if (section !== 'cloud') closeAccountCloudDialogs();
  settingsSection = section;
  const home = $('#settingHome');
  if (!home) return;
  home.classList.toggle('hidden', section !== 'home');
  $$('[data-settings-panel]').forEach(panel => panel.classList.toggle('hidden', panel.dataset.settingsPanel !== section));
  if (section === 'cloud' && $('#settingCloud').dataset.pendingAccountCloud === 'true') {
    delete $('#settingCloud').dataset.pendingAccountCloud;
    $('[data-account-cloud-open="accountCloudAccountDetails"]')?.click();
  }
  renderSettingsSummary();
  if (focus) (section === 'home' ? $('.settings-page-head h2') : $(`[data-settings-panel="${section}"] h2`))?.focus?.({ preventScroll: true });
  if (focus) window.scrollTo({ top: 0, behavior: 'smooth' });
}

function openRecord(id) {
  currentRecordId = id;
  journalFilter = 'all';
  $$('[data-journal-filter]').forEach(button => {
    const active = button.dataset.journalFilter === 'all';
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  $$('.view,.record-shell').forEach(element => element.classList.remove('active'));
  $$('.nav button').forEach(button => button.classList.remove('active'));
  $('#recordView').classList.add('active');
  activateRecordSection('overview');
  renderRecord();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function activateRecordSection(section, options = {}) {
  $$('.record-section-nav button').forEach(button => {
    const active = button.dataset.recordSection === section;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  $$('.record-section-panel').forEach(panel => panel.classList.toggle('active', panel.dataset.recordSectionPanel === section));
  if (options.scroll) $('.record-workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function displayValue(value) {
  if (value === null || value === undefined || value === '') return '';
  return String(value);
}

function identityParts(record) {
  const identity = record.identity || {};
  if (record.type === 'Animal') return [identity.managedAs, identity.species, identity.breed, identity.purpose, identity.quantity ? `Quantity: ${identity.quantity}` : ''];
  if (record.type === 'Land') return [identity.landType, identity.size];
  if (record.type === 'Equipment') return [identity.equipmentType, identity.make, identity.model];
  if (record.type === 'Structure') return [identity.structureType, identity.location];
  if (record.type === 'Work') return [identity.workType, identity.targetDate ? `Target: ${formatDate(identity.targetDate)}` : '', identity.linkedRecordId ? `Linked to: ${recordName(identity.linkedRecordId)}` : ''];
  return [];
}

function identityText(record) {
  return identityParts(record).map(displayValue).filter(Boolean).join(' · ') || 'No identifying details yet.';
}

function recordMetadataText(record) {
  return [record.type, ...identityParts(record)]
    .map(displayValue)
    .filter((value, index, values) => value && (!index || value.toLocaleLowerCase() !== values[index - 1].toLocaleLowerCase()))
    .join(' · ');
}

function stewardshipText(record) {
  const stewardship = record.stewardship || {};
  const labels = {
    location: 'Location', currentUse: 'Use', currentOccupants: 'Occupants', rotationStage: 'Rotation', responsible: 'Responsible',
    serviceInterval: 'Service', condition: 'Condition', stage: 'Stage', blockedBy: 'Blocked by'
  };
  return Object.entries(stewardship)
    .filter(([key, value]) => displayValue(value) && !(record.type === 'Animal' && key === 'stage'))
    .map(([key, value]) => `${labels[key] || key}: ${value}`)
    .join(' · ') || 'No current stewardship details.';
}

function createSuggestedTask(record, suggestion) {
  if (window.RegulaRusticaTasks.suggestionEnabled(data.tasks, record.id, suggestion.key)) return;
  const timestamp = nowIso();
  const choreWindow = data.choreWindows.find(item => item.systemKey === suggestion.windowKey && !item.deletedAt);
  const recurrenceRule = { frequency: suggestion.frequency, interval: 1, mode: 'fixed_schedule', enabled: true };
  const reactivated = window.RegulaRusticaTasks.reactivateSuggestedTask(data.tasks, record.id, suggestion.key, { dueDate: today(), choreWindowId: choreWindow?.id || null, yieldType: suggestion.yieldType, recurrenceRule, updatedAt: timestamp });
  if (reactivated) {
    saveData();
    return;
  }
  data.tasks.push(normalizeTask({id:uid(),recordId:record.id,title:suggestion.title,dueDate:today(),recurrenceRule,choreWindowId:choreWindow?.id||null,yieldType:suggestion.yieldType,suggestionKey:suggestion.key,createdAt:timestamp,updatedAt:timestamp}));
  saveData();
}

function renderSuggestedTasks(record) {
  const root=$('#suggestedTasks'); root.innerHTML='';
  const suggestions=window.RegulaRusticaTasks.suggestedTasks(record);
  if (!suggestions.length) return;
  const heading=document.createElement('div'); heading.className='section-head'; heading.innerHTML='<div><h3>Suggested Tasks</h3><p class="muted">Built-in recommendations stay available and can be enabled whenever useful.</p></div>'; root.append(heading);
  suggestions.forEach(suggestion=>{const enabled=window.RegulaRusticaTasks.suggestionEnabled(data.tasks,record.id,suggestion.key);const row=document.createElement('div');row.className='routine-management-row suggested';row.innerHTML=`<div><strong>${escapeHtml(suggestion.title)}</strong><div class="meta">${enabled?'Enabled':'Disabled'} · ${escapeHtml(suggestion.frequency)}${suggestion.yieldType?' · records Yield on completion':''}</div></div><button class="btn secondary">${enabled?'Disable':'Enable'}</button>`;row.querySelector('button').addEventListener('click',()=>{if(enabled){window.RegulaRusticaTasks.disableSuggestedTask(data.tasks,record.id,suggestion.key,nowIso());saveData();}else createSuggestedTask(record,suggestion);});root.append(row);});
}

function completeTask(task) {
  if (task.completed) return;
  task.completed = true;
  task.status = 'completed';
  task.completedAt = nowIso();
  task.updatedAt = task.completedAt;
  if (task.recordId) addEvent(task.recordId, 'Task completed', task.title);
  if (task.recurrenceRule && !window.RegulaRusticaSync?.isInitialized?.()) createNextLocalOccurrence(task);
}

function openTaskYield(task) {
  const yieldType = task.yieldType;
  const defaults = window.RegulaRusticaHousekeeping.yieldDefaultsForTask(task, data.choreWindows);
  const workDate = defaults.date || today();
  const yieldLabel = window.RegulaRusticaTasks.YIELD_TYPES[yieldType]?.label || 'Yield';
  openModal('yield', null, task.recordId, yieldType, workDate, task);
  $('#modalTitle').textContent = `How much ${yieldLabel.toLowerCase()}?`;
  $('#modalSubtitle').textContent = `${recordName(task.recordId)} · ${task.title}`;
  $('#modalSubtitle').classList.remove('hidden');
  $('#modalSubmit').textContent = 'Save Yield & Complete';
  $('#modalCompleteWithoutYield').textContent = 'Complete only';
  $('#modalCompleteWithoutYield').classList.remove('hidden');
}

function showTaskActionStatus(message) {
  const status = $('#taskActionStatus');
  $('#taskActionStatusText').textContent = message;
  status.classList.toggle('hidden', !message);
}

function reopenTaskFromModal(deleteLinkedYield = false) {
  const task = data.tasks.find(item => item.id === editId && !item.deletedAt);
  if (!task) {
    alert('This Task was removed or replaced. Close this dialog and select the Task again.');
    return;
  }
  const linkedYields = window.RegulaRusticaHousekeeping.reopenTask(task, data.yieldEntries, { deleteLinkedYield, timestamp: nowIso() });
  const date = window.RegulaRusticaHousekeeping.taskWorkDate(task);
  return Promise.resolve(saveData()).then(() => {
    $('#modal').close();
    const yieldMessage = deleteLinkedYield
      ? `${linkedYields.length} linked Yield record${linkedYields.length === 1 ? '' : 's'} deleted.`
      : 'Linked Yield kept.';
    showTaskActionStatus(`${task.title}${date ? ` (${formatDate(date)})` : ''} reopened. ${yieldMessage} Saved on this device.`);
  });
}

function clearModalSaveError() {
  $('#modalSaveError').textContent = '';
  $('#modalSaveError').classList.add('hidden');
}

function showModalSaveError(message = 'Saving could not finish on this device.') {
  $('#modalSaveError').textContent = modalMode === 'ledger'
    ? `${message} Your draft is still here. Keep this form open and choose Save to try again.`
    : `${message} Keep this form open and review your entries before closing.`;
  $('#modalSaveError').classList.remove('hidden');
}

function openTaskReopen(task, linkedYields) {
  clearModalSaveError();
  showTaskActionStatus('');
  yieldCompletionTaskId = null;
  modalMode = 'reopen-task';
  editId = task.id;
  contextRecordId = task.recordId || null;
  const count = linkedYields.length;
  $('#modalTitle').textContent = 'Reopen completed Task?';
  $('#modalSubtitle').textContent = `${task.title}${window.RegulaRusticaHousekeeping.taskWorkDate(task) ? ` · ${formatDate(window.RegulaRusticaHousekeeping.taskWorkDate(task))}` : ''}`;
  $('#modalSubtitle').classList.remove('hidden');
  $('#modalFields').innerHTML = `<p>This Task has ${count} linked Yield record${count === 1 ? '' : 's'}. Choose whether to keep or delete ${count === 1 ? 'it' : 'them'}.</p>`;
  $('#modalDelete').classList.add('hidden');
  $('#modalForm').classList.remove('yield-task-completion');
  $('#modalForm').classList.remove('form-modal-long');
  $('#modalForm').dataset.formMode = 'reopen-task';
  $('#modalCancel').classList.remove('hidden');
  $('#modalCompleteWithoutYield').textContent = `Reopen and delete ${count === 1 ? 'Yield' : `${count} Yield records`}`;
  $('#modalCompleteWithoutYield').classList.remove('hidden');
  $('#modalSubmit').textContent = 'Reopen task only';
  $('#modalSubmit').classList.remove('hidden');
  $('#modal').showModal();
}

function chooseMatchingYieldTask(yieldEntry) {
  const matches = window.RegulaRusticaHousekeeping.matchingYieldTasks(data.tasks, yieldEntry);
  if (matches.length < 2) return matches[0] || null;
  const choices = matches.map((task, index) => `${index + 1}. ${task.title}`).join('\n');
  const answer = prompt(`More than one Task matches this Yield:\n\n${choices}\n\nEnter a number to complete that Task, or leave blank to leave Tasks unchanged.`);
  if (!answer) return null;
  const index = Number(answer) - 1;
  return Number.isInteger(index) && matches[index] ? matches[index] : null;
}

const YIELD_INDICATORS = {
  milk: { label: 'Milk', path: '<path d="M5 3h6v2l1 1v7H4V6l1-1V3Z"/><path d="M6 3V2h4v1M6 8h4"/>' },
  eggs: { label: 'Eggs', path: '<path d="M8 2c2 0 4 4.1 4 7a4 4 0 0 1-8 0c0-2.9 2-7 4-7Z"/>' },
  harvest: { label: 'Harvest', path: '<path d="M13 3C8 3 4 5.2 4 9c0 2 1.4 3 3 3 3.7 0 5.8-4 6-9Z"/><path d="M3 13c2-3 4.4-4.8 7-6"/>' },
  forage: { label: 'Hay / Forage', path: '<path d="M8 14V4M8 6 5 4M8 8 4 6M8 10 5 9M8 6l3-2M8 8l4-2M8 10l3-1"/>' },
  meat: { label: 'Meat Harvest', path: '<path d="M3 7h10l-1 6H4L3 7Z"/><path d="M5 7c.4-2 1.5-3 3-3s2.6 1 3 3"/>' }
};

function yieldIconSvg(type, className = '') {
  const indicator = YIELD_INDICATORS[type];
  if (!indicator) return '';
  const classAttribute = className ? ` class="${className}"` : '';
  return `<svg${classAttribute} viewBox="0 0 16 16" aria-hidden="true" focusable="false">${indicator.path}</svg>`;
}

function taskYieldIndicator(task) {
  const indicator = YIELD_INDICATORS[task.yieldType];
  if (!indicator) return '';
  return `<span class="task-yield-meta">${yieldIconSvg(task.yieldType)}<span>${indicator.label}</span></span>`;
}

function wireTaskCheckbox(checkbox, task) {
  checkbox.addEventListener('change', event => {
    if (event.target.checked && task.yieldType && !task.completed) {
      const existingYield = window.RegulaRusticaHousekeeping.matchingYieldForTask(data.yieldEntries, task);
      if (existingYield && (!existingYield.taskId || existingYield.taskId === task.id)) {
        existingYield.taskId = task.id;
        existingYield.updatedAt = nowIso();
        completeTask(task);
        saveData();
      } else {
        event.target.checked = false;
        openTaskYield(task);
      }
      return;
    }
    if (!event.target.checked && task.completed) {
      const linkedYields = window.RegulaRusticaHousekeeping.linkedYieldsForTask(data.yieldEntries, task.id);
      if (linkedYields.length) {
        event.target.checked = true;
        openTaskReopen(task, linkedYields);
      } else {
        window.RegulaRusticaHousekeeping.reopenTask(task, data.yieldEntries, { timestamp: nowIso() });
        saveData();
      }
      return;
    }
    const wasCompleted = task.completed;
    task.completed = event.target.checked;
    task.status = task.completed ? 'completed' : 'open';
    task.completedAt = task.completed ? nowIso() : null;
    task.updatedAt = nowIso();
    if (!wasCompleted && task.completed && task.recordId) addEvent(task.recordId, 'Task completed', task.title);
    if (!wasCompleted && task.completed && task.recurrenceRule && !window.RegulaRusticaSync?.isInitialized?.()) createNextLocalOccurrence(task);
    saveData();
  });
}

function sharedTaskRow(task, { suggestionActions = false } = {}) {
  const row = document.createElement('div');
  const disabledSeries = window.RegulaRusticaTasks.isDisabledRecurringTask(task);
  row.className = `task record-task-row shared-task-row${task.completed ? ' done' : ''}${disabledSeries ? ' disabled-series' : ''}`;
  const assignedTo = assigneeName(task.id);
  const recurrence = window.RegulaRusticaHousekeeping.recurrenceSummary(task.recurrenceRule);
  const choreWindow = choreWindowForTask(task)?.name || '';
  const metadata = [taskDateText(task), recurrence, choreWindow, assignedTo, task.recordId ? recordName(task.recordId) : '', task.priority !== 'normal' ? task.priority : '']
    .filter(Boolean).map(value => `<span>${escapeHtml(value)}</span>`);
  if (disabledSeries) metadata.unshift('<span>Disabled</span>');
  else if (taskIsOverdue(task)) metadata.unshift('<span class="task-overdue-meta">Overdue</span>');
  const yieldIndicator = taskYieldIndicator(task);
  if (yieldIndicator) metadata.push(yieldIndicator);
  const metadataHtml = metadata.join('<span class="record-task-separator" aria-hidden="true">·</span>');
  const recurringActions = disabledSeries
    ? '<button class="reenable" type="button">Re-enable</button>'
    : window.RegulaRusticaTasks.recurringOccurrenceActions(task).length
      ? '<button class="recurrence-actions" type="button">Skip / disable…</button>'
      : window.RegulaRusticaTasks.isBuiltInSuggestedTask(task)
        ? ''
        : '<button class="del" type="button">Delete</button>';
  const focusAction = !task.completed && !disabledSeries && !task.deletedAt && !task.choreWindowId && !taskIsOverdue(task) && task.dueDate !== today() && (!task.availableFrom || task.availableFrom <= today())
    ? `<button class="focus-action" type="button">${task.focusDate === today() ? 'Remove from Today' : 'Focus today'}</button>` : '';
  row.innerHTML = `<input class="shared-task-check" type="checkbox" ${task.completed ? 'checked' : ''} ${disabledSeries ? 'disabled' : ''} aria-label="${disabledSeries ? 'Disabled' : 'Complete'} ${escapeHtml(task.title)}"><div class="task-body"><div class="task-title">${escapeHtml(task.title)}</div>${metadataHtml ? `<div class="record-task-meta">${metadataHtml}</div>` : ''}${task.description ? `<div class="task-description">${escapeHtml(task.description)}</div>` : ''}</div><details class="task-more"><summary aria-label="Actions for ${escapeHtml(task.title)}">…</summary><div class="task-more-menu"><button class="edit" type="button">Edit</button>${focusAction}${recurringActions}</div></details>`;
  wireTaskCheckbox(row.querySelector('.shared-task-check'), task);
  row.querySelector('.edit').addEventListener('click', () => openModal('task', task.id, task.recordId));
  row.querySelector('.focus-action')?.addEventListener('click', () => setTaskFocus(task, task.focusDate === today() ? '' : today()));
  row.querySelector('.reenable')?.addEventListener('click', () => {
    const timestamp = nowIso();
    const dueDate = task.dueDate && task.dueDate >= today() ? task.dueDate : today();
    window.RegulaRusticaTasks.reactivateRecurringSeries(data.tasks, task, { dueDate, updatedAt: timestamp });
    saveData();
  });
  row.querySelector('.recurrence-actions')?.addEventListener('click', () => openModal('task-lifecycle', task.id, task.recordId));
  row.querySelector('.del')?.addEventListener('click', () => {
    if (confirm('Delete this task?')) {
      window.RegulaRusticaTasks.deleteTask(task, nowIso());
      saveData();
    }
  });
  return row;
}

function taskRow(task) { return sharedTaskRow(task); }
function recordTaskRow(task) { return sharedTaskRow(task, { suggestionActions: true }); }

function setTaskFocus(task, focusDate) {
  if (task.completed || task.deletedAt || task.choreWindowId || taskIsOverdue(task)) return;
  task.focusDate = focusDate;
  task.updatedAt = nowIso();
  saveData();
}

function renderToday() {
  const workDate = today();
  const projection = window.RegulaRusticaHousekeeping.dailyPlannerProjection({
    tasks: data.tasks,
    choreWindows: data.choreWindows,
    calendarEvents: data.calendarEvents,
    workDate,
    now: new Date(),
    includeCompleted: true
  });
  const timeline = $('#todayTimeline');
  timeline.innerHTML = '';
  projection.schedule.forEach(item => {
    const timelineItem = document.createElement('article');
    const phase = item.id === projection.currentId ? ' current' : item.id === projection.nextId ? ' next' : projection.pastIds.includes(item.id) ? ' past' : '';
    timelineItem.className = `today-timeline-item ${item.type}${phase}`;
    const time = document.createElement('time');
    time.dateTime = item.time;
    time.textContent = clockTimeText(item.time);
    const marker = document.createElement('span');
    marker.className = 'today-timeline-marker';
    marker.setAttribute('aria-hidden', 'true');
    marker.innerHTML = item.type === 'window'
      ? '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 7v6l4 2M9 3h6"/></svg>'
      : '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="1"/><path d="M4 9h16M8 3v4M16 3v4M8 13h3M13 13h3M8 16h3"/></svg>';
    const content = document.createElement('div');
    content.className = 'today-timeline-content';
    if (item.type === 'event') {
      content.classList.add('today-event-card');
      content.innerHTML = `<div><span class="label">Event${phase === ' current' ? ' · Now' : phase === ' next' ? ' · Next' : ''}</span><strong>${escapeHtml(item.event.title)}</strong>${item.event.location ? `<small>${escapeHtml(item.event.location)}</small>` : ''}${item.event.notes ? `<small>${escapeHtml(item.event.notes)}</small>` : ''}</div>`;
    } else {
      const due = item.tasks;
      const completed = item.completed;
      const yields = due.map(task => window.RegulaRusticaHousekeeping.matchingYieldForTask(data.yieldEntries, task)).filter(Boolean);
      const yieldSummary = [summarizeYield(yields.filter(entry => entry.type === 'milk')), summarizeYield(yields.filter(entry => entry.type === 'eggs'))].filter(value => value !== '0').join(' · ');
      const section = document.createElement('details');
      section.className = `today-window-card${completed === due.length && due.length ? ' complete' : ''}`;
      timelineItem.classList.toggle('complete', completed === due.length && due.length > 0);
      section.open = item.id === projection.currentId || item.id === projection.nextId;
      section.innerHTML = `<summary><span><span class="label">Chore Window${phase === ' current' ? ' · Now' : phase === ' next' ? ' · Next' : ''}</span><strong>${escapeHtml(item.window.name)}</strong><small>${completed} of ${due.length} complete${yieldSummary ? ` · ${escapeHtml(yieldSummary)}` : ''}</small></span><span class="caret" aria-hidden="true">⌄</span></summary><div class="calendar-ledger-tasks chore-occurrences"></div><button class="btn secondary complete-window" type="button">Complete ${escapeHtml(item.window.name)}</button>`;
      due.forEach(task => section.querySelector('.chore-occurrences').append(calendarCompactTaskRow(task)));
      section.querySelector('.complete-window').disabled = !due.length || completed === due.length;
      section.querySelector('.complete-window').addEventListener('click', () => {
      let cancelled = false;
      due.filter(task => !task.completed).forEach(task => {
        if (cancelled) return;
        if (!task.yieldType) completeTask(task);
        else if (window.RegulaRusticaHousekeeping.matchingYieldForTask(data.yieldEntries, task)) completeTask(task);
        else {
          const choice = prompt(`${task.title} has no matching Yield. Type R to record Yield, W to complete without Yield, or C to cancel.`, 'R')?.trim().toUpperCase();
          if (choice === 'W') completeTask(task);
          else if (choice === 'R') { cancelled = true; openTaskYield(task); }
          else cancelled = true;
        }
      });
      if (!yieldCompletionTaskId) saveData();
      });
      content.append(section);
    }
    timelineItem.append(time, marker, content);
    timeline.append(timelineItem);
  });
  $('#todayScheduleEmpty').classList.toggle('hidden', projection.schedule.length > 0);

  const allDayRoot = $('#todayAllDayEvents');
  allDayRoot.innerHTML = '';
  projection.allDayEvents.forEach(event => {
    const row = document.createElement('div');
    row.className = 'today-all-day-event';
    row.innerHTML = `<strong>${escapeHtml(event.title)}</strong>${event.location ? `<span>${escapeHtml(event.location)}</span>` : ''}`;
    allDayRoot.append(row);
  });
  $('#todayAllDaySection').classList.toggle('hidden', !projection.allDayEvents.length);

  const root = $('#todayTasks');
  root.innerHTML = '';
  projection.forToday.forEach(task => root.appendChild(calendarCompactTaskRow(task, { focusAction: task.focusDate === workDate && task.dueDate !== workDate ? 'remove' : '' })));
  $('#todayEmpty').classList.toggle('hidden', projection.forToday.length > 0);
  $('#todayTaskCount').textContent = projection.forToday.length;

  const availableRoot = $('#todayAvailableTasks');
  availableRoot.innerHTML = '';
  projection.availableWork.forEach((task, index) => {
    const row = calendarCompactTaskRow(task, { focusAction: task.completed ? '' : 'add' });
    if (index >= 3 && !todayAvailableExpanded) row.classList.add('hidden');
    availableRoot.append(row);
  });
  $('#todayAvailableEmpty').classList.toggle('hidden', projection.availableWork.length > 0);
  $('#todayAvailableCount').textContent = projection.availableWork.length;
  const showAll = $('#todayAvailableShowAll');
  showAll.classList.toggle('hidden', projection.availableWork.length <= 3);
  showAll.textContent = todayAvailableExpanded ? 'Show less' : `Show all ${projection.availableWork.length}`;

  const attentionRoot = $('#todayAttention');
  attentionRoot.innerHTML = '';
  projection.needsAttention.forEach(group => {
    const taskDate = window.RegulaRusticaHousekeeping.taskWorkDate(group.task);
    const age = taskDate && taskDate < workDate
      ? Math.max(1, Math.round((Date.parse(`${workDate}T00:00:00Z`) - Date.parse(`${taskDate}T00:00:00Z`)) / 86400000))
      : 0;
    const row = calendarCompactTaskRow(group.task, { quietPrefix: `${taskDate ? `${formatDate(taskDate)} · ` : ''}${age ? `${age} day${age === 1 ? '' : 's'} overdue` : 'Chore Window elapsed'}` });
    if (group.count > 1) {
      const meta = row.querySelector('.calendar-task-meta') || row.querySelector('.calendar-task-copy');
      const history = document.createElement('span');
      history.className = 'attention-history-count';
      history.textContent = `${group.count} overdue occurrences`;
      meta.append(history);
    }
    attentionRoot.append(row);
  });
  $('#todayAttentionCount').textContent = projection.needsAttention.length;
  $('#todayAttentionEmpty').classList.toggle('hidden', projection.needsAttention.length > 0);
  $('#todayAttentionHistoryNote').classList.toggle('hidden', projection.overdueOccurrenceCount <= projection.needsAttention.length);

  const nextItem = projection.schedule.find(item => item.id === projection.currentId) || projection.schedule.find(item => item.id === projection.nextId) || null;
  $('#todayNextLabel').textContent = projection.currentId ? 'Now' : 'Next';
  $('#todayNextUp').textContent = nextItem ? `${nextItem.type === 'window' ? nextItem.window.name : nextItem.event.title} · ${clockTimeText(nextItem.time)}` : 'Nothing scheduled';
  $('#todayNextUpDetail').textContent = nextItem?.type === 'event' ? nextItem.event.location : nextItem?.type === 'window' ? `${nextItem.completed} of ${nextItem.tasks.length} complete` : '';
  const choreCount = projection.windowItems.reduce((sum, item) => sum + item.tasks.length, 0);
  const completedChores = projection.windowItems.reduce((sum, item) => sum + item.completed, 0);
  $('#todayChoreProgress').textContent = choreCount ? `${completedChores} of ${choreCount} chores complete` : 'No chores scheduled';
  $('#todayTotals').textContent = choreCount || projection.otherWork.length || projection.eventCount ? `${projection.forToday.length} for today · ${projection.availableWork.length} available · ${projection.eventCount} event${projection.eventCount === 1 ? '' : 's'}` : 'A quiet day';

  ['todayWorkSection', 'todayAttentionSection', 'todayAvailableSection'].forEach(id => {
    const section = $(`#${id}`);
    const storageKey = `regula-rustica:${id}:open`;
    if (section.dataset.collapseReady) return;
    try {
      const stored = sessionStorage.getItem(storageKey);
      if (stored !== null) section.open = stored === 'true';
    } catch (_) { /* Session preference is optional. */ }
    section.addEventListener('toggle', () => {
      try { sessionStorage.setItem(storageKey, String(section.open)); } catch (_) { /* Session preference is optional. */ }
    });
    section.dataset.collapseReady = 'true';
  });
}

function profileAttachment(record) {
  if (!record?.profilePhotoAttachmentId) return null;
  return data.attachments.find(attachment => attachment.id === record.profilePhotoAttachmentId
    && attachment.recordId === record.id && !attachment.deletedAt && attachment.mimeType.startsWith('image/')) || null;
}

function populateProfileImage(img, fallback, record) {
  const attachment = profileAttachment(record);
  img.hidden = true;
  fallback.hidden = false;
  window.RegulaRusticaJournal.applyProfileCrop(img, record?.profilePhotoCrop);
  if (!attachment) return;
  const applyUrl = async retry => {
    try {
      const url = await window.RegulaRusticaDocuments.urlFor(attachment);
      if (!url && retry) return setTimeout(() => applyUrl(false), 400);
      if (!url || !img.isConnected || profileAttachment(record)?.id !== attachment.id) return;
      img.src = url;
      img.hidden = false;
      fallback.hidden = true;
    } catch (error) { console.warn('Profile photo could not be displayed.', error); }
  };
  applyUrl(true);
}

function nextTaskTiming(task) {
  if (!task) return '';
  if (!task.dueDate) return 'No due date';
  if (task.dueDate === today()) return 'Due today';
  if (task.dueDate < today()) return `Overdue · ${formatDate(task.dueDate)}`;
  return `Due ${formatDate(task.dueDate)}`;
}

function renderRecords() {
  const root = $('#recordGroups');
  root.innerHTML = '';
  const selectedType = document.querySelector('[name="recordTypeFilter"]:checked')?.value || 'all';
  const selectedStatus = $('#recordStatusFilter').value;
  const selectedSort = $('#recordSort').value;
  const grid = document.createElement('div');
  grid.className = 'records-grid';
  const records = data.records
    .filter(record => !record.deletedAt && (selectedType === 'all' || record.type === selectedType))
    .filter(record => selectedStatus === 'all' || (selectedStatus === 'inactive') === INACTIVE_RECORD_STATUSES.has(record.status));
  records.sort((a, b) => selectedSort === 'updated'
    ? (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt)
    : selectedSort === 'added'
      ? b.createdAt.localeCompare(a.createdAt)
      : a.name.localeCompare(b.name));
  records
    .forEach(record => {
      const nextTask = data.tasks
        .filter(task => isTaskVisible(task) && task.recordId === record.id && !task.completed)
        .sort((a, b) => (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31'))[0];
      const card = document.createElement('article');
      card.className = 'record-card';
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      const responsible = record.stewardship?.responsiblePersonId
        ? data.people.find(person => person.id === record.stewardship.responsiblePersonId && !person.deletedAt)?.displayName
        : '';
      card.innerHTML = `<div class="record-card-main"><div class="record-card-portrait" data-record-type="${escapeHtml(record.type)}" aria-hidden="true"><img alt="" hidden><span>${escapeHtml(record.name.slice(0, 1).toUpperCase() || record.type.slice(0, 1))}</span></div><div class="record-card-copy"><div class="record-card-title"><h3>${escapeHtml(record.name)}</h3><span class="pill">${escapeHtml(record.status)}</span></div><div class="meta">${escapeHtml(recordMetadataText(record))}</div>${responsible ? `<div class="meta">Responsible: ${escapeHtml(responsible)}</div>` : ''}</div><span class="record-card-chevron" aria-hidden="true">›</span></div><div class="record-next">${nextTask ? `<strong>Next:</strong> ${escapeHtml(nextTask.title)} <span>${escapeHtml(nextTaskTiming(nextTask))}</span>` : '<span>No open task</span>'}</div>`;
      populateProfileImage(card.querySelector('img'), card.querySelector('.record-card-portrait span'), record);
      card.addEventListener('click', () => openRecord(record.id));
      card.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openRecord(record.id);
        }
      });
      grid.appendChild(card);
    });
  if (grid.children.length) root.appendChild(grid);
  else root.innerHTML = '<div class="empty-panel">No records match this filter.</div>';
}

function eventChoices(record) {
  if (!record) return ['Other'];
  const standard = RECORD_CONFIG[record.type]?.events || [];
  const specialized = [];
  if (record.type === 'Animal') {
    const purpose = (record.identity?.purpose || '').toLowerCase();
    const species = (record.identity?.species || '').toLowerCase();
    if (window.RegulaRusticaTasks.animalKind(record) === 'dairy') specialized.push('Freshened', 'Dry Off');
    if (/\b(?:bees?|honeybees?)\b/.test(species) || (purpose.includes('honey') && window.RegulaRusticaTasks.animalPurposeOptions(species).includes('Honey'))) specialized.push('Inspection', 'Honey Harvest', 'Split', 'Requeened');
  }
  return [...new Set([...specialized, ...standard]), 'Other'];
}

function activeDocumentAttachments(documentId) {
  return data.attachments.filter(attachment => !attachment.deletedAt && attachment.documentId === documentId);
}

async function openStoredAttachment(attachment) {
  const opened = window.open('', '_blank');
  if (opened) opened.opener = null;
  try {
    const url = await window.RegulaRusticaDocuments.urlFor(attachment);
    if (!url) throw new Error('The attachment copy is unavailable.');
    if (opened) opened.location.href = url;
    else window.location.href = url;
  } catch (error) {
    opened?.close();
    alert(error.message || 'The attachment could not be opened.');
  }
}

async function deleteStoredAttachment(record, documentEntry, attachment) {
  if (!confirm(`Delete ${attachment.filename}? This permanently removes the stored file.`)) return;
  try {
    await window.RegulaRusticaDocuments.removeLocal([attachment.id]);
    const deletedAt = nowIso();
    attachment.deletedAt = deletedAt;
    attachment.updatedAt = deletedAt;
    attachment.syncState = attachment.storagePath ? 'pending' : 'local';
    attachment.syncError = '';
    const previousProfileId = record.profilePhotoAttachmentId;
    record.profilePhotoAttachmentId = window.RegulaRusticaDocuments.profileReferenceAfterAttachmentDelete(record.profilePhotoAttachmentId, attachment.id);
    if (previousProfileId && !record.profilePhotoAttachmentId) record.profilePhotoCrop = normalizeProfileCrop();
    record.updatedAt = deletedAt;
    if (!documentEntry.title && !documentEntry.body && activeDocumentAttachments(documentEntry.id).length === 0) {
      documentEntry.deletedAt = deletedAt;
      documentEntry.updatedAt = deletedAt;
    }
    saveData();
  } catch (error) { alert(error.message || 'The attachment could not be deleted.'); }
}

async function deleteDocumentEntry(record, documentEntry) {
  const attachments = activeDocumentAttachments(documentEntry.id);
  if (!confirm(attachments.length
    ? 'Delete this entry and all of its stored attachments? This cannot be undone.'
    : 'Delete this document entry?')) return;
  try {
    await window.RegulaRusticaDocuments.removeLocal(attachments.map(attachment => attachment.id));
    const deletedAt = nowIso();
    attachments.forEach(attachment => {
      attachment.deletedAt = deletedAt;
      attachment.updatedAt = deletedAt;
      attachment.syncState = attachment.storagePath ? 'pending' : 'local';
      attachment.syncError = '';
      const previousProfileId = record.profilePhotoAttachmentId;
      record.profilePhotoAttachmentId = window.RegulaRusticaDocuments.profileReferenceAfterAttachmentDelete(record.profilePhotoAttachmentId, attachment.id);
      if (previousProfileId && !record.profilePhotoAttachmentId) record.profilePhotoCrop = normalizeProfileCrop();
    });
    documentEntry.deletedAt = deletedAt;
    documentEntry.updatedAt = deletedAt;
    record.updatedAt = deletedAt;
    saveData();
  } catch (error) { alert(error.message || 'The document entry could not be deleted.'); }
}

async function openProfileCrop(record, attachment) {
  try {
    const url = await window.RegulaRusticaDocuments.urlFor(attachment);
    if (!url) throw new Error('The image copy is unavailable.');
    profileCropAttachmentId = attachment.id;
    profileCropDraft = normalizeProfileCrop(
      record.profilePhotoAttachmentId === attachment.id ? record.profilePhotoCrop : null
    );
    $('#profileCropImage').src = url;
    $('#profileCropZoom').value = String(profileCropDraft.zoom);
    window.RegulaRusticaJournal.applyProfileCrop($('#profileCropImage'), profileCropDraft);
    $('#profileCropDialog').showModal();
  } catch (error) {
    console.warn('Profile photo framing could not open.', error);
    alert(error.message || 'The profile photo could not be prepared.');
  }
}

function renderJournalAttachment(record, documentEntry, attachment) {
  const image = attachment.mimeType.startsWith('image/');
  const activeProfile = record.profilePhotoAttachmentId === attachment.id;
  const row = document.createElement('div');
  row.className = 'document-attachment';
  const syncLabel = window.RegulaRusticaDocuments.syncLabel(attachment);
  row.innerHTML = `${image ? '<div class="document-thumbnail"><img alt="" hidden><span aria-hidden="true">Image</span></div>' : '<div class="document-file-icon" aria-hidden="true">PDF</div>'}<div class="document-file-copy"><strong>${escapeHtml(attachment.filename)}</strong><span class="meta">${Math.max(1, Math.round(attachment.size / 1024))} KB${activeProfile ? ' · Profile photo' : ''} · ${escapeHtml(syncLabel)}</span></div><div class="document-file-actions"><button class="btn ghost open" type="button">Open</button>${image ? `<button class="btn ghost profile-crop" type="button">${activeProfile ? 'Adjust framing' : 'Set as profile'}</button>${activeProfile ? '<button class="btn ghost profile-remove" type="button">Remove profile</button>' : ''}` : ''}<button class="btn ghost delete" type="button">Delete</button></div>`;
  if (image) window.RegulaRusticaDocuments.urlFor(attachment).then(url => {
    if (!url) return;
    const img = row.querySelector('img');
    img.src = url; img.hidden = false; row.querySelector('.document-thumbnail span').hidden = true;
  }).catch(error => console.warn('Journal image preview could not be displayed.', error));
  row.querySelector('.open').addEventListener('click', () => openStoredAttachment(attachment));
  row.querySelector('.delete').addEventListener('click', () => deleteStoredAttachment(record, documentEntry, attachment));
  row.querySelector('.profile-crop')?.addEventListener('click', () => openProfileCrop(record, attachment));
  row.querySelector('.profile-remove')?.addEventListener('click', () => {
    record.profilePhotoAttachmentId = null;
    record.profilePhotoCrop = normalizeProfileCrop();
    record.updatedAt = nowIso();
    saveData();
  });
  return row;
}

function journalItemLabel(item) {
  if (item.kind === 'task') return 'Task';
  if (item.kind === 'yield') return 'Yield';
  if (item.kind === 'event') return 'Event';
  if (item.kind === 'legacy-note') return 'Note';
  if (item.categories.includes('notes')) return 'Note';
  if (item.categories.includes('photos') && !item.categories.includes('documents')) return 'Photo';
  return 'Document';
}

function journalItemTitle(item) {
  if (item.kind === 'task') return item.task.title;
  if (item.kind === 'yield') return item.task?.title || window.RegulaRusticaTasks.YIELD_TYPES[item.entry.type]?.label || 'Yield recorded';
  if (item.kind === 'event') return item.event.eventType;
  if (item.kind === 'legacy-note') return item.note.title || item.note.text || 'Note';
  return item.documentEntry.title || journalItemLabel(item);
}

function journalItemOverviewMeta(item) {
  const date = new Date(item.timestamp).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  if (item.kind === 'yield') return `${journalItemLabel(item)} · ${item.entry.quantity} ${item.entry.unit} · ${date}`;
  if (item.kind === 'document' && item.attachments.length) return `${journalItemLabel(item)} · ${item.attachments.length} attachment${item.attachments.length === 1 ? '' : 's'} · ${date}`;
  return `${journalItemLabel(item)} · ${date}`;
}

function renderRecordOverviewActivity(record) {
  const root = $('#recordOverviewActivity');
  const items = window.RegulaRusticaJournal.buildJournalItems(data, record.id).slice(0, 3);
  root.innerHTML = items.map(item => `<button class="record-activity-row" type="button" data-record-jump="journal"><span class="journal-type">${escapeHtml(journalItemLabel(item))}</span><strong>${escapeHtml(journalItemTitle(item))}</strong><span class="meta">${escapeHtml(journalItemOverviewMeta(item))}</span></button>`).join('');
  if (!items.length) root.innerHTML = '<p class="muted record-empty">Nothing has been recorded here yet.</p>';
}

function renderJournal(record) {
  const root = $('#panelJournal');
  root.innerHTML = '';
  const items = window.RegulaRusticaJournal.filterJournalItems(
    window.RegulaRusticaJournal.buildJournalItems(data, record.id), journalFilter
  );
  items.forEach(journalItem => {
    const item = document.createElement('article');
    item.className = `journal-item journal-${journalItem.kind}`;
    const date = new Date(journalItem.timestamp).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const label = journalItemLabel(journalItem);
    item.innerHTML = `<div class="journal-item-head"><span class="journal-type">${escapeHtml(label)}</span><span class="meta">${escapeHtml(date)}</span></div><div class="journal-item-content"></div>`;
    const content = item.querySelector('.journal-item-content');
    if (journalItem.kind === 'task') {
      content.innerHTML = `<h4>${escapeHtml(journalItem.task.title)}</h4>${journalItem.task.description ? `<p>${escapeHtml(journalItem.task.description)}</p>` : ''}<div class="meta">Completed task</div>`;
    } else if (journalItem.kind === 'yield') {
      const entry = journalItem.entry;
      const yieldLabel = window.RegulaRusticaTasks.YIELD_TYPES[entry.type]?.label || 'Yield';
      content.innerHTML = `<h4>${escapeHtml(journalItem.task?.title || yieldLabel)}</h4><p><strong>${escapeHtml(entry.quantity)} ${escapeHtml(entry.unit)}</strong>${entry.product ? ` · ${escapeHtml(entry.product)}` : ''}</p>${journalItem.task ? `<div class="meta">Task completed · ${escapeHtml(yieldLabel)} recorded</div>` : ''}${entry.details ? `<p>${escapeHtml(entry.details)}</p>` : ''}`;
    } else if (journalItem.kind === 'event') {
      const event = journalItem.event;
      content.innerHTML = `<div class="journal-title-actions"><h4>${escapeHtml(event.eventType)}</h4><button class="btn ghost delete-journal-event" type="button">Delete</button></div>${event.value ? `<p><strong>${escapeHtml(event.value)} ${escapeHtml(event.unit)}</strong></p>` : ''}${event.details ? `<p>${escapeHtml(event.details)}</p>` : ''}`;
      content.querySelector('.delete-journal-event').addEventListener('click', () => {
        if (!confirm('Delete this Journal entry?')) return;
        event.deletedAt = nowIso(); event.updatedAt = event.deletedAt; saveData();
      });
    } else if (journalItem.kind === 'legacy-note') {
      content.innerHTML = `<h4>${escapeHtml(journalItem.note.title || 'Note')}</h4><p>${escapeHtml(journalItem.note.text)}</p>`;
    } else {
      const documentEntry = journalItem.documentEntry;
      content.innerHTML = `<div class="journal-title-actions"><h4>${escapeHtml(documentEntry.title || label)}</h4><button class="btn ghost delete-document" type="button">Delete</button></div>${documentEntry.body ? `<p>${escapeHtml(documentEntry.body)}</p>` : ''}<div class="document-attachments"></div>`;
      journalItem.attachments.forEach(attachment => content.querySelector('.document-attachments').append(renderJournalAttachment(record, documentEntry, attachment)));
      content.querySelector('.delete-document').addEventListener('click', () => deleteDocumentEntry(record, documentEntry));
    }
    root.append(item);
  });
  if (!items.length) root.innerHTML = `<p class="muted record-empty">${journalFilter === 'all' ? 'Nothing has been recorded here yet.' : `No ${journalFilter} entries.`}</p>`;
}

function renderRecord() {
  const record = recordById(currentRecordId);
  if (!record) return showView(priorView);

  const portraitLetters = { Animal: 'A', Land: 'L', Equipment: 'E', Structure: 'S', Work: 'W' };
  $('#recordPortrait').dataset.recordType = record.type;
  $('#recordPortraitPlaceholder').textContent = portraitLetters[record.type] || 'R';
  populateProfileImage($('#recordPortraitImage'), $('#recordPortraitPlaceholder'), record);
  $('#recordTypeLabel').textContent = record.type;
  $('#recordTitle').textContent = record.name;
  $('#recordStatus').textContent = record.status;
  $('#recordIdentity').textContent = identityText(record);
  $('#recordStewardship').textContent = stewardshipText(record);
  const eligibleYieldTypes = window.RegulaRusticaTasks.eligibleYieldTypes(record);
  const yieldEligible = eligibleYieldTypes.length > 0 && !INACTIVE_RECORD_STATUSES.has(record.status);
  const recordAddYield = $('#recordSectionYieldAdd');
  const recordAddYieldMenu = $('#recordAddYieldMenu');
  recordAddYield.classList.toggle('hidden', !yieldEligible);
  recordAddYield.open = false;
  recordAddYieldMenu.innerHTML = '';
  (yieldEligible ? eligibleYieldTypes : []).forEach(type => {
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = `<strong>${escapeHtml(window.RegulaRusticaTasks.YIELD_TYPES[type].label)}</strong>`;
    button.addEventListener('click', () => {
      recordAddYield.open = false;
      openModal('yield', null, record.id, type);
    });
    recordAddYieldMenu.append(button);
  });

  const taskPanel = $('#panelTasks');
  taskPanel.innerHTML = '';
  const activeTasks = data.tasks
    .filter(task => isTaskVisible(task) && task.recordId === record.id && !task.completed)
    .sort((a, b) => (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31'));
  activeTasks.forEach(task => taskPanel.appendChild(recordTaskRow(task)));
  if (!taskPanel.children.length) taskPanel.innerHTML = '<p class="muted record-empty">No active tasks.</p>';
  renderSuggestedTasks(record);

  const nextTask = activeTasks[0];
  $('#recordOverviewTask').innerHTML = nextTask
    ? `<strong>${escapeHtml(nextTask.title)}</strong><div class="meta">${escapeHtml(taskDateText(nextTask))}</div>`
    : '<span class="muted">No upcoming tasks.</span>';

  const recentStart = new Date();
  recentStart.setHours(0, 0, 0, 0);
  recentStart.setDate(recentStart.getDate() - 29);
  const recordYields = data.yieldEntries
    .filter(entry => !entry.deletedAt && entry.recordId === record.id)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  const recentYields = recordYields.filter(entry => new Date(entry.occurredAt) >= recentStart);
  const yieldSummary = [...new Set(recentYields.map(entry => entry.type))].map(type => {
    const label = window.RegulaRusticaTasks.YIELD_TYPES[type]?.label || 'Yield';
    return `${label}: ${summarizeYield(recentYields.filter(entry => entry.type === type))}`;
  }).join(' · ');
  $('#recordOverviewYieldWrap').classList.toggle('hidden', !yieldEligible && !recordYields.length);
  $('#recordOverviewYield').innerHTML = yieldSummary || '<span class="muted">No Yield recorded in the last 30 days.</span>';
  $('#recordYieldSummary').innerHTML = `<span class="label">Last 30 Days</span><div>${yieldSummary ? escapeHtml(yieldSummary) : '<span class="muted">No recent Yield.</span>'}</div>`;
  const yieldList = $('#recordYieldList');
  yieldList.innerHTML = '';
  recordYields.forEach(entry => {
    const row = document.createElement('div');
    row.className = 'record-yield-entry';
    const label = window.RegulaRusticaTasks.YIELD_TYPES[entry.type]?.label || 'Yield';
    row.innerHTML = `<div><strong>${escapeHtml(label)}${entry.product ? ` · ${escapeHtml(entry.product)}` : ''}</strong><div class="meta">${new Date(entry.occurredAt).toLocaleString()}</div></div><strong>${escapeHtml(entry.quantity)} ${escapeHtml(entry.unit)}</strong><div class="actions"><button class="btn ghost edit" type="button">Edit</button></div>`;
    row.querySelector('.edit').addEventListener('click', () => openModal('yield', entry.id, entry.recordId, entry.type));
    yieldList.appendChild(row);
  });
  if (!recordYields.length) yieldList.innerHTML = `<p class="muted record-empty">${yieldEligible ? 'No Yield has been recorded for this Record.' : 'This Record does not produce tracked Yield.'}</p>`;

  renderRecordOverviewActivity(record);
  renderJournal(record);

  const ledgerPanel = $('#panelLedger');
  ledgerPanel.innerHTML = '';
  const recordLedgerItems = window.RegulaRusticaLedgerAllocations.entriesForRecord(data, record.id)
    .sort((a, b) => b.entry.date.localeCompare(a.entry.date));
  if (recordLedgerItems.length) {
    const totals = window.RegulaRusticaLedgerAllocations.totalsForRecord(recordLedgerItems);
    const summary = document.createElement('div');
    summary.className = 'stats stats-spaced record-ledger-totals';
    summary.innerHTML = `<div class="stat"><strong class="money-out">${formatMoney(totals.expenses)}</strong><span>Expenses</span></div><div class="stat"><strong class="money-in">${formatMoney(totals.income)}</strong><span>Income</span></div><div class="stat"><strong>${formatMoney(totals.net)}</strong><span>Net</span></div>`;
    ledgerPanel.append(summary);
    recordLedgerItems.forEach(item => ledgerPanel.appendChild(ledgerRow(item.entry, { amount: item.amount, allocated: item.allocated, recordId: record.id })));
  } else {
    ledgerPanel.innerHTML = '<p class="muted record-empty">No ledger entries.</p>';
  }
}

function renderTasks() {
  const root = $('#allTasksList');
  const recordFilter = $('#taskRecordFilter');
  const assigneeFilter = $('#taskAssigneeFilter');
  const selectedRecord = recordFilter.value || 'all';
  const selectedAssignee = assigneeFilter.value || 'all';
  recordFilter.innerHTML = '<option value="all">All records</option><option value="standalone">Standalone</option>';
  data.records
    .filter(record => !record.deletedAt)
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach(record => recordFilter.add(new Option(`${record.name} (${record.type})`, record.id)));
  if ([...recordFilter.options].some(option => option.value === selectedRecord)) recordFilter.value = selectedRecord;
  assigneeFilter.innerHTML = '<option value="all">All people</option><option value="unassigned">Unassigned</option>';
  const activeIds = new Set(activePeople().map(person => person.id));
  const historicalAssignments = data.assignments.filter(item => !item.removedAt && item.assignmentType === 'assignee');
  data.people.filter(person => !person.deletedAt && (activeIds.has(person.id) || historicalAssignments.some(item => item.personId === person.id || (person.memberId && item.memberId === person.memberId))))
    .sort((a, b) => personDisplayName(a).localeCompare(personDisplayName(b)))
    .forEach(person => assigneeFilter.add(new Option(`${personDisplayName(person)}${person.personType === 'child' ? ' (no account)' : ''}`, person.id)));
  if ([...assigneeFilter.options].some(option => option.value === selectedAssignee)) assigneeFilter.value = selectedAssignee;

  const status = document.querySelector('[name="taskStatusFilter"]:checked')?.value || 'open';
  let tasks = window.RegulaRusticaTasks.filterTasksByStatus(data.tasks, status);
  const linkedRecord = recordFilter.value;
  const timing = document.querySelector('[name="taskTimingFilter"]:checked')?.value || 'all';
  const assignedPerson = assigneeFilter.value;
  const sort = $('#taskSort').value;
  if (linkedRecord === 'standalone') tasks = tasks.filter(task => !task.recordId);
  else if (linkedRecord !== 'all') tasks = tasks.filter(task => task.recordId === linkedRecord);
  if (assignedPerson === 'unassigned') tasks = tasks.filter(task => !assignmentForTask(task.id));
  else if (assignedPerson !== 'all') tasks = tasks.filter(task => assignmentForTask(task.id)?.personId === assignedPerson);
  if (timing === 'available') tasks = tasks.filter(task => !task.availableFrom || task.availableFrom <= today());
  if (timing === 'upcoming') tasks = tasks.filter(task => task.availableFrom && task.availableFrom > today());
  if (timing === 'dated') tasks = tasks.filter(task => task.availableFrom || task.dueDate);
  if (timing === 'unscheduled') tasks = tasks.filter(task => !task.availableFrom && !task.dueDate);
  const overdueFirst = (a, b) => Number(taskIsOverdue(b)) - Number(taskIsOverdue(a));
  if (sort === 'due') tasks.sort((a, b) => overdueFirst(a, b) || (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31'));
  if (sort === 'available') tasks.sort((a, b) => overdueFirst(a, b) || (a.availableFrom || '9999-12-31').localeCompare(b.availableFrom || '9999-12-31'));
  if (sort === 'record') tasks.sort((a, b) => overdueFirst(a, b) || (recordName(a.recordId) || 'Standalone').localeCompare(recordName(b.recordId) || 'Standalone'));
  if (sort === 'created') tasks.sort((a, b) => overdueFirst(a, b) || b.createdAt.localeCompare(a.createdAt));
  root.innerHTML = '';
  tasks.forEach(task => root.appendChild(taskRow(task)));
  if (!tasks.length) root.innerHTML = '<div class="empty-panel">No tasks match these filters.</div>';
}

function renderPeople() {
  const root = $('#childList');
  const memberRoot = $('#memberList');
  if (memberRoot) {
    memberRoot.innerHTML = '';
    data.people
      .filter(person => !person.deletedAt && person.personType === 'member')
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
      .forEach(person => {
        const row = document.createElement('div');
        row.className = 'settings-person-row';
        row.innerHTML = `<span class="settings-person-mark" aria-hidden="true">${escapeHtml(person.displayName.slice(0, 1).toUpperCase())}</span><span><strong>${escapeHtml(person.displayName)}</strong><small>Account-backed household member · Task eligible</small></span>`;
        memberRoot.appendChild(row);
      });
    $('#memberEmpty')?.classList.toggle('hidden', memberRoot.children.length > 0);
  }
  root.innerHTML = '';
  data.people
    .filter(person => !person.deletedAt && person.personType === 'child')
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
    .forEach(person => {
      const row = document.createElement('div');
      row.className = 'task';
      row.innerHTML = `<div class="task-body"><strong>${escapeHtml(person.displayName)}</strong><div class="meta">Household person · No account access</div></div><div class="actions"><button class="btn ghost edit" type="button">Rename</button><button class="btn ghost del" type="button">Remove</button></div>`;
      row.querySelector('.edit').addEventListener('click', () => {
        const nextName = prompt('Person name', person.displayName)?.trim();
        if (!nextName || nextName === person.displayName) return;
        person.displayName = nextName;
        person.updatedAt = nowIso();
        saveData();
      });
      row.querySelector('.del').addEventListener('click', () => {
        if (!confirm(`Remove ${person.displayName} from the Homestead? Open task assignments will become unassigned.`)) return;
        const timestamp = nowIso();
        person.deletedAt = timestamp;
        person.updatedAt = timestamp;
        data.assignments.filter(assignment => assignment.personId === person.id && !assignment.removedAt).forEach(assignment => {
          assignment.removedAt = timestamp;
          assignment.updatedAt = timestamp;
        });
        saveData();
      });
      root.appendChild(row);
    });
  $('#childEmpty').classList.toggle('hidden', root.children.length > 0);
}

function calendarEventTime(event) {
  if (event.allDay) return 'All day';
  if (!event.startTime) return 'Time not set';
  const [hours, minutes] = event.startTime.split(':').map(Number);
  return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function calendarDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function calendarProjection(dateKey) {
  return window.RegulaRusticaHousekeeping.calendarDaySummary({
    tasks: $('#calendarShowTasks').checked ? data.tasks : [],
    choreWindows: data.choreWindows,
    calendarEvents: $('#calendarShowEvents').checked ? data.calendarEvents : [],
    workDate: dateKey,
    now: new Date(),
    includeCompleted: $('#calendarShowCompleted').checked
  });
}

function openCalendarDay(date) {
  calendarView = 'today';
  calendarMonth = new Date(date);
  document.querySelector('[name="calendarView"][value="today"]').checked = true;
  renderCalendar();
}

function calendarCompactTaskRow(task, { quietPrefix = '', focusAction = '' } = {}) {
  const row = document.createElement('div');
  const projected = Boolean(task.calendarProjection);
  row.className = `calendar-task-row${task.completed ? ' done' : ''}${projected ? ' projected' : ''}`;
  const record = task.recordId ? recordName(task.recordId) : '';
  const assigned = assigneeName(task.id);
  const quietMeta = [projected ? 'Scheduled' : quietPrefix, record, assigned].filter(Boolean).map(value => `<span>${escapeHtml(value)}</span>`);
  const yieldIndicator = taskYieldIndicator(task);
  if (yieldIndicator) quietMeta.push(yieldIndicator);
  const expandedMeta = [taskDateText(task), window.RegulaRusticaHousekeeping.recurrenceSummary(task.recurrenceRule), choreWindowForTask(task)?.name || '', record, assigned]
    .filter(Boolean).map(value => `<span>${escapeHtml(value)}</span>`).join('<span aria-hidden="true">·</span>');
  row.innerHTML = `<input class="shared-task-check" type="checkbox" ${task.completed ? 'checked' : ''} ${projected ? 'disabled' : ''} aria-label="${projected ? 'Scheduled' : 'Complete'} ${escapeHtml(task.title)}"><details class="calendar-task-disclosure"><summary><span class="calendar-task-copy"><strong>${escapeHtml(task.title)}</strong>${quietMeta.length ? `<span class="calendar-task-meta">${quietMeta.join('<span aria-hidden="true">·</span>')}</span>` : ''}</span><span class="caret" aria-hidden="true">⌄</span></summary><div class="calendar-task-detail">${expandedMeta ? `<span class="calendar-task-detail-meta">${expandedMeta}</span>` : ''}${task.description ? `<p>${escapeHtml(task.description)}</p>` : ''}${focusAction ? `<button class="btn secondary focus-action" type="button">${focusAction === 'remove' ? 'Remove from Today' : 'Focus today'}</button>` : ''}<button class="btn secondary edit" type="button">Edit task</button></div></details>`;
  const checkbox = row.querySelector('.shared-task-check');
  if (!projected) wireTaskCheckbox(checkbox, task);
  row.querySelector('.focus-action')?.addEventListener('click', () => setTaskFocus(task, focusAction === 'remove' ? '' : today()));
  row.querySelector('.edit').addEventListener('click', event => {
    event.preventDefault();
    openModal('task', task.projectionSourceId || task.id, task.recordId);
  });
  return row;
}

function calendarEventCard(event, { allDay = false } = {}) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'calendar-ledger-event';
  const time = allDay ? 'All day' : calendarEventTime(event);
  card.innerHTML = `<span class="calendar-ledger-time">${escapeHtml(time)} · Event</span><strong>${escapeHtml(event.title)}</strong>${event.location ? `<small>${escapeHtml(event.location)}</small>` : ''}`;
  card.addEventListener('click', () => openModal('calendar', event.id, event.recordId));
  return card;
}

function renderCalendarDay(root, anchor) {
  const dateKey = calendarDateKey(anchor);
  const projection = calendarProjection(dateKey);
  root.className = 'calendar-ledger calendar-today';
  if (projection.allDayEvents.length) {
    const allDay = document.createElement('section');
    allDay.className = 'calendar-ledger-all-day';
    allDay.innerHTML = '<h4>All-day Events</h4>';
    projection.allDayEvents.forEach(event => allDay.append(calendarEventCard(event, { allDay: true })));
    root.append(allDay);
  }
  const timeline = document.createElement('div');
  timeline.className = 'calendar-ledger-timeline';
  const scheduledItems = projection.schedule.filter(item => item.type === 'event' || item.tasks.length);
  scheduledItems.forEach(item => {
    if (item.type === 'event') {
      timeline.append(calendarEventCard(item.event));
      return;
    }
    const group = document.createElement('section');
    group.className = 'calendar-ledger-group';
    group.innerHTML = `<header><time datetime="${item.time}">${escapeHtml(clockTimeText(item.time))}</time><h4>${escapeHtml(item.window.name)}</h4><span>${item.tasks.length} ${item.tasks.length === 1 ? 'chore' : 'chores'}</span></header><div class="calendar-ledger-tasks"></div>`;
    item.tasks.forEach(task => group.querySelector('.calendar-ledger-tasks').append(calendarCompactTaskRow(task)));
    timeline.append(group);
  });
  if (!scheduledItems.length) timeline.innerHTML = '<p class="calendar-empty-inline">No Chore Windows or timed Events for this day.</p>';
  root.append(timeline);
  const other = document.createElement('section');
  other.className = 'calendar-ledger-other';
  other.innerHTML = `<header><h4>Other Work</h4><span>${projection.otherWork.length} ${projection.otherWork.length === 1 ? 'task' : 'tasks'}</span></header><div class="calendar-ledger-tasks"></div>`;
  projection.otherWork.forEach(task => other.querySelector('.calendar-ledger-tasks').append(calendarCompactTaskRow(task)));
  if (!projection.otherWork.length) other.querySelector('.calendar-ledger-tasks').innerHTML = '<p class="calendar-empty-inline">No other work for this day.</p>';
  root.append(other);
}

function renderCalendarWeek(root, start) {
  root.className = 'calendar-week-scroll';
  const grid = document.createElement('div');
  grid.className = 'calendar-week calendar-summary-grid';
  ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].forEach(day => grid.insertAdjacentHTML('beforeend', `<div class="calendar-weekday">${day}</div>`));
  for (let offset = 0; offset < 7; offset += 1) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset);
    const dateKey = calendarDateKey(date);
    const projection = calendarProjection(dateKey);
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = `calendar-summary-day${dateKey === today() ? ' current' : ''}`;
    cell.setAttribute('aria-label', `Open ${date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })} in Day view`);
    cell.innerHTML = `<span class="calendar-summary-date">${date.getDate()}</span><span class="calendar-summary-items"></span>`;
    const items = cell.querySelector('.calendar-summary-items');
    projection.windowItems.filter(item => item.tasks.length).forEach(item => {
      const names = item.tasks.slice(0, 2).map(task => task.title).join(' · ');
      const more = item.tasks.length > 2 ? ` · +${item.tasks.length - 2} more` : '';
      items.insertAdjacentHTML('beforeend', `<span class="calendar-window-summary"><strong>${escapeHtml(item.window.name)} · ${item.tasks.length}</strong><small>${escapeHtml(names + more)}</small></span>`);
    });
    [...projection.allDayEvents, ...projection.schedule.filter(item => item.type === 'event').map(item => item.event)].forEach(event => items.insertAdjacentHTML('beforeend', `<span class="calendar-event-summary"><strong>${escapeHtml(event.title)}</strong><small>${event.allDay || !event.startTime ? 'All day' : escapeHtml(calendarEventTime(event))}</small></span>`));
    if (projection.otherWorkCount) {
      const names = projection.otherWork.slice(0, 2).map(task => task.title).join(' · ');
      const more = projection.otherWorkCount > 2 ? ` · +${projection.otherWorkCount - 2} more` : '';
      items.insertAdjacentHTML('beforeend', `<span class="calendar-other-summary"><strong>Other Work · ${projection.otherWorkCount}</strong><small>${escapeHtml(names + more)}</small></span>`);
    }
    cell.addEventListener('click', () => openCalendarDay(date));
    grid.append(cell);
  }
  root.append(grid);
}

function renderCalendarMonth(root, anchor, start) {
  root.className = 'calendar-month calendar-summary-grid';
  ['S', 'M', 'T', 'W', 'T', 'F', 'S'].forEach(day => root.insertAdjacentHTML('beforeend', `<div class="calendar-weekday">${day}</div>`));
  for (let offset = 0; offset < 42; offset += 1) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset);
    const dateKey = calendarDateKey(date);
    const projection = calendarProjection(dateKey);
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = `calendar-month-day workload-${projection.workloadLevel}${date.getMonth() !== anchor.getMonth() ? ' outside' : ''}${dateKey === today() ? ' current' : ''}`;
    cell.setAttribute('aria-label', `Open ${date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}: ${projection.choreCount} chores, ${projection.otherWorkCount} other tasks, ${projection.eventCount} events`);
    const counts = [
      projection.choreCount ? `<span>${projection.choreCount} <em>chore${projection.choreCount === 1 ? '' : 's'}</em></span>` : '',
      projection.otherWorkCount ? `<span>${projection.otherWorkCount} <em>other work</em></span>` : '',
      projection.eventCount ? `<span>${projection.eventCount} <em>event${projection.eventCount === 1 ? '' : 's'}</em></span>` : ''
    ].join('');
    cell.innerHTML = `<span class="calendar-summary-date">${date.getDate()}</span>${counts ? `<span class="calendar-month-counts" aria-hidden="true">${counts}</span>` : ''}`;
    cell.addEventListener('click', () => openCalendarDay(date));
    root.append(cell);
  }
}

function renderCalendar() {
  const root = $('#calendarGrid');
  if (!root) return;
  root.innerHTML = '';
  const anchor = calendarView === 'month' ? new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1) : new Date(calendarMonth);
  const start = calendarView === 'month'
    ? new Date(anchor.getFullYear(), anchor.getMonth(), 1 - anchor.getDay())
    : calendarView === 'week'
      ? new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - anchor.getDay())
      : anchor;
  $('#calendarMonthLabel').textContent = calendarView === 'today'
    ? anchor.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
    : calendarView === 'week'
      ? `Week of ${start.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}`
      : anchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const periodName = calendarView === 'today' ? 'day' : calendarView;
  $('#calendarPrevious').setAttribute('aria-label', `Previous ${periodName}`);
  $('#calendarNext').setAttribute('aria-label', `Next ${periodName}`);
  if (calendarView === 'today') renderCalendarDay(root, anchor);
  else if (calendarView === 'week') renderCalendarWeek(root, start);
  else renderCalendarMonth(root, anchor, start);
}

function summarizeYield(entries) {
  const totals = new Map();
  entries.forEach(entry => totals.set(entry.unit, (totals.get(entry.unit) || 0) + entry.quantity));
  return [...totals].map(([unit, quantity]) => `${Number(quantity.toFixed(2))} ${unit}`).join(' · ') || '0';
}

function selectedReportingRange(name) {
  const period = document.querySelector(`[name="${name}"]:checked`)?.value || '30';
  return window.RegulaRusticaHousekeeping.reportingDateRange(period, today());
}

function reportingRangeText(range) {
  if (!range.start) return 'All Time · all recorded dates';
  if (range.start === range.end) return `Today · ${formatDate(range.start)}`;
  const labels = { '7': 'Last 7 Days', '30': 'Last 30 Days', '90': 'Last 90 Days', ytd: 'Year to Date' };
  return `${labels[range.period] || 'Selected period'} · ${formatDate(range.start)} – ${formatDate(range.end)}`;
}

function addReportEntryActions(row, label, edit, remove) {
  const menu = document.createElement('details');
  menu.className = 'task-more report-entry-actions';
  menu.innerHTML = `<summary aria-label="Actions for ${escapeHtml(label)}">…</summary><div class="task-more-menu"><button class="edit" type="button">Edit</button><button class="del" type="button">Delete</button></div>`;
  menu.querySelector('.edit').addEventListener('click', edit);
  menu.querySelector('.del').addEventListener('click', remove);
  row.append(menu);
}

function yieldRow(entry) {
  const row = document.createElement('div');
  row.className = 'task report-entry yield-row';
  const yieldLabel = window.RegulaRusticaTasks.YIELD_TYPES[entry.type]?.label || 'Yield';
  const title = recordName(entry.recordId) || 'Unlinked record';
  row.innerHTML = `<div class="yield-mark" aria-hidden="true">${yieldIconSvg(entry.type)}</div><div class="task-body"><strong>${escapeHtml(title)}</strong><div class="meta">${escapeHtml(yieldLabel)} · ${new Date(entry.occurredAt).toLocaleString()} · ${escapeHtml(entry.session)}</div>${entry.details ? `<div class="task-description">${escapeHtml(entry.details)}</div>` : ''}</div><div class="report-entry-amount"><strong>${escapeHtml(entry.quantity)} ${escapeHtml(entry.unit)}</strong>${entry.unusableQuantity ? `<span class="meta">${escapeHtml(entry.unusableQuantity)} unusable</span>` : ''}</div>`;
  addReportEntryActions(row, title, () => openModal('yield', entry.id, entry.recordId, entry.type), () => {
    if (confirm('Delete this yield entry?')) {
      entry.deletedAt = nowIso();
      entry.updatedAt = entry.deletedAt;
      saveData();
    }
  });
  return row;
}

function renderYield() {
  const active = data.yieldEntries.filter(entry => !entry.deletedAt);
  const range = selectedReportingRange('yieldDateFilter');
  const ranged = active.filter(entry => window.RegulaRusticaHousekeeping.matchesReportingDate(localDateTime(entry.occurredAt).slice(0, 10), range));
  const rangeText = reportingRangeText(range);
  const filter = document.querySelector('[name="yieldTypeFilter"]:checked')?.value || 'all';
  const visible = ranged.filter(entry => filter === 'all' || entry.type === filter);
  const typeLabel = filter === 'all' ? 'All Yield' : (YIELD_INDICATORS[filter]?.label || 'Yield');
  $('#yieldSummaryRange').textContent = rangeText;
  $('#yieldDateRange').textContent = `${rangeText} · ${typeLabel}`;

  const summary = $('#yieldSummary');
  summary.innerHTML = '';
  ['milk', 'eggs', 'meat', 'harvest', 'forage'].forEach(type => {
    const entries = visible.filter(entry => entry.type === type);
    if (!entries.length) return;
    const label = YIELD_INDICATORS[type].label;
    const card = document.createElement('article');
    card.className = `yield-summary-card yield-summary-${type}`;
    card.innerHTML = `<span class="yield-summary-icon" aria-hidden="true">${yieldIconSvg(type)}</span><strong>${escapeHtml(summarizeYield(entries))}</strong><span>${escapeHtml(label)}</span>`;
    summary.append(card);
  });
  if (!summary.children.length) summary.innerHTML = '<p class="muted yield-summary-empty">No Yield recorded in this period.</p>';

  const root = $('#yieldList');
  root.innerHTML = '';
  visible.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).forEach(entry => root.appendChild(yieldRow(entry)));
  if (!root.children.length) {
    if (!active.length) {
      root.innerHTML = '<div class="empty-panel yield-empty-state"><strong>Nothing has been recorded yet.</strong><span>Record what your homestead produces or harvests.</span><button class="btn primary" type="button" data-yield-empty-action="record">Record Yield</button></div>';
    } else {
      root.innerHTML = '<div class="empty-panel yield-empty-state"><strong>No Yield matches these filters.</strong><span>Choose another date range or Yield type.</span><button class="btn secondary" type="button" data-yield-empty-action="clear">Clear filters</button></div>';
    }
    root.querySelector('[data-yield-empty-action="record"]')?.addEventListener('click', () => {
      $('#yieldAdd').open = true;
      $('#yieldAdd').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    root.querySelector('[data-yield-empty-action="clear"]')?.addEventListener('click', () => {
      document.querySelector('[name="yieldDateFilter"][value="30"]').checked = true;
      document.querySelector('[name="yieldTypeFilter"][value="all"]').checked = true;
      renderYield();
    });
  }
}

function ledgerRow(entry, options = {}) {
  const row = document.createElement('div');
  row.className = 'task report-entry ledger-entry';
  const amount = options.amount ?? entry.amount;
  const recordContext = Boolean(options.recordId);
  const allocationSummary = window.RegulaRusticaLedgerAllocations.entryAllocationSummary(data, entry);
  const allocationText = !recordContext && allocationSummary.items.length
    ? `Allocated ${formatMoney(allocationSummary.allocated)} · ${allocationSummary.items.map(item => item.record?.name).filter(Boolean).join(', ')}${allocationSummary.unallocated > .004 ? ` · ${formatMoney(allocationSummary.unallocated)} unallocated` : ''}`
    : '';
  const hasReceipt = Boolean(data.legacy?.receiptPhotos?.[entry.id]);
  const meta = [formatDate(entry.date), recordContext && options.allocated ? 'Allocated share' : '', !recordContext && entry.recordId ? recordName(entry.recordId) : '', hasReceipt ? 'Receipt attached' : ''].filter(Boolean).join(' · ');
  row.innerHTML = `<div class="task-body"><strong>${escapeHtml(entry.description)}</strong><div class="meta">${escapeHtml(meta)}</div>${allocationText ? `<div class="meta allocation-ledger-summary">${escapeHtml(allocationText)}</div>` : ''}</div><strong class="report-entry-amount ${entry.type === 'income' ? 'money-in' : 'money-out'}">${entry.type === 'income' ? '+' : '−'}${formatMoney(amount)}</strong>`;
  addReportEntryActions(row, entry.description, () => openModal('ledger', entry.id, entry.recordId), () => {
    if (confirm('Delete this ledger entry?')) {
      entry.deletedAt = nowIso();
      entry.updatedAt = entry.deletedAt;
      saveData();
    }
  });
  return row;
}

function renderLedger() {
  const root = $('#ledgerList');
  root.innerHTML = '';
  const active = data.ledger.filter(entry => !entry.deletedAt);
  const filter = document.querySelector('[name="ledgerTypeFilter"]:checked')?.value || 'all';
  const range = selectedReportingRange('ledgerDateFilter');
  const ranged = active.filter(entry => window.RegulaRusticaHousekeeping.matchesReportingDate(entry.date, range));
  const visible = ranged.filter(entry => filter === 'all' || entry.type === filter);
  const rangeText = reportingRangeText(range);
  const typeLabel = filter === 'all' ? 'All entries' : filter === 'expense' ? 'Expenses' : 'Income';
  $('#ledgerSummaryRange').textContent = rangeText;
  $('#ledgerDateRange').textContent = `${rangeText} · ${typeLabel}`;
  visible.sort((a, b) => b.date.localeCompare(a.date)).forEach(entry => root.appendChild(ledgerRow(entry)));
  if (!root.children.length) {
    if (!active.length) {
      root.innerHTML = '<div class="empty-panel report-empty-state"><strong>Nothing has been recorded yet.</strong><span>Record an expense or income for your homestead.</span><button class="btn primary" type="button" data-ledger-empty-action="record">Record Entry</button></div>';
    } else {
      root.innerHTML = '<div class="empty-panel report-empty-state"><strong>No ledger entries match these filters.</strong><span>Choose another date range or entry type.</span><button class="btn secondary" type="button" data-ledger-empty-action="clear">Clear filters</button></div>';
    }
    root.querySelector('[data-ledger-empty-action="record"]')?.addEventListener('click', () => openModal('ledger'));
    root.querySelector('[data-ledger-empty-action="clear"]')?.addEventListener('click', () => {
      document.querySelector('[name="ledgerDateFilter"][value="30"]').checked = true;
      document.querySelector('[name="ledgerTypeFilter"][value="all"]').checked = true;
      renderLedger();
    });
  }
  const expenses = ranged.filter(entry => entry.type === 'expense').reduce((sum, entry) => sum + entry.amount, 0);
  const income = ranged.filter(entry => entry.type === 'income').reduce((sum, entry) => sum + entry.amount, 0);
  $('#expenseTotal').textContent = formatMoney(expenses);
  $('#incomeTotal').textContent = formatMoney(income);
  $('#ledgerNet').textContent = formatMoney(income - expenses);
}

function renderChoreWindows() {
  const root = $('#choreWindowList');
  if (!root) return;
  root.innerHTML = '';
  data.choreWindows.filter(window => !window.deletedAt).sort((a, b) => a.displayOrder - b.displayOrder).forEach(choreWindow => {
    const row = document.createElement('div');
    row.className = 'routine-management-row';
    const timeRange = choreWindowTimeText(choreWindow);
    const indicators = [choreWindow.systemKey ? 'Default' : '', choreWindow.enabled ? '' : 'Disabled'].filter(Boolean);
    row.innerHTML = `<div><strong>${escapeHtml(choreWindow.name)}</strong><div class="meta">${[timeRange, ...indicators].filter(Boolean).map(escapeHtml).join(' · ')}</div></div><div class="actions"><button class="btn ghost edit">Edit</button><button class="btn ghost toggle">${choreWindow.enabled ? 'Disable' : 'Enable'}</button></div>`;
    row.querySelector('.edit').addEventListener('click', () => openModal('chore-window', choreWindow.id));
    row.querySelector('.toggle').addEventListener('click', () => { choreWindow.enabled = !choreWindow.enabled; choreWindow.updatedAt = nowIso(); saveData(); });
    root.append(row);
  });
}

function renderAll() {
  $('#todayDate').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  $('#homesteadName').value = data.settings.homesteadName || '';
  $('#homesteadMotto').value = data.settings.homesteadMotto || '';
  $('#homesteadLocation').value = data.settings.homesteadLocation || '';
  $('#onboardingResume')?.classList.toggle('hidden', data.settings.onboarding?.completed !== false);
  renderHomesteadIdentity();
  renderToday();
  renderRecords();
  renderTasks();
  renderPeople();
  renderChoreWindows();
  renderSettingsSummary();
  renderCalendar();
  renderYield();
  renderLedger();
  if (currentRecordId && $('#recordView').classList.contains('active')) renderRecord();
}

function cloudHomesteadIdentity(row, currentLogo = null) {
  const storagePath = row?.logo_storage_path || '';
  const logo = storagePath
    ? currentLogo?.storagePath === storagePath
      ? currentLogo
      : normalizeHomesteadLogo({ id: `cloud:${storagePath}`, storagePath })
    : null;
  return {
    homesteadName: row?.name || 'My Homestead',
    homesteadMotto: row?.motto || '',
    homesteadLocation: row?.location || '',
    homesteadLogo: logo,
    homesteadLogoCrop: normalizeProfileCrop(row?.logo_crop)
  };
}

function identityPremium(context) {
  return Boolean(context?.premium?.status === 'active' && context.premium.plan_key === 'premium'
    && (!context.premium.ends_at || Date.parse(context.premium.ends_at) > Date.now()));
}

function identityAccessStillMatches(context) {
  const current = window.REGULA_RUSTICA_CLOUD_CONTEXT;
  return Boolean(context?.homesteadId && current?.homesteadId === context.homesteadId
    && current?.session?.user?.id === context.session?.user?.id && current?.session
    && current.canManageHomestead && identityPremium(current) && navigator.onLine);
}

function renderIdentityPending(context = window.REGULA_RUSTICA_CLOUD_CONTEXT) {
  const state = normalizeIdentityPending(data.settings.identityPending);
  const id = context?.homesteadId || state.activeHomesteadId;
  const pending = Object.hasOwn(state.homesteads, id) ? state.homesteads[id] : null;
  const detail = $('#homesteadIdentityPendingDetail');
  const discard = $('#discardPendingHomesteadIdentity');
  detail.classList.toggle('hidden', !pending);
  discard.classList.toggle('hidden', !pending || !context?.homesteadIdentity || context.homesteadId !== id);
  $('#saveHomesteadIdentity').textContent = pending && context?.canManageHomestead && identityPremium(context) && navigator.onLine
    ? 'Retry shared update' : 'Save identity';
  if (!pending) { $('#homesteadIdentityStatus').textContent = ''; $('#homesteadIdentityStatus').classList.remove('error'); return; }
  $('#homesteadIdentityStatus').textContent = identityPremium(context)
    ? 'Identity saved on this device. A shared update is still pending confirmation.'
    : 'Identity saved on this device. The shared Homestead has not been updated.';
  $('#homesteadIdentityStatus').classList.remove('error');
  const shared = context?.homesteadIdentity;
  const next = !context?.homesteadId ? 'Sign in to the same Homestead to share these edits.'
    : !context.canManageHomestead ? 'Only a Steward can retry the shared update.'
    : !identityPremium(context) ? 'Premium is required to share these edits. They will stay here when Premium is activated.'
    : !navigator.onLine ? 'Reconnect, then choose Retry shared update.'
    : 'Choose Retry shared update to replace the shared identity with these saved edits, or Use shared identity to discard them.';
  detail.textContent = `${next}${shared ? ` Shared copy: ${shared.name || 'My Homestead'} · ${shared.motto || 'No motto'} · ${shared.location || 'No location'}.` : ''}`;
}

async function persistIdentitySettings(settings, source) {
  const before = normalizeSavedIdentity(data.settings);
  const previousPending = data.settings.identityPending;
  try { await saveData({ ...data, settings }, source); }
  catch (error) {
    data.settings = { ...data.settings, ...before };
    if (previousPending) data.settings.identityPending = previousPending;
    else delete data.settings.identityPending;
    // A failed identity save is not a durable pending edit. Keep entered form
    // values visible while restoring the prior identity in the staged Farm Book.
    try { await appStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch {}
    throw error;
  }
}

function resetIdentityLogoDraft() {
  pendingHomesteadLogoFile = null;
  preparedHomesteadLogo = null;
  removeHomesteadLogoRequested = false;
  $('#homesteadLogoInput').value = '';
  if (homesteadLogoPreviewUrl) URL.revokeObjectURL(homesteadLogoPreviewUrl);
  homesteadLogoPreviewUrl = '';
}

function setIdentityControlAccess(context) {
  const connected = Boolean(context?.homesteadId);
  const editable = !connected || Boolean(context.canManageHomestead);
  ['homesteadName', 'homesteadMotto', 'homesteadLocation', 'homesteadLogoInput', 'homesteadLogoZoom', 'removeHomesteadLogo', 'saveHomesteadIdentity']
      .forEach(id => { if ($(`#${id}`)) $(`#${id}`).disabled = identitySaveInProgress || !editable; });
  $('#homesteadIdentityPermission').classList.toggle('hidden', editable);
  $('#discardPendingHomesteadIdentity').disabled = identitySaveInProgress;
  $('#homesteadForm').setAttribute('aria-busy', String(identitySaveInProgress));
}

function applyCloudHomesteadContext(context) {
  setIdentityControlAccess(context);
  if (identitySaveInProgress) { identityContextDeferred = true; return; }
  const onboardingCloudSetup = data.settings.onboarding?.completed === false
    && data.settings.onboarding.mode === 'shared'
    && data.settings.onboarding.step <= 4;
  if (onboardingCloudSetup) return;
  if (!context?.homesteadIdentity) { renderIdentityPending(context); return; }
  const pending = normalizeIdentityPending(data.settings.identityPending);
  const boundary = pending.activeHomesteadId !== context.homesteadId;
  if (boundary) resetIdentityLogoDraft();
  const retained = Object.hasOwn(pending.homesteads, context.homesteadId) ? pending.homesteads[context.homesteadId] : null;
  const next = {
    ...data.settings,
    ...(retained?.identity || cloudHomesteadIdentity(context.homesteadIdentity, boundary ? null : data.settings.homesteadLogo)),
    identityPending: { ...pending, activeHomesteadId: context.homesteadId }
  };
  renderIdentityPending(context);
  if (JSON.stringify(next) === JSON.stringify(data.settings)) return;
  data.settings = next;
  homesteadLogoCropDraft = normalizeProfileCrop(next.homesteadLogoCrop);
  saveData(data, 'cloud-identity').then(() => {
    if (window.REGULA_RUSTICA_CLOUD_CONTEXT?.homesteadId === context.homesteadId) renderIdentityPending(window.REGULA_RUSTICA_CLOUD_CONTEXT);
  }).catch(error => console.warn('The refreshed Homestead identity could not be saved.', error));
}

function field(labelText, name, type = 'text', value = '', options = []) {
  const label = document.createElement('label');
  label.className = 'form-field';
  if (/\(optional\)/i.test(labelText)) label.classList.add('form-field-optional');
  label.textContent = labelText;
  let input;
  if (type === 'textarea') input = document.createElement('textarea');
  else if (type === 'select') {
    input = document.createElement('select');
    options.forEach(option => input.add(new Option(option, option)));
  } else {
    input = document.createElement('input');
    input.type = type;
    if (type === 'number') input.step = '0.01';
  }
  input.name = name;
  if (type === 'checkbox') {
    input.checked = Boolean(value);
    input.value = 'true';
  } else input.value = value ?? '';
  label.appendChild(input);
  return label;
}

function formSection(title) {
  const heading = document.createElement('h3');
  heading.className = 'form-section';
  heading.textContent = title;
  return heading;
}

function formRow(...items) {
  const row = document.createElement('div');
  row.className = 'form-field-row';
  items.filter(Boolean).forEach(item => row.append(item));
  return row;
}

function homesteadIdentity() {
  return {
    name: data.settings.homesteadName || 'My Homestead',
    motto: data.settings.homesteadMotto || '',
    location: data.settings.homesteadLocation || '',
    logo: normalizeHomesteadLogo(data.settings.homesteadLogo),
    logoCrop: normalizeProfileCrop(data.settings.homesteadLogoCrop)
  };
}

async function populateHomesteadLogo(img, identity, alt = '') {
  if (!img) return;
  img.hidden = true;
  img.removeAttribute('src');
  img.alt = alt;
  if (!identity.logo) return;
  try {
    const url = await window.RegulaRusticaDocuments.urlFor(identity.logo);
    if (!url || !img.isConnected || homesteadIdentity().logo?.storagePath !== identity.logo.storagePath) return;
    if (img.id === 'homesteadLogoPreview' && (pendingHomesteadLogoFile || removeHomesteadLogoRequested)) return;
    img.src = url;
    window.RegulaRusticaJournal.applyProfileCrop(img, identity.logoCrop);
    img.hidden = false;
  } catch (error) { console.warn('Homestead logo could not be displayed.', error); }
}

function renderHomesteadIdentity() {
  const identity = homesteadIdentity();
  $('#todayHomesteadName').textContent = identity.name;
  $('#todayHomesteadMotto').textContent = identity.motto;
  $('#todayHomesteadMotto').classList.toggle('hidden', !identity.motto);
  $('#todayHomesteadLocation').textContent = identity.location;
  $('#todayHomesteadLocation').classList.toggle('hidden', !identity.location);
  $('#todayHomesteadLogoWrap').classList.toggle('hidden', !identity.logo);
  populateHomesteadLogo($('#todayHomesteadLogo'), identity, `${identity.name} logo`);

  $$('.section-masthead-seal').forEach(seal => {
    seal.classList.toggle('hidden', !identity.logo);
    populateHomesteadLogo(seal.querySelector('img'), identity);
  });

  const pageTitles = {
    recordsPageTitle: 'Records', tasksPageTitle: 'Tasks', calendarPageTitle: 'Calendar',
    yieldPageTitle: 'Yield', ledgerPageTitle: 'Ledger'
  };
  Object.entries(pageTitles).forEach(([id, section]) => { $(`#${id}`).textContent = `${identity.name} ${section}`; });

  const previewLogo = !removeHomesteadLogoRequested && (pendingHomesteadLogoFile || identity.logo);
  $('#homesteadLogoPreviewEmpty').classList.toggle('hidden', Boolean(previewLogo));
  $('#homesteadLogoPreview').hidden = !previewLogo;
  if (pendingHomesteadLogoFile && homesteadLogoPreviewUrl) {
    $('#homesteadLogoPreview').src = homesteadLogoPreviewUrl;
    $('#homesteadLogoPreview').alt = `${identity.name} logo preview`;
    window.RegulaRusticaJournal.applyProfileCrop($('#homesteadLogoPreview'), homesteadLogoCropDraft);
  } else if (previewLogo) {
    populateHomesteadLogo($('#homesteadLogoPreview'), { ...identity, logoCrop: homesteadLogoCropDraft }, `${identity.name} logo`);
  }
  $('#removeHomesteadLogo').classList.toggle('hidden', !previewLogo);
  $('#homesteadLogoFraming').classList.toggle('hidden', !previewLogo);
  $('#homesteadLogoZoom').value = String(homesteadLogoCropDraft.zoom);
}

function followStartDate(startInput, endInput, automatic = true) {
  let followsStart = automatic;
  endInput.addEventListener('input', () => { followsStart = false; });
  startInput.addEventListener('input', () => { if (followsStart) endInput.value = startInput.value; });
}

function addRecordSelect(root, labelText, name, selected = '', excludeId = '', activeOnly = false) {
  const label = document.createElement('label');
  label.className = `form-field${/\(optional\)/i.test(labelText) ? ' form-field-optional' : ''}`;
  label.textContent = labelText;
  const select = document.createElement('select');
  select.name = name;
  select.add(new Option('None', ''));
  data.records
    .filter(record => !record.deletedAt && record.id !== excludeId && (!activeOnly || record.id === selected || !INACTIVE_RECORD_STATUSES.has(record.status)))
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach(record => select.add(new Option(`${record.name} (${record.type})`, record.id)));
  select.value = selected || '';
  label.appendChild(select);
  root.appendChild(label);
}

function addPersonSelect(root, selected = '') {
  const label = document.createElement('label');
  label.className = 'form-field form-field-optional';
  label.textContent = 'Assigned to (optional)';
  const select = document.createElement('select');
  select.name = 'personId';
  select.add(new Option('Unassigned', ''));
  const people = activePeople();
  const previous = data.people.find(person => person.id === selected && !person.deletedAt);
  if (previous && !people.some(person => person.id === previous.id)) people.push(previous);
  people.forEach(person => select.add(new Option(
    `${personDisplayName(person)}${person.personType === 'child' ? ' (no account)' : ''}`,
    person.id
  )));
  select.value = selected || '';
  label.appendChild(select);
  root.appendChild(label);
}

function addRecurrenceFields(root, recurrenceRule) {
  const rule = window.RegulaRusticaHousekeeping.normalizeRecurrenceRule(recurrenceRule);
  const repeat = field('Repeat', 'recurrenceFrequency', 'select', rule?.frequency || '', ['', 'daily', 'weekly', 'monthly']);
  repeat.querySelector('option[value=""]').textContent = 'Does not repeat';
  root.append(repeat);
  const details = document.createElement('div');
  details.className = 'form-field-row recurrence-details';
  details.append(field('Repeat every', 'recurrenceInterval', 'number', rule?.interval || 1));
  details.querySelector('[name=recurrenceInterval]').min = '1';
  details.querySelector('[name=recurrenceInterval]').step = '1';
  const mode = field('Schedule from', 'recurrenceMode', 'select', rule?.mode || 'fixed_schedule', ['fixed_schedule', 'after_completion']);
  mode.querySelector('option[value=fixed_schedule]').textContent = 'Due date';
  mode.querySelector('option[value=after_completion]').textContent = 'Completion date';
  details.append(mode);
  const help = document.createElement('p');
  help.className = 'muted';
  help.textContent = 'Only the next occurrence is created when this task is completed.';
  details.append(help);
  root.append(details);
  const toggle = () => details.classList.toggle('hidden', !repeat.querySelector('select').value);
  repeat.querySelector('select').addEventListener('change', toggle);
  toggle();
}

function addYieldRecordSelect(root, type, selected = '') {
  const label = document.createElement('label');
  label.className = 'form-field';
  label.textContent = 'Record';
  const select = document.createElement('select');
  select.name = 'recordId';
  const records = data.records.filter(record => !record.deletedAt && (!INACTIVE_RECORD_STATUSES.has(record.status) || record.id === selected) && window.RegulaRusticaTasks.eligibleYieldTypes(record).includes(type));
  select.add(new Option(records.length ? 'Choose Record' : 'No eligible active Records', ''));
  records.sort((a,b)=>a.name.localeCompare(b.name)).forEach(record=>select.add(new Option(`${record.name} (${record.type})`,record.id)));
  select.value = selected || '';
  select.required = true;
  label.appendChild(select);
  root.appendChild(label);
}

function appendRecordFields(root, record, type) {
  const identity = record.identity || {};
  const stewardship = record.stewardship || {};
  const status = RECORD_CONFIG[type].statuses.includes(record.status) ? record.status : RECORD_CONFIG[type].statuses[0];
  root.append(field('Status', 'status', 'select', status, RECORD_CONFIG[type].statuses));

  if (type === 'Animal') {
    root.append(field('Managed as', 'managedAs', 'select', identity.managedAs || 'Individual', ['Individual', 'Group']));
    root.append(field('Species', 'species', 'text', identity.species));
    root.append(field('Breed', 'breed', 'text', identity.breed));
    const purposeOptions = window.RegulaRusticaTasks.animalPurposeOptions(identity.species);
    const purposeField = field('Purpose', 'purpose', 'select', purposeOptions.includes(identity.purpose) ? identity.purpose : 'Mixed', purposeOptions);
    root.append(purposeField);
    if (identity.purpose && !purposeOptions.includes(identity.purpose)) {
      const notice = document.createElement('small');
      notice.textContent = `The previous purpose (${identity.purpose}) does not fit this species. Choose an appropriate purpose before saving.`;
      purposeField.append(notice);
    }
    const speciesInput = root.querySelector('[name=species]');
    const purposeSelect = purposeField.querySelector('select');
    const refreshPurpose = () => {
      const options = window.RegulaRusticaTasks.animalPurposeOptions(speciesInput.value);
      const selected = options.includes(purposeSelect.value) ? purposeSelect.value : 'Mixed';
      purposeSelect.replaceChildren(...options.map(option => new Option(option, option)));
      purposeSelect.value = selected;
      purposeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    };
    speciesInput.addEventListener('input', refreshPurpose);
    root.append(formSection('Details'));
    root.append(field('Sex (individual, optional)', 'sex', 'text', identity.sex));
    root.append(field('Birth date (optional)', 'birthDate', 'date', identity.birthDate));
    root.append(field('Tag, band, or ID (optional)', 'identifier', 'text', identity.identifier));
    root.append(field('Quantity (groups)', 'quantity', 'number', identity.quantity));
    root.append(field('Acquisition or hatch date (optional)', 'acquisitionDate', 'date', identity.acquisitionDate));
    root.append(field('Planned end or processing date (optional)', 'plannedEndDate', 'date', identity.plannedEndDate));
    root.append(field('Average weight (groups, optional)', 'averageWeight', 'text', identity.averageWeight));
  }
  if (type === 'Land') {
    root.append(field('Land type', 'landType', 'select', identity.landType || 'Pasture', ['Pasture', 'Garden Plot', 'Orchard', 'Hay Field', 'Woodlot', 'Pond', 'Wetland', 'Other']));
    root.append(field('Size (optional)', 'size', 'text', identity.size));
  }
  if (type === 'Equipment') {
    root.append(field('Equipment type', 'equipmentType', 'text', identity.equipmentType));
    root.append(formSection('Details'));
    root.append(field('Make (optional)', 'make', 'text', identity.make));
    root.append(field('Model (optional)', 'model', 'text', identity.model));
    root.append(field('Serial number (optional)', 'serialNumber', 'text', identity.serialNumber));
    root.append(field('Purchase date (optional)', 'purchaseDate', 'date', identity.purchaseDate));
  }
  if (type === 'Structure') {
    root.append(field('Structure type', 'structureType', 'text', identity.structureType));
    root.append(formSection('Details'));
    root.append(field('Location (optional)', 'structureLocation', 'text', identity.location));
  }
  if (type === 'Work') {
    root.append(field('Work type', 'workType', 'text', identity.workType));
    root.append(formSection('Details'));
    root.append(field('Start date (optional)', 'startDate', 'date', identity.startDate));
    root.append(field('Target completion date (optional)', 'targetDate', 'date', identity.targetDate));
    root.append(formSection('Relationships'));
    addRecordSelect(root, 'Linked record (optional)', 'linkedRecordId', identity.linkedRecordId, record.id);
    // TODO(v5+): add full Work-to-record conversion once Chronicle and ledger relinking can be guaranteed without duplication.
  }

  root.append(formSection('Stewardship'));
  if (type === 'Animal') {
    root.append(field('Current location', 'location', 'text', stewardship.location));
    root.append(field('Responsible person (optional)', 'responsible', 'text', stewardship.responsible));
  }
  if (type === 'Land') {
    root.append(field('Current use', 'currentUse', 'text', stewardship.currentUse));
    root.append(field('Current occupants (optional)', 'currentOccupants', 'text', stewardship.currentOccupants));
    root.append(field('Rotation or rest stage (optional)', 'rotationStage', 'text', stewardship.rotationStage));
  }
  if (type === 'Equipment') {
    root.append(field('Current location', 'location', 'text', stewardship.location));
    root.append(field('Assigned household member (optional)', 'responsible', 'text', stewardship.responsible));
    root.append(field('Service interval (optional)', 'serviceInterval', 'text', stewardship.serviceInterval));
  }
  if (type === 'Structure') {
    root.append(field('Current use', 'currentUse', 'text', stewardship.currentUse));
    root.append(field('Responsible household member (optional)', 'responsible', 'text', stewardship.responsible));
    root.append(field('Current condition (optional)', 'condition', 'text', stewardship.condition));
  }
  if (type === 'Work') {
    root.append(field('Responsible person (optional)', 'responsible', 'text', stewardship.responsible));
    root.append(field('Current stage (optional)', 'stage', 'text', stewardship.stage));
    root.append(field('Blocked by (optional)', 'blockedBy', 'text', stewardship.blockedBy));
  }
}

function openModal(nextMode, id = null, recordId = null, defaultType = '', defaultDate = null, completionTask = null) {
  clearModalSaveError();
  pendingDocumentAttachments = new Map();
  pendingDocumentFileKeys = new WeakMap();
  eventDraftRecordState = null;
  showTaskActionStatus('');
  yieldCompletionTaskId = completionTask?.id || null;
  modalMode = nextMode;
  editId = id;
  contextRecordId = recordId || null;
  calendarDefaultDate = defaultDate;
  const root = $('#modalFields');
  root.innerHTML = '';
  const titles = { task: id ? 'Edit task' : 'Add task', 'task-lifecycle': 'Recurring task', record: id ? 'Edit record' : 'Add record', event: 'What happened?', note: 'Add note', document: 'Add Journal Entry', ledger: id ? 'Edit ledger entry' : 'Record expense or income', calendar: id ? 'Edit calendar event' : 'Add calendar event', yield: id ? 'Edit Yield' : `Record ${window.RegulaRusticaTasks.YIELD_TYPES[defaultType]?.label || 'Yield'}`, 'chore-window': id ? 'Edit Chore Window' : 'Add Chore Window' };
  const subtitles = { task: 'Create work for the homestead', record: 'Describe what is entrusted to your care', yield: 'Record what the homestead produced', ledger: 'Record one clear financial transaction', document: 'Write in this Record’s Journal' };
  $('#modalTitle').textContent = titles[nextMode];
  $('#modalSubtitle').textContent = subtitles[nextMode] || '';
  $('#modalSubtitle').classList.toggle('hidden', !subtitles[nextMode]);
  $('#modalForm').dataset.formMode = nextMode;
  $('#modalForm').classList.toggle('form-modal-long', ['task', 'record', 'yield', 'ledger'].includes(nextMode) && !completionTask);
  $('#modalForm').classList.toggle('yield-task-completion', Boolean(completionTask));
  $('#modalDelete').classList.toggle('hidden', !(id && ['calendar', 'yield'].includes(nextMode)));
  $('#modalCancel').classList.toggle('hidden', Boolean(completionTask));
  $('#modalCompleteWithoutYield').classList.add('hidden');
  $('#modalCompleteWithoutYield').textContent = 'Complete without recording Yield';
  $('#modalSubmit').textContent = 'Save';
  $('#modalSubmit').classList.toggle('hidden', nextMode === 'task-lifecycle');

  if (nextMode === 'task-lifecycle') {
    const task = data.tasks.find(item => item.id === id);
    const builtInSuggestion = window.RegulaRusticaTasks.isBuiltInSuggestedTask(task);
    const explanation = document.createElement('p');
    explanation.className = 'muted';
    explanation.textContent = builtInSuggestion
      ? 'Skip this occurrence or disable the Suggested Task for later reuse.'
      : 'Skip this occurrence, disable the series for later reuse, or delete the recurring task while keeping completed history.';
    const actions = document.createElement('div');
    actions.className = 'stack';
    const skip = document.createElement('button');
    skip.type = 'button'; skip.className = 'btn secondary'; skip.textContent = 'Skip this occurrence';
    const disable = document.createElement('button');
    disable.type = 'button'; disable.className = 'btn danger'; disable.textContent = 'Disable recurring task';
    const deleteSeries = document.createElement('button');
    deleteSeries.type = 'button'; deleteSeries.className = 'btn danger'; deleteSeries.textContent = 'Delete recurring task';
    skip.addEventListener('click', () => {
      if (window.RegulaRusticaTasks.skipRecurringOccurrence(task, nowIso())) saveData();
      $('#modal').close();
    });
    disable.addEventListener('click', () => {
      window.RegulaRusticaTasks.disableRecurringSeries(data.tasks, task, nowIso());
      saveData();
      $('#modal').close();
    });
    deleteSeries.addEventListener('click', () => {
      if (!confirm('Are you sure you want to delete this recurring task? Future occurrences will stop, and completed history will be kept.')) return;
      window.RegulaRusticaTasks.deleteRecurringSeries(data.tasks, task, nowIso());
      saveData();
      $('#modal').close();
    });
    actions.append(skip, disable);
    if (!builtInSuggestion) actions.append(deleteSeries);
    root.append(explanation, actions);
  }

  if (nextMode === 'chore-window') {
    const choreWindow = data.choreWindows.find(item => item.id === id) || {};
    const nameField = field('Name', 'name', 'text', choreWindow.name);
    const nameInput = nameField.querySelector('input');
    nameInput.required = true;
    nameInput.maxLength = 80;
    root.append(nameField);
    const times = document.createElement('div');
    times.className = 'grid2';
    const startField = field('Start time', 'startTime', 'time', choreWindow.startTime);
    const endField = field('End time', 'endTime', 'time', choreWindow.endTime);
    startField.querySelector('input').required = true;
    endField.querySelector('input').required = true;
    times.append(startField);
    times.append(endField);
    root.append(times);
    const error = document.createElement('p');
    error.className = 'form-error hidden';
    error.id = 'choreWindowError';
    error.setAttribute('role', 'alert');
    root.append(error);
  }

  if (nextMode === 'task') {
    const task = data.tasks.find(item => item.id === id) || {};
    const assignment = assignmentForTask(task.id);
    root.append(formSection('Task'));
    root.append(field('Task', 'title', 'text', task.title));
    const taskPeople = formRow();
    addRecordSelect(taskPeople, 'Linked record (optional)', 'recordId', recordId || task.recordId, '', true);
    addPersonSelect(taskPeople, assignment?.personId || personForAssignment(assignment)?.id);
    root.append(taskPeople, formSection('Schedule'));
    const availableFromField = field('Start date (optional)', 'availableFrom', 'date', task.availableFrom);
    const dueDateField = field('Due date (optional)', 'dueDate', 'date', task.dueDate);
    root.append(formRow(availableFromField, dueDateField));
    followStartDate(availableFromField.querySelector('input'), dueDateField.querySelector('input'), !task.dueDate);
    const scheduleFields = formRow();
    const windowLabel=document.createElement('label');windowLabel.className='form-field form-field-optional';windowLabel.textContent='Chore Window (optional)';const windowSelect=document.createElement('select');windowSelect.name='choreWindowId';windowSelect.add(new Option('None',''));data.choreWindows.filter(item=>!item.deletedAt&&item.enabled).sort((a,b)=>a.displayOrder-b.displayOrder).forEach(item=>windowSelect.add(new Option(item.name,item.id)));windowSelect.value=task.choreWindowId||'';windowLabel.append(windowSelect);scheduleFields.append(windowLabel);
    addRecurrenceFields(scheduleFields, task.recurrenceRule);
    root.append(scheduleFields, formSection('Details'));
    root.append(field('Notes (optional)', 'description', 'textarea', task.description));
    const detailRow = formRow(
      field('Priority', 'priority', 'select', task.priority || 'normal', ['low', 'normal', 'high', 'urgent']),
      field('On completion', 'yieldType', 'select', '', [''])
    );
    root.append(detailRow);
    const recordSelect = taskPeople.querySelector('[name=recordId]');
    const yieldSelect = detailRow.querySelector('[name=yieldType]');
    const refreshYieldChoices = () => {
      const record = recordById(recordSelect.value);
      const allowed = !record?.deletedAt && !INACTIVE_RECORD_STATUSES.has(record?.status)
        ? window.RegulaRusticaTasks.eligibleYieldTypes(record) : [];
      const previous = yieldSelect.value;
      yieldSelect.replaceChildren(new Option(allowed.length ? 'No Yield' : 'No Yield (choose an eligible active Record)', ''));
      allowed.forEach(type => yieldSelect.add(new Option(window.RegulaRusticaTasks.YIELD_TYPES[type].label, type)));
      yieldSelect.value = allowed.includes(previous) ? previous : '';
      yieldSelect.dispatchEvent(new Event('change', { bubbles: true }));
    };
    recordSelect.addEventListener('change', refreshYieldChoices);
    refreshYieldChoices();
    if (task.yieldType && [...yieldSelect.options].some(option => option.value === task.yieldType)) {
      yieldSelect.value = task.yieldType;
      yieldSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }
    else if (task.yieldType) {
      const notice = document.createElement('small');
      notice.textContent = 'This task has an incompatible Yield action. Saving it will remove that action; completed history is unchanged.';
      detailRow.append(notice);
    }
  }
  if (nextMode === 'note') root.append(field('What should I remember?', 'text', 'textarea'));
  if (nextMode === 'document') {
    root.append(formSection('Entry'));
    root.append(field('Title (optional)', 'title', 'text'));
    root.append(field('Journal entry (optional)', 'body', 'textarea'));
    root.append(formSection('Attachments'));
    const fileLabel = document.createElement('label');
    fileLabel.className = 'form-field form-field-optional';
    fileLabel.textContent = 'Attachments (optional)';
    const fileInput = document.createElement('input');
    fileInput.type = 'file'; fileInput.multiple = true; fileInput.accept = 'application/pdf,image/jpeg,image/png,image/webp,image/gif';
    fileInput.addEventListener('change', () => { pendingDocumentFiles = [...fileInput.files]; });
    fileLabel.append(fileInput);
    root.append(fileLabel);
    if (pendingDocumentFiles.length) {
      const selected = document.createElement('p');
      selected.className = 'muted selected-document-files';
      selected.textContent = pendingDocumentFiles.map(file => file.name).join(' · ');
      root.append(selected);
    }
  }
  if (nextMode === 'ledger') {
    const entry = data.ledger.find(item => item.id === id) || {};
    root.append(formSection('Transaction'));
    root.append(field('Description', 'description', 'text', entry.description));
    root.append(field('Amount', 'amount', 'number', entry.amount));
    root.append(formSection('Details'));
    root.append(formRow(
      field('Date', 'date', 'date', entry.date || today()),
      field('Type', 'type', 'select', entry.type || 'expense', ['expense', 'income'])
    ));
    root.append(formRow(
      field('Vendor or source (optional)', 'vendorOrSource', 'text', entry.vendorOrSource),
      field('Category (optional)', 'category', 'text', entry.category)
    ));
    root.append(formSection('Allocation'));
    addRecordSelect(root, 'Linked record (optional)', 'recordId', recordId || entry.recordId);
    const allocationSlot = document.createElement('div');
    allocationSlot.className = 'form-extension-slot ledger-allocation-slot';
    root.append(allocationSlot, formSection('Receipt'));
    const receiptSlot = document.createElement('div');
    receiptSlot.className = 'form-extension-slot ledger-receipt-slot';
    root.append(receiptSlot);
  }
  if (nextMode === 'event') {
    const record = recordById(recordId);
    const choices = eventChoices(record);
    root.append(field('What happened?', 'eventType', 'select', choices[0], choices));
    root.append(field('Date', 'date', 'date', today()));
    root.append(field('Measurement or amount (optional)', 'value', 'text'));
    root.append(field('Unit (optional)', 'unit', 'text'));
    root.append(field('Details (describe Other here)', 'details', 'textarea'));
  }
  if (nextMode === 'calendar') {
    const calendarEvent = data.calendarEvents.find(item => item.id === id) || {};
    const startDate = calendarEvent.startDate || calendarDefaultDate || today();
    root.append(field('Event', 'title', 'text', calendarEvent.title));
    const startDateField = field('Start date', 'startDate', 'date', startDate);
    const endDateField = field('End date', 'endDate', 'date', calendarEvent.endDate || startDate);
    root.append(startDateField, endDateField);
    followStartDate(startDateField.querySelector('input'), endDateField.querySelector('input'), !calendarEvent.endDate || calendarEvent.endDate === calendarEvent.startDate);
    root.append(field('All day', 'allDay', 'checkbox', calendarEvent.allDay !== false));
    root.append(field('Start time (optional)', 'startTime', 'time', calendarEvent.startTime));
    root.append(field('End time (optional)', 'endTime', 'time', calendarEvent.endTime));
    const recurrence = window.RegulaRusticaHousekeeping.normalizeCalendarRecurrenceRule(calendarEvent.recurrenceRule);
    const repeat = field('Repeat', 'recurrenceFrequency', 'select', recurrence?.frequency || '', ['', 'daily', 'weekly', 'monthly']);
    repeat.querySelector('option[value=""]').textContent = 'Does not repeat';
    root.append(repeat);
    const recurrenceDetails = formRow(
      field('Repeat every', 'recurrenceInterval', 'number', recurrence?.interval || 1),
      field('Repeat until (optional)', 'recurrenceUntil', 'date', recurrence?.until || '')
    );
    recurrenceDetails.classList.add('calendar-recurrence-details');
    recurrenceDetails.querySelector('[name=recurrenceInterval]').min = '1';
    recurrenceDetails.querySelector('[name=recurrenceInterval]').step = '1';
    root.append(recurrenceDetails);
    const toggleRecurrence = () => recurrenceDetails.classList.toggle('hidden', !repeat.querySelector('select').value);
    repeat.querySelector('select').addEventListener('change', toggleRecurrence);
    toggleRecurrence();
    root.append(field('Location (optional)', 'location', 'text', calendarEvent.location));
    root.append(field('Notes (optional)', 'notes', 'textarea', calendarEvent.notes));
    addRecordSelect(root, 'Linked record (optional)', 'recordId', recordId || calendarEvent.recordId);
  }
  if (nextMode === 'yield') {
    const entry = data.yieldEntries.find(item => item.id === id) || {};
    const type = entry.type || defaultType || 'milk';
    const yieldConfig=window.RegulaRusticaTasks.YIELD_TYPES[type];
    const defaultSession = type === 'milk' ? (new Date().getHours() < 15 ? 'morning' : 'evening') : 'other';
    if (completionTask) {
      const defaults = window.RegulaRusticaHousekeeping.yieldDefaultsForTask(completionTask, data.choreWindows);
      const workDate = defaults.date || defaultDate || today();
      const workTime = defaults.time || '12:00';
      const session = defaults.session || defaultSession;
      const yieldLabel = yieldConfig?.label || 'Yield';
      const recordLabel = recordName(completionTask.recordId);
      const dateLabel = workDate === today() ? 'Today' : formatDate(workDate);
      const context = document.createElement('div');
      context.className = 'yield-completion-context';
      const summary = document.createElement('div');
      summary.innerHTML = `<strong>${escapeHtml(dateLabel)} at ${escapeHtml(window.RegulaRusticaTasks.formatClockTime(workTime))}</strong><span>${escapeHtml(yieldLabel)} · ${escapeHtml(recordLabel)} · ${escapeHtml(session)}</span>`;
      const editTask = document.createElement('button');
      editTask.type = 'button';
      editTask.className = 'btn ghost yield-completion-edit';
      editTask.textContent = 'Edit task';
      editTask.addEventListener('click', () => { $('#modal').close(); openModal('task', completionTask.id); });
      context.append(summary, editTask);
      root.append(context);
      if (yieldConfig.productRequired) root.append(field('Crop or product', 'product', 'text', entry.product));
      root.append(formRow(
        field('Quantity', 'quantity', 'number', entry.quantity),
        field('Unit', 'unit', 'select', entry.unit || yieldConfig.defaultUnit, yieldConfig.units)
      ));
      const more = document.createElement('details');
      more.className = 'yield-completion-details';
      const moreSummary = document.createElement('summary');
      moreSummary.textContent = 'More yield details';
      const optional = document.createElement('div');
      optional.className = 'form-grid yield-completion-optional';
      optional.append(
        field('Loss or unusable amount', 'unusableQuantity', 'number', entry.unusableQuantity || 0),
        field('Notes (optional)', 'details', 'textarea', entry.details)
      );
      more.append(moreSummary, optional);
      root.append(more);
      [
        ['yieldType', type],
        ['occurredAt', `${workDate}T${workTime}`],
        ['session', session],
        ['recordId', completionTask.recordId]
      ].forEach(([name, value]) => {
        const input = document.createElement('input');
        input.type = 'hidden'; input.name = name; input.value = value;
        root.append(input);
      });
    } else {
      root.append(formSection('Yield'));
      const typeField = field('Yield type', 'yieldTypeDisplay', 'select', type, [type]);
      typeField.querySelector('select').disabled = true;
      root.append(typeField);
      const typeInput = document.createElement('input');
      typeInput.type = 'hidden'; typeInput.name = 'yieldType'; typeInput.value = type;
      root.append(typeInput);
      if (yieldConfig.productRequired) root.append(field('Crop or product', 'product', 'text', entry.product));
      root.append(formRow(
        field('Quantity', 'quantity', 'number', entry.quantity),
        field('Unit', 'unit', 'select', entry.unit || yieldConfig.defaultUnit, yieldConfig.units)
      ));
      root.append(field('Loss or unusable amount', 'unusableQuantity', 'number', entry.unusableQuantity || 0));
      root.append(formSection('When'));
      root.append(formRow(
        field('Date and time', 'occurredAt', 'datetime-local', localDateTime(entry.occurredAt || new Date())),
        field('Session', 'session', 'select', entry.session || defaultSession, ['morning', 'evening', 'other'])
      ));
      root.append(formSection('Related To'));
      addYieldRecordSelect(root, type, recordId || entry.recordId);
      root.append(formSection('Notes'));
      root.append(field('Notes (optional)', 'details', 'textarea', entry.details));
    }
  }
  if (nextMode === 'record') {
    const record = data.records.find(item => item.id === id) || { type: defaultType || 'Animal', name: '', status: 'Active', identity: {}, stewardship: {} };
    root.append(formSection('Identity'));
    root.append(formRow(
      field('Record type', 'type', 'select', record.type, RECORD_TYPES),
      field('Name', 'name', 'text', record.name)
    ));
    const typeFields = document.createElement('div');
    typeFields.className = 'form-grid';
    root.appendChild(typeFields);
    const redraw = () => {
      typeFields.innerHTML = '';
      appendRecordFields(typeFields, record, root.querySelector('[name=type]').value);
    };
    root.querySelector('[name=type]').addEventListener('change', redraw);
    redraw();
  }

  $('#modal').showModal();
  root.querySelector('input,textarea,select')?.focus();
}

function cellarerContext(preferredKind = null) {
  return {
    today: today(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    preferredKind,
    records: data.records
      .filter(record => !record.deletedAt && !INACTIVE_RECORD_STATUSES.has(record.status))
      .map(record => ({
        id: record.id,
        name: record.name,
        type: record.type,
        species: record.identity?.species || '',
        breed: record.identity?.breed || '',
        purpose: record.identity?.purpose || '',
        currentUse: record.stewardship?.currentUse || '',
        landType: record.identity?.landType || '',
        equipmentType: record.identity?.equipmentType || '',
        structureType: record.identity?.structureType || '',
        workType: record.identity?.workType || '',
        eligibleYieldTypes: window.RegulaRusticaTasks.eligibleYieldTypes(record)
      })),
    people: activePeople().map(person => ({ id: person.id, name: personDisplayName(person) })),
    choreWindows: data.choreWindows
      .filter(window => !window.deletedAt && window.enabled)
      .map(window => ({ id: window.id, name: window.name, startTime: window.startTime || '', endTime: window.endTime || '' })),
    knownVendors: [...new Set(data.ledger
      .filter(entry => !entry.deletedAt && entry.vendorOrSource)
      .map(entry => entry.vendorOrSource.trim())
      .filter(Boolean))].slice(0, 100),
    ledgerHistory: data.ledger
      .filter(entry => !entry.deletedAt)
      .sort((a, b) => String(b.date || b.createdAt || '').localeCompare(String(a.date || a.createdAt || '')))
      .slice(0, 30)
      .map(entry => ({
        description: entry.description,
        vendorOrSource: entry.vendorOrSource,
        category: entry.category,
        recordId: entry.recordId,
        allocatedRecordIds: (data.ledgerAllocations || [])
          .filter(item => !item.deletedAt && item.ledgerEntryId === entry.id)
          .map(item => item.recordId)
      }))
  };
}

function cellarerConsultContext() {
  const active = values => values.filter(item => !item.deletedAt);
  const recent = (values, dateKey, limit) => active(values)
    .sort((a, b) => String(b[dateKey] || b.createdAt || '').localeCompare(String(a[dateKey] || a.createdAt || '')))
    .slice(0, limit);
  const all = {
    records: active(data.records).map(item => ({ id: item.id, name: item.name, type: item.type, status: item.status,
      species: item.identity?.species || '', purpose: item.identity?.purpose || '' })),
    tasks: recent(data.tasks, 'dueDate', 100).map(item => ({ title: item.title, status: item.status, recordId: item.recordId,
      availableFrom: item.availableFrom, dueDate: item.dueDate, completedAt: item.completedAt,
      choreWindowId: item.choreWindowId, recurrence: item.recurrenceRule?.frequency || '' })),
    yield: recent(data.yieldEntries, 'occurredAt', 60).map(item => ({ type: item.type, recordId: item.recordId,
      occurredAt: item.occurredAt, quantity: item.quantity, unit: item.unit, product: item.product })),
    ledger: recent(data.ledger, 'date', 60).map(item => ({ type: item.type, date: item.date, amount: item.amount,
      description: item.description, category: item.category, vendorOrSource: item.vendorOrSource,
      recordId: item.recordId, allocatedRecordIds: active(data.ledgerAllocations).filter(row => row.ledgerEntryId === item.id).map(row => row.recordId) })),
    calendar: recent(data.calendarEvents, 'startDate', 60).map(item => ({ title: item.title, startDate: item.startDate,
      endDate: item.endDate, location: item.location, recordId: item.recordId, recurrence: item.recurrenceRule?.frequency || '' })),
    recordEvents: recent(data.events, 'date', 60).map(item => ({ eventType: item.eventType, date: item.date,
      recordId: item.recordId, details: item.details })),
    journal: recent(data.notes, 'createdAt', 60).map(item => ({ kind: 'note', date: item.createdAt,
      recordId: item.recordId, text: item.text })),
    choreWindows: active(data.choreWindows).map(item => ({ id: item.id, name: item.name, startTime: item.startTime,
      endTime: item.endTime, enabled: item.enabled }))
  };
  const coverage = {
    records: active(data.records).length, tasks: active(data.tasks).length, yield: active(data.yieldEntries).length,
    ledger: active(data.ledger).length, calendar: active(data.calendarEvents).length,
    recordEvents: active(data.events).length, journal: active(data.notes).length,
    choreWindows: active(data.choreWindows).length
  };
  return { today: today(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    homesteadName: data.settings.homesteadName, sections: all, coverage };
}

function setModalDraftValue(name, value) {
  if (value === null || value === undefined || value === '') return;
  const input = $(`#modalFields [name="${name}"]`);
  if (!input) return;
  if (input.type === 'checkbox') input.checked = Boolean(value);
  else if (input.tagName === 'SELECT' && ![...input.options].some(option => option.value === String(value))) return;
  else input.value = String(value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function markCellarerDraft(draft) {
  const note = document.createElement('aside');
  note.className = 'cellarer-draft-notice';
  note.innerHTML = '<strong>Cyril’s draft</strong><span>Review and adjust this entry before recording it.</span>';
  if (draft?.vendorSource === 'history') {
    const hint = document.createElement('span');
    hint.textContent = 'Vendor suggested from prior Ledger entries; verify it against the receipt.';
    note.append(hint);
  }
  if (draft?.vendorSource === 'unknown') {
    const hint = document.createElement('span');
    hint.textContent = 'Vendor could not be confirmed; check it before saving.';
    note.append(hint);
  }
  $('#modalFields').prepend(note);
}

function openCellarerDraft(draft) {
  if (!draft) return;
  if (draft.kind === 'task') {
    openModal('task', null, draft.recordId);
    [
      ['title', draft.title], ['description', draft.description], ['recordId', draft.recordId],
      ['personId', draft.personId], ['availableFrom', draft.startDate], ['dueDate', draft.dueDate],
      ['priority', draft.priority], ['recurrenceFrequency', draft.recurrenceFrequency],
      ['recurrenceInterval', draft.recurrenceInterval], ['recurrenceMode', draft.recurrenceMode],
      ['choreWindowId', draft.choreWindowId], ['yieldType', draft.yieldType]
    ].forEach(([name, value]) => setModalDraftValue(name, value));
  }
  if (draft.kind === 'yield') {
    openModal('yield', null, draft.recordId, draft.yieldType);
    [
      ['recordId', draft.recordId], ['quantity', draft.quantity], ['unit', draft.unit],
      ['unusableQuantity', draft.unusableQuantity], ['session', draft.session],
      ['occurredAt', draft.occurredAt], ['details', draft.description], ['product', draft.title]
    ].forEach(([name, value]) => setModalDraftValue(name, value));
  }
  if (draft.kind === 'ledger') {
    openModal('ledger', null, draft.recordId);
    [
      ['description', draft.title], ['amount', draft.amount], ['date', draft.date],
      ['type', draft.ledgerType], ['recordId', draft.recordId], ['vendorOrSource', draft.vendorOrSource],
      ['category', draft.category]
    ].forEach(([name, value]) => setModalDraftValue(name, value));
    if (draft.allocations?.length) window.RegulaRusticaLedgerAllocations?.applyDraft(draft.allocations);
  }
  if (draft.kind === 'journal_note') {
    pendingDocumentFiles = [];
    openModal('document', null, draft.recordId);
    setModalDraftValue('title', draft.title);
    setModalDraftValue('body', draft.body || draft.description);
  }
  if (draft.kind === 'record_event') {
    openModal('event', null, draft.recordId);
    const eventSelect = $('#modalFields [name="eventType"]');
    const requested = draft.recordEventType || draft.title;
    setModalDraftValue('eventType', [...eventSelect.options].some(option => option.value === requested) ? requested : 'Other');
    setModalDraftValue('date', draft.date);
    setModalDraftValue('value', draft.eventValue);
    setModalDraftValue('unit', draft.eventUnit);
    setModalDraftValue('details', draft.description || draft.body || requested);
  }
  if (draft.kind === 'calendar_event') {
    openModal('calendar', null, draft.recordId, '', draft.startDate);
    [
      ['title', draft.title], ['startDate', draft.startDate], ['endDate', draft.endDate || draft.startDate],
      ['allDay', draft.allDay], ['startTime', draft.startTime], ['endTime', draft.endTime],
      ['recurrenceFrequency', draft.recurrenceFrequency], ['recurrenceInterval', draft.recurrenceInterval],
      ['recurrenceUntil', draft.recurrenceUntil], ['location', draft.location],
      ['notes', draft.description || draft.body], ['recordId', draft.recordId]
    ].forEach(([name, value]) => setModalDraftValue(name, value));
  }
  markCellarerDraft(draft);
}

function recordIdentityFromForm(type, form) {
  if (type === 'Animal') return { managedAs: form.managedAs, species: form.species, breed: form.breed, purpose: form.purpose, sex: form.sex, birthDate: form.birthDate, identifier: form.identifier, quantity: form.quantity ? Number(form.quantity) : '', acquisitionDate: form.acquisitionDate, plannedEndDate: form.plannedEndDate, averageWeight: form.averageWeight };
  if (type === 'Land') return { landType: form.landType, size: form.size };
  if (type === 'Equipment') return { equipmentType: form.equipmentType, make: form.make, model: form.model, serialNumber: form.serialNumber, purchaseDate: form.purchaseDate };
  if (type === 'Structure') return { structureType: form.structureType, location: form.structureLocation };
  return { workType: form.workType, startDate: form.startDate, targetDate: form.targetDate, linkedRecordId: form.linkedRecordId || '' };
}

function recordStewardshipFromForm(type, form) {
  const withResponsible = stewardship => ({ ...stewardship, responsiblePersonId: form.rrResponsiblePerson || '' });
  if (type === 'Animal') return withResponsible({ location: form.location, stage: form.stage });
  if (type === 'Land') return { currentUse: form.currentUse, currentOccupants: form.currentOccupants, rotationStage: form.rotationStage };
  if (type === 'Equipment') return withResponsible({ location: form.location, serviceInterval: form.serviceInterval });
  if (type === 'Structure') return withResponsible({ currentUse: form.currentUse, condition: form.condition });
  return withResponsible({ stage: form.stage, blockedBy: form.blockedBy });
}

$('#modalForm').addEventListener('submit', async event => {
  event.preventDefault();
  const modalForm = $('#modalForm');
  if (modalForm.dataset.saving === 'true') return;
  modalForm.dataset.saving = 'true';
  clearModalSaveError();
  const submitButton = $('#modalSubmit');
  const restoreSubmitFocus = document.activeElement === submitButton;
  // Release native focus before disabling the active control. WebKit can retain
  // a disabled button as its focus target and then stop traversing on Tab.
  if (restoreSubmitFocus) submitButton.blur();
  $('#modalSubmit').disabled = true;
  $('#modalClose').disabled = true;
  $('#modalCancel').disabled = true;
  try {
  const form = Object.fromEntries(new FormData(event.target));

  if (modalMode === 'reopen-task') {
    await reopenTaskFromModal();
    return;
  }

  if (modalMode === 'chore-window') {
    const error = $('#choreWindowError');
    const name = form.name?.trim() || '';
    const startTime = form.startTime || '';
    const endTime = form.endTime || '';
    error.classList.add('hidden');
    if (!name) {
      error.textContent = 'Enter a name for this Chore Window.';
      error.classList.remove('hidden');
      return;
    }
    const timeValidation = window.RegulaRusticaTasks.validateWindowTimes(startTime, endTime);
    if (!timeValidation.valid) {
      error.textContent = timeValidation.message;
      error.classList.remove('hidden');
      return;
    }
    const existing = data.choreWindows.find(item => item.id === editId);
    if (existing) Object.assign(existing, { name, startTime, endTime, updatedAt: nowIso() });
    else {
      const nextOrder = Math.max(0, ...data.choreWindows.map(item => Number(item.displayOrder || 0))) + 10;
      data.choreWindows.push(window.RegulaRusticaTasks.normalizeWindow({ id: uid(), name, startTime, endTime, displayOrder: nextOrder, enabled: true, createdAt: nowIso() }));
      editId = data.choreWindows.at(-1).id;
    }
    await saveData();
    $('#modal').close();
    return;
  }

  if (modalMode === 'task') {
    if (!form.title.trim()) return;
    if (form.availableFrom && form.dueDate && form.dueDate < form.availableFrom) {
      alert('The due date cannot be before the available date.');
      return;
    }
    const existing = data.tasks.find(task => task.id === editId);
    const recurrenceRule = window.RegulaRusticaHousekeeping.normalizeRecurrenceRule({
      ...(existing?.recurrenceRule || {}),
      frequency: form.recurrenceFrequency,
      mode: form.recurrenceMode,
      interval: form.recurrenceInterval
    });
    const linkedRecord=recordById(form.recordId);
    const yieldType=form.yieldType||null;
    if (form.recordId && (!linkedRecord || linkedRecord.deletedAt || (INACTIVE_RECORD_STATUSES.has(linkedRecord.status) && form.recordId !== existing?.recordId))) {
      alert('Choose an active Record for new Task work.'); return;
    }
    if (yieldType && !window.RegulaRusticaTasks.eligibleYieldTypes(linkedRecord).includes(yieldType)) {
      alert('That Yield type is not available for the linked Record.'); return;
    }
    const values = { title: form.title.trim(), description: form.description.trim(), availableFrom: form.availableFrom || '', dueDate: form.dueDate || '', priority: form.priority || 'normal', recordId: form.recordId || null, recurrenceRule, choreWindowId:form.choreWindowId||null, yieldType };
    let taskId;
    if (existing) {
      Object.assign(existing, values, { updatedAt: nowIso() });
      taskId = existing.id;
    } else {
      const created = { id: uid(), ...values, completed: false, status: 'open', createdAt: nowIso(), updatedAt: nowIso(), completedAt: null, deletedAt: null };
      data.tasks.push(created);
      taskId = created.id;
      editId = created.id;
    }
    setTaskAssignee(taskId, form.personId || '');
  }
  if (modalMode === 'note') {
    if (!form.text.trim()) return;
    const existing = data.notes.find(item => item.id === editId);
    if (existing) Object.assign(existing, { text: form.text.trim(), updatedAt: nowIso() });
    else {
      const created = { id: uid(), recordId: contextRecordId, text: form.text.trim(), createdAt: nowIso(), updatedAt: nowIso() };
      data.notes.unshift(created);
      editId = created.id;
    }
  }
  if (modalMode === 'document') {
    const files = [...pendingDocumentFiles];
    if (!form.title?.trim() && !form.body?.trim() && !files.length) {
      alert('Add a note or choose at least one attachment.');
      return;
    }
    const existing = data.documents.find(item => item.id === editId);
    const documentEntry = normalizeDocument({ id: editId || uid(), recordId: contextRecordId, title: form.title?.trim(), body: form.body?.trim(), createdAt: existing?.createdAt || nowIso(), updatedAt: nowIso() });
    editId = documentEntry.id;
    const stored = new Map();
    const wanted = new Map();
    try {
      $('#modalSubmit').disabled = true;
      for (const file of files) {
        window.RegulaRusticaDocuments.validateFile(file);
        let key = pendingDocumentFileKeys.get(file);
        if (!key) {
          const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
          key = JSON.stringify([file.name, file.type, Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')]);
          pendingDocumentFileKeys.set(file, key);
        }
        const retained = pendingDocumentAttachments.get(key) || stored.get(key);
        if (retained) { wanted.set(key, retained); continue; }
        const attachmentId = uid();
        const attachment = await window.RegulaRusticaDocuments.saveLocal(file, { attachmentId, recordId: contextRecordId });
        const metadata = normalizeAttachment({ ...attachment, documentId: documentEntry.id });
        stored.set(key, metadata);
        wanted.set(key, metadata);
      }
    } catch (error) {
      console.warn('Document attachments could not finish saving.', error);
      try { await window.RegulaRusticaDocuments.removeLocal([...stored.values()].map(attachment => attachment.id)); } catch (cleanupError) { console.warn('Local attachment cleanup failed.', cleanupError); }
      showModalSaveError('Attachments could not finish saving on this device.');
      return;
    }
    stored.forEach((attachment, key) => pendingDocumentAttachments.set(key, attachment));
    const retainedDocument = data.documents.find(item => item.id === documentEntry.id);
    if (retainedDocument) Object.assign(retainedDocument, documentEntry);
    else data.documents.unshift(documentEntry);
    const draftIds = new Set([...pendingDocumentAttachments.values()].map(attachment => attachment.id));
    const wantedIds = new Set([...wanted.values()].map(attachment => attachment.id));
    data.attachments = data.attachments.filter(attachment => !draftIds.has(attachment.id) || wantedIds.has(attachment.id));
    for (const attachment of wanted.values()) {
      if (!data.attachments.some(item => item.id === attachment.id)) data.attachments.push(attachment);
    }
  }
  if (modalMode === 'event') {
    const record = recordById(contextRecordId);
    if (!record || record.deletedAt || !eventChoices(record).includes(form.eventType)) {
      alert('Choose an event type available for this Record.');
      return;
    }
    if (form.eventType === 'Other' && !form.details.trim()) {
      alert('Please describe what happened.');
      return;
    }
    const existing = data.events.find(item => item.id === editId);
    const values = { eventType: form.eventType, details: form.details.trim(), date: form.date, value: form.value, unit: form.unit };
    if (existing) Object.assign(existing, values, { updatedAt: nowIso() });
    else {
      addEvent(contextRecordId, form.eventType, values.details, values);
      editId = data.events[0].id;
    }
    if (eventDraftRecordState?.appliedAt && record?.status === 'Completed' && record.updatedAt === eventDraftRecordState.appliedAt) {
      Object.assign(record, { status: eventDraftRecordState.status, updatedAt: eventDraftRecordState.updatedAt });
      eventDraftRecordState.appliedAt = null;
    }
    if (record?.type === 'Work' && form.eventType === 'Completed') {
      eventDraftRecordState = { status: record.status, updatedAt: record.updatedAt, appliedAt: null };
      record.status = 'Completed';
      record.updatedAt = nowIso();
      eventDraftRecordState.appliedAt = record.updatedAt;
    }
  }
  if (modalMode === 'calendar') {
    if (!form.title.trim()) return;
    if (form.endDate < form.startDate || (form.endDate === form.startDate && form.startTime && form.endTime && form.endTime < form.startTime)) {
      alert('The event end cannot be before its start.');
      return;
    }
    if (form.recurrenceUntil && form.recurrenceUntil < form.startDate) {
      alert('The repeat-until date cannot be before the event starts.');
      return;
    }
    const existing = data.calendarEvents.find(item => item.id === editId);
    const recurrenceRule = window.RegulaRusticaHousekeeping.normalizeCalendarRecurrenceRule({
      frequency: form.recurrenceFrequency,
      interval: form.recurrenceInterval,
      until: form.recurrenceUntil
    });
    const values = {
      title: form.title.trim(), startDate: form.startDate, endDate: form.endDate,
      allDay: form.allDay === 'true', startTime: form.startTime || '', endTime: form.endTime || '',
      location: form.location.trim(), notes: form.notes.trim(), recordId: form.recordId || null, recurrenceRule
    };
    if (existing) Object.assign(existing, values, { updatedAt: nowIso() });
    else {
      const created = normalizeCalendarEvent({ id: uid(), ...values, createdAt: nowIso() });
      data.calendarEvents.push(created);
      editId = created.id;
    }
  }
  if (modalMode === 'yield') {
    const quantity = Number(form.quantity);
    const unusableQuantity = Number(form.unusableQuantity || 0);
    if (!form.recordId || !Number.isFinite(quantity) || quantity <= 0 || unusableQuantity < 0 || unusableQuantity > quantity) {
      alert('Choose a Record and enter a positive quantity. Unusable Yield cannot exceed the total.');
      return;
    }
    const existing = data.yieldEntries.find(item => item.id === editId);
    const yieldRecord = recordById(form.recordId);
    const yieldConfig = window.RegulaRusticaTasks.YIELD_TYPES[form.yieldType];
    if (!yieldRecord || yieldRecord.deletedAt || !yieldConfig || !window.RegulaRusticaTasks.eligibleYieldTypes(yieldRecord).includes(form.yieldType)
      || (INACTIVE_RECORD_STATUSES.has(yieldRecord.status) && form.recordId !== existing?.recordId)) {
      alert('Choose an eligible active Record for this Yield type.'); return;
    }
    if (!yieldConfig.units.includes(form.unit)) { alert('Choose a valid unit for this Yield type.'); return; }
    if (window.RegulaRusticaTasks.YIELD_TYPES[form.yieldType]?.productRequired && !form.product?.trim()) { alert('Enter the crop or product harvested.'); return; }
    const values = {
      recordId: form.recordId, type: form.yieldType, occurredAt: new Date(form.occurredAt).toISOString(),
      session: form.session, quantity, unit: form.unit, unusableQuantity, details: form.details.trim(), product:form.product?.trim()||'',
      taskId: existing?.taskId || yieldCompletionTaskId || null
    };
    const launchedTask = yieldCompletionTaskId ? data.tasks.find(task => task.id === yieldCompletionTaskId) : null;
    if (yieldCompletionTaskId && (!launchedTask || launchedTask.deletedAt)) {
      alert('This Task was removed or replaced. Close this dialog and select the Task again.');
      return;
    }
    // Sync can complete the Task while this form is open. That does not change
    // the Record/type/date relationship of the missing Yield being recorded.
    if (launchedTask && !window.RegulaRusticaHousekeeping.yieldMatchesTaskContext(launchedTask, values)) {
      alert('The Record, Yield type, and date must match the Task.');
      return;
    }
    if (!existing && launchedTask?.completed && window.RegulaRusticaHousekeeping.linkedYieldsForTask(data.yieldEntries, launchedTask.id).length) {
      alert('Yield has already been recorded for this Task. Close this dialog and edit the saved Yield, or reopen the Task to correct it.');
      return;
    }
    const matchedTask = !existing && !values.taskId ? chooseMatchingYieldTask(values) : data.tasks.find(task => task.id === values.taskId);
    if (matchedTask) values.taskId = matchedTask.id;
    if (existing) Object.assign(existing, values, { updatedAt: nowIso() });
    else {
      const created = normalizeYieldEntry({ id: uid(), ...values, createdAt: nowIso() });
      data.yieldEntries.unshift(created);
      editId = created.id;
    }
    if (matchedTask) completeTask(matchedTask);
  }
  if (modalMode === 'ledger') {
    if (!form.description.trim()) return;
    const existing = data.ledger.find(entry => entry.id === editId);
    const values = { type: form.type, date: form.date, amount: Number(form.amount || 0), description: form.description.trim(), recordId: form.recordId || null, vendorOrSource: form.vendorOrSource?.trim() || '', category: form.category?.trim() || '' };
    if (existing) Object.assign(existing, values, { updatedAt: nowIso() });
    else {
      const created = { id: uid(), ...values, createdAt: nowIso(), updatedAt: nowIso(), deletedAt: null };
      data.ledger.unshift(created);
      // Keep the draft identity if persistence fails, so pressing Save again
      // updates the retained draft rather than creating a duplicate entry.
      editId = created.id;
    }
  }
  if (modalMode === 'record') {
    if (!form.name.trim()) return;
    const existing = data.records.find(record => record.id === editId);
    const timestamp = nowIso();
    const values = {
      type: form.type,
      name: form.name.trim(),
      status: form.status,
      identity: recordIdentityFromForm(form.type, form),
      stewardship: recordStewardshipFromForm(form.type, form),
      updatedAt: timestamp
    };
    if (existing) {
      const previousStatus = existing.status;
      Object.assign(existing, values, { updatedAt: nowIso() });
      if (previousStatus !== existing.status) {
        addEvent(existing.id, 'Status changed', `${previousStatus} → ${existing.status}`);
        if (!INACTIVE_RECORD_STATUSES.has(previousStatus) && INACTIVE_RECORD_STATUSES.has(existing.status)) {
          window.RegulaRusticaTasks.disableRecordRecurringTasks(data.tasks, existing.id, timestamp);
        }
      }
    } else {
      const created = { id: uid(), ...values, createdAt: timestamp };
      data.records.push(created);
      editId = created.id;
      addEvent(created.id, 'Record created', `${created.type} record created`);
    }
  }

  await saveData();
  if (modalMode === 'document') {
    const retainedIds = new Set(data.attachments.map(attachment => attachment.id));
    const unused = [...pendingDocumentAttachments.values()].filter(attachment => !retainedIds.has(attachment.id)).map(attachment => attachment.id);
    try { await window.RegulaRusticaDocuments.removeLocal(unused); }
    catch (error) { console.warn('Unused draft attachment cleanup failed.', error); }
    pendingDocumentFiles = [];
    pendingDocumentAttachments.clear();
  }
  if (modalMode === 'yield' && yieldCompletionTaskId) {
    const task = data.tasks.find(item => item.id === yieldCompletionTaskId);
    const date = window.RegulaRusticaHousekeeping.taskWorkDate(task);
    showTaskActionStatus(`Yield saved for ${task.title}${date ? ` (${formatDate(date)})` : ''}. Task complete. Saved on this device.`);
  }
  $('#modal').close();
  } catch (error) {
    console.warn('The form could not be saved.', error);
    showModalSaveError();
  } finally {
    modalForm.dataset.saving = 'false';
    $('#modalSubmit').disabled = false;
    $('#modalClose').disabled = false;
    $('#modalCancel').disabled = false;
    if (restoreSubmitFocus && $('#modal').open
      && (document.activeElement === document.body || document.activeElement === submitButton)) {
      submitButton.focus();
    }
  }
});

$$('.nav button').forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));
$('#globalAddTask').addEventListener('click', () => openModal('task'));
$('#tasksAddTask').addEventListener('click', () => openModal('task'));
$('#addRecord').addEventListener('click', () => openModal('record'));
$('#addLedger').addEventListener('click', () => openModal('ledger'));
$('#addCalendarEvent').addEventListener('click', () => openModal('calendar', null, null, '', calendarDateKey(calendarMonth)));
[
  ['addMilkYield', 'milk'],
  ['addEggYield', 'eggs'],
  ['addMeatYield', 'meat'],
  ['addHarvestYield', 'harvest'],
  ['addForageYield', 'forage']
].forEach(([id, type]) => {
  const button = $(`#${id}`);
  button?.insertAdjacentHTML('afterbegin', `<span class="yield-menu-mark" aria-hidden="true">${yieldIconSvg(type)}</span>`);
  button?.addEventListener('click', () => {
    $('#yieldAdd').open = false;
    openModal('yield', null, null, type);
  });
});
$('#addChoreWindow').addEventListener('click', () => openModal('chore-window'));
$('#recordSectionAddTask').addEventListener('click', () => openModal('task', null, currentRecordId));
$('#recordSectionAddLedger').addEventListener('click', () => openModal('ledger', null, currentRecordId));
$('#recordEdit').addEventListener('click', () => openModal('record', currentRecordId));
const closeJournalAdd = () => { $('#journalAdd').open = false; };
const openDocumentFromFiles = files => {
  const selected = [...files];
  if (!selected.length) return;
  pendingDocumentFiles = selected;
  closeJournalAdd();
  openModal('document', null, currentRecordId);
};
$('#journalAddEvent').addEventListener('click', () => { closeJournalAdd(); openModal('event', null, currentRecordId); });
$('#journalAddNote').addEventListener('click', () => { pendingDocumentFiles = []; closeJournalAdd(); openModal('document', null, currentRecordId); });
$('#journalTakePhoto').addEventListener('click', () => { $('#journalCameraInput').value = ''; $('#journalCameraInput').click(); });
$('#journalChoosePhoto').addEventListener('click', () => { $('#journalPhotoInput').value = ''; $('#journalPhotoInput').click(); });
$('#journalAddFile').addEventListener('click', () => { $('#journalFileInput').value = ''; $('#journalFileInput').click(); });
$('#journalCameraInput').addEventListener('change', event => openDocumentFromFiles(event.target.files));
$('#journalPhotoInput').addEventListener('change', event => openDocumentFromFiles(event.target.files));
$('#journalFileInput').addEventListener('change', event => openDocumentFromFiles(event.target.files));
$$('[data-journal-filter]').forEach(button => button.addEventListener('click', () => {
  journalFilter = button.dataset.journalFilter;
  $$('[data-journal-filter]').forEach(item => {
    const active = item === button;
    item.classList.toggle('active', active);
    item.setAttribute('aria-pressed', String(active));
  });
  const record = recordById(currentRecordId);
  if (record) renderJournal(record);
}));
const updateProfileCropPreview = () => window.RegulaRusticaJournal.applyProfileCrop($('#profileCropImage'), profileCropDraft);
$('#profileCropZoom').addEventListener('input', event => {
  profileCropDraft = normalizeProfileCrop({ ...profileCropDraft, zoom: event.target.value });
  updateProfileCropPreview();
});
let profileCropDrag = null;
$('#profileCropPreview').addEventListener('pointerdown', event => {
  profileCropDrag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, crop: { ...profileCropDraft } };
  event.currentTarget.setPointerCapture(event.pointerId);
});
$('#profileCropPreview').addEventListener('pointermove', event => {
  if (!profileCropDrag || profileCropDrag.pointerId !== event.pointerId) return;
  const bounds = event.currentTarget.getBoundingClientRect();
  profileCropDraft = normalizeProfileCrop({
    ...profileCropDraft,
    x: profileCropDrag.crop.x - ((event.clientX - profileCropDrag.x) / bounds.width) * 100,
    y: profileCropDrag.crop.y - ((event.clientY - profileCropDrag.y) / bounds.height) * 100
  });
  updateProfileCropPreview();
});
const endProfileCropDrag = event => {
  if (profileCropDrag?.pointerId === event.pointerId) profileCropDrag = null;
};
$('#profileCropPreview').addEventListener('pointerup', endProfileCropDrag);
$('#profileCropPreview').addEventListener('pointercancel', endProfileCropDrag);
const closeProfileCrop = () => { profileCropAttachmentId = null; profileCropDrag = null; $('#profileCropDialog').close(); };
$('#profileCropClose').addEventListener('click', closeProfileCrop);
$('#profileCropCancel').addEventListener('click', closeProfileCrop);
$('#profileCropForm').addEventListener('submit', event => {
  event.preventDefault();
  const record = recordById(currentRecordId);
  const attachment = data.attachments.find(item => item.id === profileCropAttachmentId && !item.deletedAt && item.recordId === record?.id && item.mimeType.startsWith('image/'));
  if (!record || !attachment) return closeProfileCrop();
  record.profilePhotoAttachmentId = attachment.id;
  record.profilePhotoCrop = normalizeProfileCrop(profileCropDraft);
  record.updatedAt = nowIso();
  closeProfileCrop();
  saveData();
});
$('.record-section-nav').addEventListener('click', event => {
  const button = event.target.closest('button[data-record-section]');
  if (!button) return;
  activateRecordSection(button.dataset.recordSection);
});
$('#recordView').addEventListener('click', event => {
  const jump = event.target.closest('[data-record-jump]');
  if (!jump) return;
  activateRecordSection(jump.dataset.recordJump, { scroll: true });
});
$('#backToList').addEventListener('click', () => showView(priorView));
$('#todayAvailableShowAll').addEventListener('click', () => {
  todayAvailableExpanded = !todayAvailableExpanded;
  renderToday();
});
const cancelModal = () => {
  if ($('#modalForm').dataset.saving === 'true') return;
  pendingDocumentFiles = []; $('#modal').close();
};
$('#modal').addEventListener('cancel', event => {
  if ($('#modalForm').dataset.saving === 'true') event.preventDefault();
});
$('#taskActionDismiss').addEventListener('click', () => showTaskActionStatus(''));
$('#modalClose').addEventListener('click', cancelModal);
$('#modalCancel').addEventListener('click', cancelModal);
$('#modalCompleteWithoutYield').addEventListener('click', async () => {
  if ($('#modalForm').dataset.saving === 'true') return;
  clearModalSaveError();
  if (modalMode === 'reopen-task') {
    try { await reopenTaskFromModal(true); }
    catch (error) { console.warn('The Task could not be reopened.', error); showModalSaveError(); }
    return;
  }
  const task = data.tasks.find(item => item.id === yieldCompletionTaskId);
  if (task) {
    completeTask(task);
    try { await saveData(); }
    catch (error) { console.warn('The Task could not be saved.', error); showModalSaveError(); return; }
  }
  $('#modal').close();
});
$('#modalDelete').addEventListener('click', () => {
  if ($('#modalForm').dataset.saving === 'true') return;
  if (modalMode === 'calendar' && editId && confirm('Delete this calendar event?')) {
    const calendarEvent = data.calendarEvents.find(item => item.id === editId);
    if (calendarEvent) {
      calendarEvent.deletedAt = nowIso();
      calendarEvent.updatedAt = calendarEvent.deletedAt;
      saveData();
    }
    $('#modal').close();
  }
  if (modalMode === 'yield' && editId && confirm('Delete this yield entry?')) {
    const entry = data.yieldEntries.find(item => item.id === editId);
    if (entry) {
      entry.deletedAt = nowIso();
      entry.updatedAt = entry.deletedAt;
      saveData();
    }
    $('#modal').close();
  }
});
$$('.tabs-mini button').forEach(button => button.addEventListener('click', () => {
  $$('.tabs-mini button').forEach(item => item.classList.remove('active'));
  $$('.record-panel').forEach(panel => panel.classList.remove('active'));
  button.classList.add('active');
  $(`#panel${button.dataset.panel.charAt(0).toUpperCase()}${button.dataset.panel.slice(1)}`).classList.add('active');
}));
['taskRecordFilter', 'taskAssigneeFilter', 'taskSort'].forEach(id => $(`#${id}`).addEventListener('change', renderTasks));
$$('[name="taskStatusFilter"], [name="taskTimingFilter"]').forEach(input => input.addEventListener('change', renderTasks));
$$('[name="recordTypeFilter"]').forEach(input => input.addEventListener('change', renderRecords));
['recordStatusFilter', 'recordSort'].forEach(id => $(`#${id}`).addEventListener('change', renderRecords));
$$('[name="yieldTypeFilter"], [name="yieldDateFilter"]').forEach(input => input.addEventListener('change', renderYield));
$$('[name="ledgerTypeFilter"], [name="ledgerDateFilter"]').forEach(input => input.addEventListener('change', renderLedger));
$$('[data-settings-category]').forEach(button => button.addEventListener('click', () => showSettingsSection(button.dataset.settingsCategory)));
function closeAccountCloudDialogs() {
  $$('.account-cloud-dialog[open]').forEach(dialog => dialog.close());
}
$$('[data-account-cloud-open]').forEach(button => button.addEventListener('click', () => {
  const dialog = document.getElementById(button.dataset.accountCloudOpen);
  if (!dialog || dialog.open) return;
  closeAccountCloudDialogs();
  dialog.showModal();
  if (button.id === 'cloudUnconfiguredBackups') {
    dialog.addEventListener('close', () => {
      if (settingsSection !== 'cloud' || !$('#settingCloud').getClientRects().length || $('.account-cloud-dialog[open]')) return;
      $('#accountCloudAccountDetails').showModal();
      button.focus({ preventScroll: true });
    }, { once: true });
  }
}));
$$('[data-account-cloud-close]').forEach(button => button.addEventListener('click', () => button.closest('dialog')?.close()));
$$('[data-settings-view]').forEach(button => button.addEventListener('click', () => $(`.nav button[data-view="${button.dataset.settingsView}"]`)?.click()));
$$('.settings-back').forEach(button => button.addEventListener('click', () => showSettingsSection('home')));
if (window.matchMedia('(max-width: 520px)').matches) $('#taskAdvancedFilters').removeAttribute('open');
['#calendarShowTasks', '#calendarShowEvents', '#calendarShowCompleted']
  .forEach(selector => $(selector).addEventListener('change', renderCalendar));
$$('[name="calendarView"]').forEach(input => input.addEventListener('change', () => { calendarView = input.value; renderCalendar(); }));
$('#calendarPrevious').addEventListener('click', () => { const amount = calendarView === 'month' ? -1 : calendarView === 'week' ? -7 : -1; calendarMonth = calendarView === 'month' ? new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + amount, 1) : new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), calendarMonth.getDate() + amount); renderCalendar(); });
$('#calendarNext').addEventListener('click', () => { const amount = calendarView === 'month' ? 1 : calendarView === 'week' ? 7 : 1; calendarMonth = calendarView === 'month' ? new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + amount, 1) : new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), calendarMonth.getDate() + amount); renderCalendar(); });
$('#calendarToday').addEventListener('click', () => { calendarMonth = new Date(); renderCalendar(); });
$$('.section-info').forEach(info => info.addEventListener('toggle', () => {
  if (info.open) $$('.section-info[open]').filter(item => item !== info).forEach(item => { item.open = false; });
}));
document.addEventListener('pointerdown', event => {
  $$('.section-info[open]').filter(info => !info.contains(event.target)).forEach(info => { info.open = false; });
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') $$('.section-info[open]').forEach(info => { info.open = false; info.querySelector('summary')?.focus(); });
});
$('#homesteadLogoInput').addEventListener('change', event => {
  pendingHomesteadLogoFile = event.target.files[0] || null;
  removeHomesteadLogoRequested = false;
  homesteadLogoCropDraft = normalizeProfileCrop();
  if (homesteadLogoPreviewUrl) URL.revokeObjectURL(homesteadLogoPreviewUrl);
  homesteadLogoPreviewUrl = pendingHomesteadLogoFile ? URL.createObjectURL(pendingHomesteadLogoFile) : '';
  renderHomesteadIdentity();
});
$('#removeHomesteadLogo').addEventListener('click', () => {
  pendingHomesteadLogoFile = null;
  removeHomesteadLogoRequested = true;
  homesteadLogoCropDraft = normalizeProfileCrop();
  if (homesteadLogoPreviewUrl) URL.revokeObjectURL(homesteadLogoPreviewUrl);
  homesteadLogoPreviewUrl = '';
  $('#homesteadLogoInput').value = '';
  renderHomesteadIdentity();
});
const updateHomesteadLogoCropPreview = () => window.RegulaRusticaJournal.applyProfileCrop($('#homesteadLogoPreview'), homesteadLogoCropDraft);
$('#homesteadLogoZoom').addEventListener('input', event => {
  homesteadLogoCropDraft = normalizeProfileCrop({ ...homesteadLogoCropDraft, zoom: event.target.value });
  updateHomesteadLogoCropPreview();
});
let homesteadLogoCropDrag = null;
$('#homesteadLogoCropPreview').addEventListener('pointerdown', event => {
  if ($('#homesteadLogoPreview').hidden || $('#homesteadLogoZoom').disabled) return;
  homesteadLogoCropDrag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, crop: { ...homesteadLogoCropDraft } };
  event.currentTarget.setPointerCapture(event.pointerId);
});
$('#homesteadLogoCropPreview').addEventListener('pointermove', event => {
  if ($('#homesteadLogoZoom').disabled || !homesteadLogoCropDrag || homesteadLogoCropDrag.pointerId !== event.pointerId) return;
  const bounds = event.currentTarget.getBoundingClientRect();
  homesteadLogoCropDraft = normalizeProfileCrop({
    ...homesteadLogoCropDraft,
    x: homesteadLogoCropDrag.crop.x - ((event.clientX - homesteadLogoCropDrag.x) / bounds.width) * 100,
    y: homesteadLogoCropDrag.crop.y - ((event.clientY - homesteadLogoCropDrag.y) / bounds.height) * 100
  });
  updateHomesteadLogoCropPreview();
});
const endHomesteadLogoCropDrag = event => {
  if (homesteadLogoCropDrag?.pointerId === event.pointerId) homesteadLogoCropDrag = null;
};
$('#homesteadLogoCropPreview').addEventListener('pointerup', endHomesteadLogoCropDrag);
$('#homesteadLogoCropPreview').addEventListener('pointercancel', endHomesteadLogoCropDrag);
$('#homesteadForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (identitySaveInProgress) return;
  const status = $('#homesteadIdentityStatus');
  const context = window.REGULA_RUSTICA_CLOUD_CONTEXT;
  const pending = normalizeIdentityPending(data.settings.identityPending);
  const targetId = context?.homesteadId || pending.activeHomesteadId;
  const oldLogo = normalizeHomesteadLogo(data.settings.homesteadLogo);
  const next = normalizeSavedIdentity({
    homesteadName: $('#homesteadName').value.trim() || 'My Homestead',
    homesteadMotto: $('#homesteadMotto').value.trim(),
    homesteadLocation: $('#homesteadLocation').value.trim(),
    homesteadLogo: removeHomesteadLogoRequested ? null : oldLogo,
    homesteadLogoCrop: homesteadLogoCropDraft
  });
  identitySaveInProgress = true;
  setIdentityControlAccess(context);
  status.textContent = 'Saving Homestead identity…';
  status.classList.remove('error');
  let savedLocally = false;
  let sharedSaved = false;
  const withPending = identity => ({ ...data.settings, ...identity,
    ...(targetId ? { identityPending: { ...normalizeIdentityPending(data.settings.identityPending), activeHomesteadId: targetId,
      homesteads: { ...normalizeIdentityPending(data.settings.identityPending).homesteads, [targetId]: { identity, savedAt: nowIso() } } } } : {})
  });
  try {
    if (context?.homesteadId && !context.canManageHomestead) throw new Error('Only a Steward can change shared Homestead identity.');
    if (pendingHomesteadLogoFile) {
      if (preparedHomesteadLogo?.file !== pendingHomesteadLogoFile) {
        preparedHomesteadLogo = { file: pendingHomesteadLogoFile,
          logo: await window.RegulaRusticaDocuments.saveHomesteadLogo(pendingHomesteadLogoFile) };
      }
      next.homesteadLogo = preparedHomesteadLogo.logo;
    }
    await persistIdentitySettings(withPending(next), 'homestead-identity');
    savedLocally = true;
    resetIdentityLogoDraft();
    renderHomesteadIdentity();
    renderIdentityPending(context);
    if (context?.homesteadId && identityPremium(context) && navigator.onLine) {
      if (!identityAccessStillMatches(context)) throw new Error('Account, role, or Homestead changed. Retry after reviewing the current account.');
      if (next.homesteadLogo && !next.homesteadLogo.storagePath) {
        next.homesteadLogo = await window.RegulaRusticaDocuments.uploadHomesteadLogo(next.homesteadLogo, { beforeUpload: actual => {
          if (!identityAccessStillMatches(context) || actual.homesteadId !== context.homesteadId
            || actual.session?.user?.id !== context.session?.user?.id) throw new Error('Account, role, or Homestead changed. Logo upload was stopped.');
        } });
        await persistIdentitySettings(withPending(next), 'homestead-identity-logo-upload');
      }
      if (!identityAccessStillMatches(context)) throw new Error('Account, role, or Homestead changed. The shared update was stopped.');
      const result = await context.client.from('homesteads').update({
        name: next.homesteadName, motto: next.homesteadMotto || null,
        location: next.homesteadLocation || null, logo_storage_path: next.homesteadLogo?.storagePath || null,
        logo_crop: next.homesteadLogoCrop
      }).eq('id', context.homesteadId).select('name,motto,location,logo_storage_path,logo_crop').single();
      if (result.error) throw result.error;
      const state = normalizeIdentityPending(data.settings.identityPending);
      delete state.homesteads[targetId];
      await persistIdentitySettings({ ...data.settings, ...next, identityPending: state }, 'homestead-identity-shared');
      sharedSaved = true;
      const current = window.REGULA_RUSTICA_CLOUD_CONTEXT;
      if (current?.homesteadId === context.homesteadId && current?.session?.user?.id === context.session?.user?.id) current.homesteadIdentity = result.data;
      renderIdentityPending(current);
    }
    // Do not remove a previous logo while a local pending edit may still need it.
    if (sharedSaved && oldLogo && oldLogo.id !== next.homesteadLogo?.id && identityAccessStillMatches(context)) {
      const retained = Object.values(normalizeIdentityPending(data.settings.identityPending).homesteads).some(entry => entry.identity.homesteadLogo?.id === oldLogo.id);
      if (!retained) {
        try { await window.RegulaRusticaDocuments.removeLocal([oldLogo.id]); }
        catch (error) { console.warn('Previous Homestead logo cleanup failed.', error); }
      }
    }
    if (sharedSaved) status.textContent = 'Shared Homestead identity saved.';
    else if (!targetId) status.textContent = 'Homestead identity saved on this device.';
  } catch (error) {
    console.warn('Homestead identity could not be fully saved.', error);
    status.textContent = savedLocally
      ? `Identity saved on this device; shared update is not confirmed. ${error.message || ''}`.trim()
      : `Identity could not be saved on this device. Keep your entered values and try again. ${error.message || ''}`.trim();
    status.classList.add('error');
  } finally {
    identitySaveInProgress = false;
    const current = window.REGULA_RUSTICA_CLOUD_CONTEXT;
    setIdentityControlAccess(current);
    if (identityContextDeferred) { identityContextDeferred = false; applyCloudHomesteadContext(current); }
  }
});
$('#discardPendingHomesteadIdentity').addEventListener('click', async () => {
  if (identitySaveInProgress) return;
  const context = window.REGULA_RUSTICA_CLOUD_CONTEXT;
  const state = normalizeIdentityPending(data.settings.identityPending);
  if (!context?.homesteadIdentity || !Object.hasOwn(state.homesteads, context.homesteadId)) return;
  if (!confirm('Discard the saved local identity edits for this Homestead and use its current shared identity? Shared data will not change.')) return;
  identitySaveInProgress = true;
  setIdentityControlAccess(context);
  try {
    delete state.homesteads[context.homesteadId];
    await persistIdentitySettings({ ...data.settings, ...cloudHomesteadIdentity(context.homesteadIdentity), identityPending: state }, 'homestead-identity-discard');
    resetIdentityLogoDraft();
    homesteadLogoCropDraft = normalizeProfileCrop(data.settings.homesteadLogoCrop);
    renderHomesteadIdentity();
    renderIdentityPending(context);
    $('#homesteadIdentityStatus').textContent = 'Saved local identity edits discarded. This device now uses the shared identity.';
  } catch (error) {
    $('#homesteadIdentityStatus').textContent = 'Local edits could not be discarded. They are still retained on this device.';
    $('#homesteadIdentityStatus').classList.add('error');
  } finally {
    identitySaveInProgress = false;
    setIdentityControlAccess(window.REGULA_RUSTICA_CLOUD_CONTEXT);
    if (identityContextDeferred) { identityContextDeferred = false; applyCloudHomesteadContext(window.REGULA_RUSTICA_CLOUD_CONTEXT); }
  }
});
$('#childForm').addEventListener('submit', event => {
  event.preventDefault();
  const displayName = $('#childName').value.trim();
  if (!displayName) return;
  data.people.push(normalizePerson({ id: uid(), personType: 'child', displayName, createdAt: nowIso() }));
  $('#childName').value = '';
  saveData();
});
$('#exportData').addEventListener('click', exportData);
$('#restoreBackup').addEventListener('click', () => { if (!restoreBusy && !pendingRestore) $('#importData').click(); });
$('#importData').addEventListener('change', event => selectRestore(event.target.files[0]));
$('#backupRestoreCancel').addEventListener('click', cancelRestore);
$('#backupRestoreConfirm').addEventListener('cancel', event => { event.preventDefault(); cancelRestore(); });
$('#backupRestoreReplace').addEventListener('click', confirmRestore);
$('#downloadBeforeRestore').hidden = !appStorage.getItem(IMPORT_BACKUP_KEY);
$('#downloadBeforeRestore').addEventListener('click', () => {
  try {
    const backup = JSON.parse(appStorage.getItem(IMPORT_BACKUP_KEY));
    if (!backup?.rawValue) throw new Error('No pre-restore copy is available on this device.');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([backup.rawValue], { type: 'application/json' }));
    link.download = 'regula-rustica-pre-restore.json';
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (error) { restoreStatus(`The pre-restore copy could not be downloaded. ${error.message}`); }
});
$('#resetData').addEventListener('click', () => {
  if (confirm('Reset all records to sample data? Download a backup first if needed.')) saveData(structuredClone(SEED_DATA));
});

if ('serviceWorker' in navigator) window.addEventListener('regula-rustica:app-ready', () => navigator.serviceWorker.register('service-worker.js').catch(error => console.warn('Offline support could not start.', error)), { once: true });
window.addEventListener('regula-rustica:cloud-context', () => {
  applyCloudHomesteadContext(window.REGULA_RUSTICA_CLOUD_CONTEXT);
  renderRecords();
  renderSettingsSummary();
  if (currentRecordId && $('#recordView').classList.contains('active')) renderRecord();
});
window.addEventListener('regula-rustica:sync-status', renderSettingsSummary);
window.addEventListener('regula-rustica:cloud-status', renderSettingsSummary);
for (const event of ['online', 'offline']) window.addEventListener(event, () => {
  if (!identitySaveInProgress) renderIdentityPending();
});

window.RegulaRustica = { normalizeData, migrateData, prepareImportedData, syncLocalAttachments, materializeRecurringTasks, openRecordEditor: type => openModal('record', null, null, type), cellarerContext, cellarerConsultContext, openCellarerDraft };
renderAll();
if (new URLSearchParams(location.search).get('view') === 'today') showView('today');
window.addEventListener('regula-rustica:app-ready', () => materializeRecurringTasks(), { once: true });
if (startupMigrationBefore) window.addEventListener('regula-rustica:app-ready', () => window.dispatchEvent(new CustomEvent('regula-rustica:data-saved', {
  detail: { before: startupMigrationBefore, after: structuredClone(persistedData), source: 'migration' }
})), { once: true });
