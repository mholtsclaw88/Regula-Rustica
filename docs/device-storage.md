# Device storage and quota recovery

App & Installation observes this window’s launch mode and offline files separately.
Installation help is conditional and links to official browser instructions; the
app does not request installation or infer installations elsewhere. Fullscreen
alone is not an app-launch signal. A connection signal does not verify cloud access.

The offline check sends a bounded read-only MessageChannel request to the current
activated controller. The worker checks its authoritative required ASSETS in its
own named CACHE without opening/creating caches. Optional cloud assets do not
count. The window validates protocol, request, controller identity/state and its
HTML release metadata before showing success. Changed controllers invalidate the
observation. Missing files, older workers, timeouts and unavailable browser APIs
show non-success with a safe Check again action; checks never clear saved data,
repair caches, unregister workers or reload the page. Ready describes observed
files only, not permanent retention, installation, backups or cloud availability.
Browser cleanup can remove offline files. The HTML regula-offline-cache metadata
must track CACHE on future releases; the cache-alignment unit guard enforces it.
The module binds nonblocking observers before app-ready and never waits for worker
control during bootstrap, since that event triggers existing worker registration.

Native installation-status browser tests use isolated synthetic devices and real
workers/caches, including stopped-origin reload. Injected failures and emulated
display-mode branches are labeled. Headless branded Windows browser checks prove
panel behavior only; they do not prove OS installation or iOS installation UX.

The Farm Book, sync state, and safety backups use IndexedDB database
`regulaRusticaDeviceV1`, object store `values`. Account sessions stay in
localStorage. JSON schemas and downloaded backup files are unchanged.

At startup, `app-bootstrap.mjs` opens and hydrates device storage before loading
the application and its extensions. On the first upgraded launch, the seven
historical Farm Book and backup keys are copied in one transaction and read back
byte for byte. Only verified copies are removed from localStorage. Migration
failure leaves the original keys intact and blocks startup; it cannot create a
new empty Homestead. A competing older tab's different copy also blocks startup
and remains available for export. An explicit choice can open either copy only
after both original replicas, including sync metadata, are archived and verified.

`DeviceStorage` stages synchronous JSON snapshots and coalesces them into
transactions. `flush()` waits until every staged snapshot is committed; an
aborted transaction retains staged values for export and retry. The application
emits `data-saved` after persistence and calculates successive diffs against the
preceding committed application snapshot.

Sync flushes durable outbox identities before cloud writes. Pull awaits each
local page write before moving its cursor. First upload and cloud replacement
await safety-backup commits and verification. The existing cloud boundary,
conflict, soft-delete, and backup-retention rules still apply. No Supabase schema,
authorization, or cloud data changes are required by this migration.

Run `npm test` and `npm run check` for all unit regressions and source checks.
For native browser regressions, install `playwright@1.58.2` without saving it,
run `npx playwright install --with-deps chromium --only-shell`, and run
`npm run test:browser`. The GitHub validation workflow runs all three checks.
Browser tests run in Chromium and WebKit using a temporary localhost server and isolated synthetic devices;
they do not connect to a live Supabase Homestead.

A failed Reset from Cloud remains a recovery, not first-time setup. Reopening or
reconnecting continues the previously chosen download only when the original
backup is readable and the working copy contains only backed-up or downloaded
rows. Pending edits, conflicts, or untracked newer work pause recovery and expose
a backup-and-confirm retry action. That action retains both the original backup
and the newer working copy. Recovery never uses the queued-upload fallback and
cannot send normal sync writes until its clean cloud baseline is accepted.

WebKit's offline case stops the origin server and confirms the navigation is
served by the service worker; a fresh context without a worker must fail to
connect. This avoids Playwright's documented WebKit offline-emulation defect
([microsoft/playwright#42775](https://github.com/microsoft/playwright/issues/42775))
while still verifying actual network-failure cache recovery.

The storage browser fixture finishes first worker activation and verifies a
matching activated controller before its first large-copy reload. A navigation
started during initial installation can commit after the activation-time claim
has finished and remain uncontrolled. The later controller and real offline
reload assertions are retained. Failure-only diagnostics report worker states,
registration scope, controller, page visibility, and cache names.

`service-worker-lifecycle.browser.mjs` gates a precache-only asset and the reload
HTML response to verify this setup without sleeps. With the origin stopped it
fetches every required asset, checking status, exact SHA256 bytes, and delivery
by the worker. It also checks native Farm Book data, a worker-served reload,
and rejection by a fresh context without a worker. This changes test
lifecycle setup; the application's service-worker behavior is unchanged.

Backup & Restore uses a keyboard-operable Restore button. Selecting a supported
backup validates and previews it without changing the working copy or safety
copy. Cancel and Escape return to Restore. Only Replace Farm Book saves and reads
back the pre-restore copy from committed device storage before replacement.
While that operation is pending, duplicate activation and cancellation are
blocked. Errors remain visible in Backup & Restore and never claim success.
After replacement, Download pre-restore copy exports the prior Farm Book as a
normal JSON backup; it remains available after reopening the app, until the next
confirmed restore. These actions use local device storage and require no network.
The native browser suite also covers these restore and failure paths.

An explicitly empty Chore Window list in a current-schema Farm Book remains
empty through reload and ordinary local saves. Missing lists and older schemas
still receive the initial defaults. This keeps an accepted empty cloud baseline
from generating new local Chore Windows and an unintended upload queue on reopen.
Native recovery checks wait for the completed Account & Storage overview as well
as internal sync state before inspecting persistence and the write-free outbox.

Note, event, and document forms retain a draft identity across failed main commits.
Document selections stay available until the Farm Book commit finishes. Prepared
attachments are reused by file name/type/content digest within that draft; removed
selection bytes are deleted only after the updated document metadata commits.
Partial attachment preparation failures clean up only newly prepared files, leaving
retained draft attachments readable. A fresh modal starts a fresh preparation memo.
Attachment rows now store exact ArrayBuffer bytes to avoid native WebKit Blob/File
IndexedDB preparation failures. readLocal reconstructs the existing Blob API;
legacy Blob rows remain readable without destructive migration. Filename, MIME
type, size, IDs, private upload paths, and attachment metadata are unchanged.

Explicitly saved shared-Homestead identity edits use optional version1
settings.identityPending metadata, keyed by Homestead. Standard local saves and
failed Premium saves retain name, motto, location, local logo bytes and crop.
Account refresh/activation do not upload or discard pending work. Retry shared
update is deliberate; Use shared identity confirms discarding only this
Homestead's saved local edits. A pending entry clears after shared success and
durable local reconciliation. Local-only work needs no account. Every remote
write rechecks current Homestead/session/Steward capability; logo upload rechecks
after reading its local bytes. Existing backend authorization remains authoritative.

Sync support details in the device dialog are generated only from an explicit metadata allowlist: loaded runtime build, current connection/setup/activity flags, manual-attempt outcome, waiting counts, fixed error codes/dates and read-only Task-link checks. Copy is deliberate; clipboard denial exposes a selectable local text box. No report is sent automatically. It excludes IDs, credentials and Farm Book content. The visible recent-attempt alert distinguishes a newer overall failure from an older rejected item; a completed check with waiting work is never described as fully synced. These diagnostics do not change queued work or broaden Task-link repair. A failed attempt and its busy engine flag can persist until reopening when a pre-existing synchronous-start running-promise latch is encountered; recovery behavior is separate work.

Cloud actions now require an active cloud engine and a compatible device Homestead binding; an absent binding remains valid for first setup. A protected mismatch keeps its specific warning and disables cloud controls without recording a manual attempt. Attachment follow-up captures the connection generation and engine at start: a late completion releases its local busy marker but cannot start a new record sync under a changed connection. This guard does not cancel requests already in flight, repair the separate synchronous-start running-promise latch, or explain the phone's observed Task-link rejection. Queued work is not rebound, reset or rewritten by this guard.

Sign out warns about pending, blocked, conflicted, attachment, saved identity and
unconfirmed local work before ending this device's session. Cancel and Escape
preserve the session and reminder enrollment. Saved Farm Book data, queued
operations, mappings, backups and attachment bytes remain on this device; sign
back in to the same Homestead with Premium to resume sharing. Signing out does
not erase or encrypt this device. Unfinished saves must be retried or exported.
Reminder preparation is read-only; no Cancel choice follows committed cleanup.
Authentication errors are checked against the resulting local session, with
retry or reconnect guidance. SDK scope local targets only this device's session;
it does not establish immediate offline completion or local-removal-first order.
