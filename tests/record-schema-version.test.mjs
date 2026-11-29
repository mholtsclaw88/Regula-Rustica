import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import tasks from '../task-foundation.js';

class MemoryStorage {
  constructor() { this.values = new Map(); }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  clear() { this.values.clear(); }
}

async function dataApi() {
  const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
  const dataFoundation = source.slice(0, source.indexOf('let data = loadData();'));
  const localStorage = new MemoryStorage();
  const context = {
    Blob,
    console,
    crypto: webcrypto,
    Date,
    Intl,
    localStorage,
    structuredClone,
    URL,
    window: {
      RegulaRusticaHousekeeping: {
        historicalYieldCandidate: () => null,
        normalizeRecurrenceRule: value => value || null,
        normalizeCalendarRecurrenceRule: value => value || null
      },
      RegulaRusticaTasks: {
        ...tasks,
        DEFAULT_WINDOWS: [],
        YIELD_TYPES: { milk: {}, eggs: {}, harvest: {}, hay_forage: {}, meat_harvest: {} },
        normalizeWindow: value => value
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(`${dataFoundation}\n;globalThis.__dataApi = { isSupportedData, loadData, normalizeData, prepareImportedData, storageKey: STORAGE_KEY };`, context);
  return { ...context.__dataApi, localStorage, window: context.window };
}

const record = (type, identity, stewardship = {}) => ({
  id: `${type.toLowerCase()}-one`,
  type,
  name: `${type} One`,
  status: 'Active',
  identity,
  stewardship,
  createdAt: '2026-08-19T12:00:00.000Z',
  updatedAt: '2026-08-19T12:00:00.000Z'
});

const currentData = records => ({
  schemaVersion: 10,
  settings: { homesteadName: 'Test Homestead' },
  records,
  tasks: [],
  people: [],
  assignments: [],
  events: [],
  notes: [],
  ledger: [],
  calendarEvents: [],
  yieldEntries: [],
  choreWindows: []
});

test('v10 Animal purposes survive normalize, persistence, and reload', async () => {
  for (const purpose of ['Dairy', 'Eggs', 'Meat']) {
    const api = await dataApi();
    const normalized = api.normalizeData(currentData([
      record('Animal', { managedAs: 'Individual', species: 'Cattle', purpose }, { location: 'North barn', responsiblePersonId: 'keeper-1' })
    ]));
    api.localStorage.setItem(api.storageKey, JSON.stringify(normalized));

    const reloaded = api.loadData();
    assert.equal(reloaded.records[0].identity.purpose, purpose);
    assert.equal(reloaded.records[0].stewardship.location, 'North barn');
    assert.equal(reloaded.records[0].stewardship.responsiblePersonId, 'keeper-1');
  }
});

test('v10 non-Animal identity fields survive persistence and reload', async () => {
  const api = await dataApi();
  const normalized = api.normalizeData(currentData([
    record('Land', { landType: 'Orchard' }),
    record('Equipment', { equipmentType: 'Tractor', make: 'Ford', model: '8N' }),
    record('Work', { workType: 'Construction', linkedRecordId: 'land-one' })
  ]));
  api.localStorage.setItem(api.storageKey, JSON.stringify(normalized));

  const [land, equipment, work] = api.loadData().records;
  assert.equal(land.identity.landType, 'Orchard');
  assert.equal(equipment.identity.make, 'Ford');
  assert.equal(equipment.identity.model, '8N');
  assert.equal(work.identity.workType, 'Construction');
  assert.equal(work.identity.linkedRecordId, 'land-one');
});

test('current Ledger allocations survive normalize, persistence, and reload', async () => {
  const api = await dataApi();
  const source = currentData([record('Land', { landType: 'Pasture' })]);
  source.ledger = [{ id: 'entry-1', type: 'expense', date: '2026-08-26', amount: 90, description: 'Shared fencing' }];
  source.ledgerAllocations = [
    { id: 'allocation-1', ledgerEntryId: 'entry-1', recordId: 'land-one', amount: 30, createdAt: '2026-08-26T12:00:00Z' },
    { id: 'allocation-2', ledgerEntryId: 'entry-1', recordId: 'animal-one', amount: 20, createdAt: '2026-08-26T12:00:00Z' }
  ];
  const normalized = api.normalizeData(source);
  api.localStorage.setItem(api.storageKey, JSON.stringify(normalized));
  const reloaded = api.loadData();
  assert.equal(reloaded.ledger.length, 1);
  assert.deepEqual(Array.from(reloaded.ledgerAllocations, allocation => [allocation.id, allocation.ledgerEntryId, allocation.recordId, allocation.amount]), [
    ['allocation-1', 'entry-1', 'land-one', 30],
    ['allocation-2', 'entry-1', 'animal-one', 20]
  ]);
});

test('normalization does not materialize recurring Tasks as a read side effect', async () => {
  const api = await dataApi();
  const source = currentData([]);
  source.tasks = [{
    id: 'recurring-task', title: 'Morning milking', dueDate: '2026-08-01',
    recurrenceRule: { frequency: 'daily', interval: 1, mode: 'fixed_schedule', enabled: true },
    createdAt: '2026-08-01T12:00:00Z', updatedAt: '2026-08-01T12:00:00Z'
  }];
  const normalized = api.normalizeData(source);
  assert.equal(normalized.tasks.length, 1);
  assert.equal(normalized.tasks[0].id, 'recurring-task');
});

test('Homestead identity fields survive normalization, persistence, and reload', async () => {
  const api = await dataApi();
  const source = currentData([]);
  source.settings = {
    homesteadName: 'Woodthief Homestead',
    homesteadMotto: 'Ora · Labora · Custodia',
    homesteadLocation: 'Northeast Ohio',
    homesteadLogoCrop: { x: 35, y: 62, zoom: 1.8 },
    homesteadLogo: {
      id: 'woodthief-mark',
      storagePath: 'homesteads/home-1/identity/woodthief-mark/logo.jpg',
      filename: 'logo.jpg',
      mimeType: 'image/jpeg',
      size: 1200
    }
  };
  const normalized = api.normalizeData(source);
  api.localStorage.setItem(api.storageKey, JSON.stringify(normalized));
  const reloaded = api.loadData();
  assert.equal(reloaded.settings.homesteadName, source.settings.homesteadName);
  assert.equal(reloaded.settings.homesteadMotto, source.settings.homesteadMotto);
  assert.equal(reloaded.settings.homesteadLocation, source.settings.homesteadLocation);
  assert.equal(reloaded.settings.homesteadLogo.storagePath, source.settings.homesteadLogo.storagePath);
  assert.equal(reloaded.settings.homesteadLogoCrop.x, 35);
  assert.equal(reloaded.settings.homesteadLogoCrop.y, 62);
  assert.equal(reloaded.settings.homesteadLogoCrop.zoom, 1.8);
});

test('normalization disables stale recurring work for inactive Records without erasing history', async () => {
  const api = await dataApi();
  const source = currentData([
    { ...record('Animal', { purpose: 'Meat' }), id: 'processed-animal', status: 'Processed' },
    { ...record('Animal', { purpose: 'Eggs' }), id: 'active-animal' }
  ]);
  const rule = { frequency: 'daily', mode: 'fixed_schedule', interval: 1, enabled: true };
  source.tasks = [
    { id: 'processed-open', title: 'Feed', recordId: 'processed-animal', dueDate: '2026-09-07', recurrenceRule: { ...rule, seriesId: 'processed-series' } },
    { id: 'processed-done', title: 'Feed', recordId: 'processed-animal', dueDate: '2026-09-06', completed: true, status: 'completed', recurrenceRule: { ...rule, seriesId: 'processed-series' } },
    { id: 'processed-one-time', title: 'Clean pen', recordId: 'processed-animal', dueDate: '2026-09-07' },
    { id: 'active-open', title: 'Collect eggs', recordId: 'active-animal', dueDate: '2026-09-07', recurrenceRule: { ...rule, seriesId: 'active-series' } }
  ];

  const normalized = api.normalizeData(source);
  api.localStorage.setItem(api.storageKey, JSON.stringify(normalized));
  const reloaded = api.loadData();

  assert.equal(reloaded.tasks.find(task => task.id === 'processed-open').recurrenceRule.enabled, false);
  assert.equal(reloaded.tasks.find(task => task.id === 'processed-done').completed, true);
  assert.equal(reloaded.tasks.find(task => task.id === 'processed-done').deletedAt, null);
  assert.equal(reloaded.tasks.find(task => task.id === 'processed-one-time').deletedAt, null);
  assert.equal(reloaded.tasks.find(task => task.id === 'active-open').recurrenceRule.enabled, true);
});

test('recurring Calendar Events survive normalize, persistence, and reload', async () => {
  const api = await dataApi();
  const source = currentData([]);
  source.calendarEvents = [{
    id: 'market', title: 'Farmers market', startDate: '2026-09-05', endDate: '2026-09-05',
    recurrenceRule: { frequency: 'weekly', interval: 2, until: '2027-09-05' }
  }];
  const normalized = api.normalizeData(source);
  api.localStorage.setItem(api.storageKey, JSON.stringify(normalized));
  assert.equal(JSON.stringify(api.loadData().calendarEvents[0].recurrenceRule), '{"frequency":"weekly","interval":2,"until":"2027-09-05"}');
});

test('cloud replacement can preserve an intentionally empty Chore Window collection', async () => {
  const api = await dataApi();
  api.window.RegulaRusticaTasks.DEFAULT_WINDOWS = [{ id: 'local-default', systemKey: 'morning' }];
  const normalized = api.normalizeData(currentData([]), { ensureDefaultChoreWindows: false });
  assert.deepEqual(Array.from(normalized.choreWindows), []);
});

test('current-schema explicit empty Chore Windows survive ordinary normalization and reload without losing legacy defaults', async () => {
  const api = await dataApi();
  api.window.RegulaRusticaTasks.DEFAULT_WINDOWS = [{ id: 'local-default', systemKey: 'morning' }];
  const current = { ...currentData([]), schemaVersion: 14 };
  assert.deepEqual(Array.from(api.normalizeData(current).choreWindows), []);
  api.localStorage.setItem(api.storageKey, JSON.stringify(current));
  assert.deepEqual(Array.from(api.loadData().choreWindows), []);
  const edited = api.loadData();
  edited.settings.homesteadName = 'An ordinary local edit';
  api.localStorage.setItem(api.storageKey, JSON.stringify(api.normalizeData(edited)));
  assert.deepEqual(Array.from(api.loadData().choreWindows), []);

  assert.equal(api.normalizeData({ ...current, schemaVersion: 13 }).choreWindows[0].id, 'local-default');
  const missing = { ...current }; delete missing.choreWindows;
  assert.equal(api.normalizeData(missing).choreWindows[0].id, 'local-default');
});

test('saved identity pending metadata survives normalization without resetting onboarding or schema', async () => {
  const api = await dataApi();
  const source = { ...currentData([]), schemaVersion: 14, settings: {
    homesteadName: 'Saved local name', onboarding: { version: 1, step: 8, completed: true },
    identityPending: { version: 1, activeHomesteadId: 'homestead-a', homesteads: {
      'homestead-a': { identity: { homesteadName: 'Saved local name', homesteadMotto: 'Saved motto', homesteadLocation: 'Saved location' }, savedAt: '2026-11-17T00:00:00Z' }
    } }
  } };
  api.localStorage.setItem(api.storageKey, JSON.stringify(api.normalizeData(source)));
  const reloaded = api.loadData();
  assert.equal(reloaded.schemaVersion, 14);
  assert.equal(reloaded.settings.onboarding.step, 8);
  assert.equal(reloaded.settings.identityPending.version, 1);
  assert.equal(reloaded.settings.identityPending.activeHomesteadId, 'homestead-a');
  assert.equal(reloaded.settings.identityPending.homesteads['homestead-a'].identity.homesteadMotto, 'Saved motto');
});

test('v5 through v13 backups remain supported and legacy data still migrates', async () => {
  const api = await dataApi();
  for (const schemaVersion of [5, 6, 7, 8, 9, 10, 11, 12, 13]) {
    const imported = api.prepareImportedData({
      ...currentData([record('Animal', { purpose: 'Dairy' }, { location: 'Milking barn' })]),
      schemaVersion
    });
    assert.equal(imported.records[0].identity.purpose, 'Dairy');
    assert.equal(imported.records[0].stewardship.location, 'Milking barn');
  }

  const migrated = api.prepareImportedData({
    records: [{ id: 'legacy-cow', type: 'Livestock', name: 'Bess', details: { kind: 'Jersey cow', purpose: 'Dairy', location: 'Old barn' } }]
  }, 'legacy-backup.json');
  assert.equal(migrated.records[0].type, 'Animal');
  assert.equal(migrated.records[0].identity.purpose, 'Dairy');
  assert.equal(migrated.records[0].stewardship.location, 'Old barn');
});
