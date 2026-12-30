const CACHE = 'regula-rustica-notifications-v1-signout-release-v1-household-person-release-v1-onboarding-actions-release-v1-onboarding-focus-release-v1-installation-readiness-v1-cloud-guidance-v1-yield-task-diagnostics-v1';
const ASSETS = [
  './', './index.html', './app-bootstrap.mjs?v=yield-task-diagnostics-v1', './device-storage.mjs?v=device-storage-v1', './styles.css?v=household-person-release-v1', './housekeeping.css?v=calendar-clearance-v1', './cloud-auth.css?v=cloud-guidance-v1', './onboarding.css?v=onboarding-focus-release-v1', './housekeeping-data.js?v=today-focus-v1', './task-foundation.js?v=today-focus-v1', './record-documents.js?v=identity-logo-access-v1', './journal-foundation.js?v=journal-consolidation-v3', './form-selector.js?v=household-person-release-v1', './records-relationships.js?v=household-person-release-v1', './ui-refinements.js?v=cyril-record-matching-v1', './ui-refinements-core.js?v=ledger-page-v1', './ledger-receipt-modal.js?v=cyril-receipt-reader-v2', './ledger-allocations.js?v=ledger-api-v2', './ledger-allocation-display.js?v=ledger-api-v2', './cellarer-assisted-entry.mjs?v=cyril-dialog-copy-v1', './cellarer-receipt-reader.mjs?v=cyril-dialog-copy-v1', './cellarer-consult.mjs?v=cyril-dialog-copy-v1', './app.js?v=cloud-guidance-v1', './onboarding.js?v=onboarding-focus-release-v1', './cloud-auth.js?v=cloud-guidance-v1',
  './installation-status.mjs?v=installation-readiness-v1', './installation-status.css?v=installation-readiness-v1',
  './cloud-invitations.mjs', './sync/runtime.mjs?v=yield-task-diagnostics-v1', './sync/premium-access.mjs', './sync/pending-work.mjs?v=signout-release-v1', './sync/support-diagnostics.mjs?v=yield-task-diagnostics-v1', './sync/local-state.mjs?v=sync-running-recovery-v1', './sync/legacy-recovery.mjs', './sync/entities.mjs', './sync/cloud-adapter.mjs', './sync/engine.mjs?v=sync-running-recovery-v1',
  './chore-push-client.mjs?v=signout-release-v1', './chore-push-core.mjs',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-512-maskable.png'
];
const OPTIONAL_ASSETS = ['./cloud-runtime-config.js','https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.112.1/+esm'];
self.addEventListener('message', event => {
  const message = event.data, port = event.ports?.[0];
  if (message?.type !== 'regula-rustica:offline-status:v1' || typeof message.requestId !== 'string' || !port) return;
  event.waitUntil((async () => {
    try {
      // A named read never opens or creates a missing cache. ASSETS remains the
      // one required-file manifest; optional cloud resources are not readiness.
      const responses = await Promise.all(ASSETS.map(asset => caches.match(new URL(asset, self.registration.scope).href, { cacheName: CACHE })));
      const missing = responses.filter(response => !response?.ok).length;
      port.postMessage({ type: message.type, requestId: message.requestId, cache: CACHE,
        state: missing ? 'missing' : 'ready', required: ASSETS.length, missing });
    } catch {
      port.postMessage({ type: message.type, requestId: message.requestId, cache: CACHE, state: 'unknown' });
    } finally { port.close(); }
  })());
});
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(async cache=>{await cache.addAll(ASSETS);await Promise.all(OPTIONAL_ASSETS.map(asset=>cache.add(asset).catch(()=>null)));}).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  if(event.request.mode==='navigate'){
    event.respondWith(fetch(event.request).catch(async()=>await caches.match(event.request)||await caches.match('./index.html')));
    return;
  }
  event.respondWith(caches.match(event.request).then(response=>response||fetch(event.request)));
});
self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let message = {};
    try { message = event.data?.json() || {}; } catch { return; }
    if (!message.windowId || !message.workDate || !message.title || !message.body) return;
    await self.registration.showNotification(message.title, {
      body: message.body,
      icon: './icons/icon-192.png',
      badge: './icons/icon-192.png',
      tag: `chore-window:${message.windowId}:${message.workDate}`,
      data: { url: './?view=today' }
    });
  })());
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL(event.notification.data?.url || './?view=today', self.registration.scope);
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => new URL(client.url).origin === target.origin);
    if (existing) {
      await existing.focus();
      existing.postMessage({ type: 'chore-window-reminder-open' });
      return;
    }
    await self.clients.openWindow(target.href);
  })());
});
