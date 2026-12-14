// This protocol observes required files only. It never prepares or repairs them.
export const OFFLINE_PROTOCOL = 'regula-rustica:offline-status:v1';

export function observeOfflineCopy({ container, secure = true, Channel = globalThis.MessageChannel,
  expectedCache, signal, timeout = 5000, requestId = globalThis.crypto?.randomUUID?.() || String(Date.now()) } = {}) {
  if (!secure || !container || !Channel || !expectedCache) return Promise.resolve({ state: 'unavailable' });
  return new Promise(resolve => {
    let controller, observed, channel, finished = false;
    const finish = state => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      container.removeEventListener('controllerchange', changed);
      signal?.removeEventListener('abort', aborted);
      observed?.removeEventListener('statechange', send);
      channel?.port1.close();
      channel?.port2.close();
      resolve({ state });
    };
    const aborted = () => finish('changed');
    const changed = () => {
      if (controller && container.controller !== controller) finish('changed');
      else send();
    };
    const send = () => {
      if (controller || finished) return;
      const current = container.controller;
      if (observed !== current) {
        observed?.removeEventListener('statechange', send);
        observed = current;
        observed?.addEventListener('statechange', send);
      }
      if (!current || current.state !== 'activated') return;
      controller = current;
      try { channel = new Channel(); }
      catch { finish('unknown'); return; }
      channel.port1.onmessage = ({ data }) => {
        if (container.controller !== controller || controller.state !== 'activated') return finish('changed');
        if (data?.type !== OFFLINE_PROTOCOL || data.requestId !== requestId) return finish('unknown');
        if (data.cache !== expectedCache) return finish('unknown');
        if (data.state === 'ready' && Number.isInteger(data.required) && data.required > 0 && data.missing === 0) finish('ready');
        else if (data.state === 'missing' && Number.isInteger(data.missing) && data.missing > 0) finish('missing');
        else finish('unknown');
      };
      channel.port1.onmessageerror = () => finish('unknown');
      try { controller.postMessage({ type: OFFLINE_PROTOCOL, requestId }, [channel.port2]); }
      catch { finish('unknown'); }
    };
    const timer = setTimeout(() => finish('unknown'), timeout);
    signal?.addEventListener('abort', aborted, { once: true });
    if (signal?.aborted) return aborted();
    container.addEventListener('controllerchange', changed);
    send();
  });
}

export function currentWindowMode(win = window) {
  return win.navigator.standalone === true || ['standalone', 'minimal-ui'].some(mode => win.matchMedia?.(`(display-mode: ${mode})`).matches)
    ? 'Opened as an app in this window.' : 'Opened in a browser window.';
}

export function bindInstallationStatus(doc = document, win = window) {
  const panel = doc.querySelector('#installationStatus');
  if (!panel) return;
  const status = doc.querySelector('#installationOfflineStatus');
  const check = doc.querySelector('#installationCheckAgain');
  const mode = doc.querySelector('#installationWindowMode');
  const connection = doc.querySelector('#installationConnection');
  const expectedCache = doc.querySelector('meta[name="regula-offline-cache"]')?.content;
  let generation = 0, activeCheck;
  const messages = {
    ready: 'Offline files are available in this window’s current copy.',
    missing: 'The current offline copy is incomplete. Keep a connection available before relying on offline use.',
    unavailable: 'Offline readiness cannot be checked in this browser context. Use a secure browser window and check again.',
    unknown: 'Offline readiness could not be confirmed. Keep this page open with a connection, then check again.',
    changed: 'The app’s offline copy changed during the check. Check again before relying on offline use.'
  };
  const refreshSignals = () => {
    mode.textContent = currentWindowMode(win);
    connection.textContent = win.navigator.onLine === false
      ? 'Your browser reports no connection. Cloud services may be unavailable.'
      : 'Your browser reports a connection. This does not confirm cloud availability.';
  };
  const run = async () => {
    const ownGeneration = ++generation;
    activeCheck?.abort();
    activeCheck = new AbortController();
    refreshSignals();
    panel.dataset.state = 'checking';
    status.textContent = 'Checking this window’s offline files…';
    status.setAttribute('aria-busy', 'true');
    const result = await observeOfflineCopy({ container: win.navigator.serviceWorker,
      secure: win.isSecureContext, Channel: win.MessageChannel, expectedCache, signal: activeCheck.signal });
    if (ownGeneration !== generation) return;
    panel.dataset.state = result.state;
    status.textContent = messages[result.state];
    status.setAttribute('aria-busy', 'false');
  };
  check.addEventListener('click', run);
  win.navigator.serviceWorker?.addEventListener('controllerchange', run);
  for (const event of ['online', 'offline', 'pageshow']) win.addEventListener(event, run);
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'visible') run(); });
  for (const display of ['standalone', 'minimal-ui']) win.matchMedia?.(`(display-mode: ${display})`).addEventListener?.('change', refreshSignals);
  // Nonblocking: app-ready must still fire so app.js can register the worker.
  run();
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') bindInstallationStatus();
