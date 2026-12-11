import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Deliberately require explicit disposable local database configuration. This
// fixture creates synthetic auth objects and must never target a hosted stack.
const host=process.env.REGULA_TEST_DATABASE_HOST;
const port=process.env.REGULA_TEST_DATABASE_PORT;
const user=process.env.REGULA_TEST_DATABASE_USER;
const password=process.env.REGULA_TEST_DATABASE_PASSWORD;
const database=process.env.REGULA_TEST_DATABASE_NAME || 'rr_invitation_preview_fixture';
assert.ok(['127.0.0.1','::1'].includes(host), 'REGULA_TEST_DATABASE_HOST must explicitly be a loopback address.');
assert.match(database, /^rr_invitation_preview_fixture(?:_[a-z0-9_]+)?$/, 'REGULA_TEST_DATABASE_NAME must name a synthetic rr_invitation_preview_fixture database.');
assert.match(port || '', /^\d+$/, 'REGULA_TEST_DATABASE_PORT is required.');
assert.ok(Number(port)>0 && Number(port)<=65535, 'REGULA_TEST_DATABASE_PORT is invalid.');
assert.match(user || '', /^[a-z_][a-z0-9_]*$/, 'REGULA_TEST_DATABASE_USER is required.');
assert.ok(password, 'Set REGULA_TEST_DATABASE_PASSWORD to the ephemeral fixture password without printing it.');
// Do not let inherited PGHOSTADDR/services/options redirect this local fixture.
const environment=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('PG')));
const result=spawnSync(process.env.REGULA_TEST_PSQL || 'psql', [
  '-X','-h',host,'-p',port,'-U',user,
  '-d',database,'-v','ON_ERROR_STOP=1',
  '-f',fileURLToPath(new URL('./fixtures/invitation-preview.native.sql',import.meta.url))
],{env:{...environment,PGPASSWORD:password,PGSSLMODE:'disable',PGCONNECT_TIMEOUT:'5'},encoding:'utf8',timeout:120000});
if(result.stdout)process.stdout.write(result.stdout);
if(result.stderr)process.stderr.write(result.stderr);
if(result.error)throw new Error(`Native PostgreSQL fixture could not run: ${result.error.code || result.error.message}`);
assert.equal(result.status,0, 'Native PostgreSQL invitation security regression failed.');
console.log('PASS invitation PostgreSQL fixture (exact migrations; isolated local auth shim, no hosted Auth/PostgREST claim)');
