-- ISOLATED EMPTY NATIVE POSTGRES FIXTURE ONLY. This transaction creates synthetic auth objects.
-- Run psql -X -v ON_ERROR_STOP=1 -f tests/fixtures/invitation-preview.native.sql against a disposable empty database.
\set ON_ERROR_STOP on
begin;
do $$ begin
 if current_database() !~ '^rr_invitation_preview_fixture(_[a-z0-9_]+)?$'
    or inet_server_addr() is null or inet_server_addr() not in ('127.0.0.1'::inet,'::1'::inet) then
  raise exception 'Native invitation fixture requires a synthetic loopback database';
 end if;
end $$;
do $$ begin
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
end $$;
create schema auth;
create schema extensions;
create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
create function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
grant usage on schema auth to authenticated,anon;
grant execute on function auth.uid() to authenticated,anon;
\ir ../../supabase/migrations/20260806034255_cloud_foundation.sql
\ir ../../supabase/migrations/20260809204827_member_invitations.sql
create function pg_temp.security_snapshot() returns jsonb language sql stable as $$
 select jsonb_build_object('tables',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,c.relacl::text,c.relrowsecurity,c.relforcerowsecurity) order by c.oid::regclass::text) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p')),'policies',(select jsonb_agg(to_jsonb(p) order by p.tablename,p.policyname) from pg_policies p where p.schemaname='public'),'accept_acl',(select proacl::text from pg_proc where oid='public.accept_invitation(text)'::regprocedure))
$$;
create temp table security_before as select pg_temp.security_snapshot() as value;
\ir ../../supabase/migrations/20261210020647_invitation_preview.sql
DO $$ begin
 if (select value from security_before) is distinct from pg_temp.security_snapshot() then raise exception 'Existing table grants/RLS/policies or acceptance ACL changed'; end if;
 raise notice 'PASS existing table grants/RLS/policies and acceptance ACL unchanged';
 if exists(select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='public.preview_invitation(text)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE') then raise exception 'PUBLIC preview EXECUTE allowed'; end if;
 raise notice 'PASS PUBLIC preview EXECUTE absent';
end $$;
insert into auth.users(id,email) values
 ('11111111-0000-4000-8000-000000000001','steward@example.test'),
 ('11111111-0000-4000-8000-000000000002',null),
 ('11111111-0000-4000-8000-000000000003','Intended-Recipient@Example.Test'),
 ('11111111-0000-4000-8000-000000000004','wrong@example.test'),
 ('11111111-0000-4000-8000-000000000005','other-steward@example.test'),
 ('11111111-0000-4000-8000-000000000006','other-recipient@example.test');
insert into public.homesteads(id,name,created_by) values('22222222-0000-4000-8000-000000000001','Synthetic private homestead','11111111-0000-4000-8000-000000000001');
insert into public.homestead_members(homestead_id,user_id,role,status,joined_at) values('22222222-0000-4000-8000-000000000001','11111111-0000-4000-8000-000000000001','steward','active',now());
insert into public.invitations(homestead_id,email_normalized,role,token_hash,invited_by) values('22222222-0000-4000-8000-000000000001','intended-recipient@example.test','guest',encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex'),'11111111-0000-4000-8000-000000000001');

insert into public.homesteads(id,name,created_by) values('22222222-0000-4000-8000-000000000002','Other tenant secret name','11111111-0000-4000-8000-000000000005');
insert into public.homestead_members(homestead_id,user_id,role,status,joined_at) values('22222222-0000-4000-8000-000000000002','11111111-0000-4000-8000-000000000005','steward','active',now());
insert into public.invitations(homestead_id,email_normalized,role,token_hash,invited_by) values('22222222-0000-4000-8000-000000000002','other-recipient@example.test','keeper',encode(extensions.digest('synthetic-other-tenant-token','sha256'),'hex'),'11111111-0000-4000-8000-000000000005');
create function pg_temp.data_snapshot() returns jsonb language sql volatile security definer set search_path='' as $$
 select jsonb_build_object('invitations',(select jsonb_agg(to_jsonb(i) order by id) from public.invitations i),'members',(select jsonb_agg(to_jsonb(m) order by id) from public.homestead_members m),'audit',(select jsonb_agg(to_jsonb(a) order by id) from public.audit_entries a))
$$;
create function pg_temp.reject_accept(token text, expected_code text default '22023') returns void language plpgsql as $$
declare before_data jsonb := pg_temp.data_snapshot(); actual_code text;
begin
 begin perform public.accept_invitation(token); exception when others then get stacked diagnostics actual_code = returned_sqlstate; end;
 if actual_code is distinct from expected_code then raise exception 'Acceptance expected rejection %, got %',expected_code,actual_code; end if;
 if before_data is distinct from pg_temp.data_snapshot() then raise exception 'Rejected acceptance mutated state'; end if;
 raise notice 'PASS rejected acceptance SQLSTATE % without any data mutation',expected_code;
end $$;
-- The auth shim above models Supabase request JWT claims; all application
-- tables, RLS, helpers, triggers and acceptance functions are exact migrations.
create function pg_temp.assert_preview(expected text, token text default 'synthetic-null-email-probe', expected_role text default 'guest', expected_name text default 'Synthetic private homestead') returns void language plpgsql as $$
declare result jsonb; before_data jsonb := pg_temp.data_snapshot();
begin
 select to_jsonb(preview) into strict result from public.preview_invitation(token) preview;
 if result->>'status' is distinct from expected then raise exception 'Expected preview %, got %',expected,result->>'status'; end if;
 if (select count(*) from jsonb_object_keys(result)) <> 3 then raise exception 'Preview returned excess columns'; end if;
 if expected='ready' then
  if result->>'homestead_name' is distinct from expected_name or result->>'role' is distinct from expected_role then raise exception 'Valid preview detail incorrect'; end if;
 elsif result->>'homestead_name' is not null or result->>'role' is not null then raise exception 'Private details leaked for %',expected;
 end if;
 if before_data is distinct from pg_temp.data_snapshot() then raise exception 'Preview mutated state'; end if;
 raise notice 'PASS preview %: exactly three fields, authorized disclosure, no data mutation',expected;
end $$;

do $$ begin
 if has_function_privilege('anon','public.preview_invitation(text)','execute') then raise exception 'Anonymous EXECUTE allowed'; end if;
 if not has_function_privilege('authenticated','public.preview_invitation(text)','execute') then raise exception 'Authenticated EXECUTE missing'; end if;
 if has_table_privilege('authenticated','public.invitations','select') then raise exception 'Token hash table exposed'; end if;
 if not exists(select 1 from pg_proc where oid='public.preview_invitation(text)'::regprocedure and prosecdef and provolatile='s' and proconfig @> array['search_path=""']) then raise exception 'Preview definer/stable/search_path contract incorrect'; end if;
end $$;

create temp table no_mutation as select
 (select jsonb_agg(to_jsonb(i) order by id) from public.invitations i) as invitations,
 (select jsonb_agg(to_jsonb(m) order by id) from public.homestead_members m) as members,
 (select jsonb_agg(to_jsonb(a) order by id) from public.audit_entries a) as audit;

set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-0000-4000-8000-000000000003',true);
select pg_temp.assert_preview('ready');
select pg_temp.assert_preview('unavailable','bad-token');
select pg_temp.assert_preview('unavailable',null);
select pg_temp.assert_preview('unavailable','');
select pg_temp.assert_preview('unavailable',repeat('x',1024));
select pg_temp.assert_preview('unavailable',repeat('x',1025));
select pg_temp.assert_preview('unavailable','synthetic-other-tenant-token');
select set_config('request.jwt.claim.sub','11111111-0000-4000-8000-000000000006',true);
select pg_temp.assert_preview('ready','synthetic-other-tenant-token','keeper','Other tenant secret name');
select pg_temp.assert_preview('unavailable');
select pg_temp.reject_accept('synthetic-null-email-probe');
select set_config('request.jwt.claim.sub','11111111-0000-4000-8000-000000000003',true);
select pg_temp.reject_accept('synthetic-other-tenant-token');
select set_config('request.jwt.claim.sub','11111111-0000-4000-8000-000000000099',true);
select pg_temp.assert_preview('unavailable');
select set_config('request.jwt.claim.sub','11111111-0000-4000-8000-000000000003',true);
reset role;

-- Wrong-email and NULL-email actors see no private details; direct acceptance
-- by the NULL-email actor is rejected by the real replacement function.
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-0000-4000-8000-000000000004',true);
select pg_temp.assert_preview('unavailable');
select set_config('request.jwt.claim.sub','11111111-0000-4000-8000-000000000002',true);
select pg_temp.assert_preview('unavailable');
select pg_temp.reject_accept('synthetic-null-email-probe');
select set_config('request.jwt.claim.sub','11111111-0000-4000-8000-000000000001',true);
select pg_temp.assert_preview('already_member');
reset role;

do $$ begin
 if (select invitations from no_mutation) is distinct from (select jsonb_agg(to_jsonb(i) order by id) from public.invitations i)
 or (select members from no_mutation) is distinct from (select jsonb_agg(to_jsonb(m) order by id) from public.homestead_members m)
 or (select audit from no_mutation) is distinct from (select jsonb_agg(to_jsonb(a) order by id) from public.audit_entries a) then raise exception 'Preview or rejected NULL acceptance mutated state'; end if;
end $$;

-- Only an email-matched recipient can learn lifecycle state; none receives name/role.
update public.invitations set revoked_at=now() where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-0000-4000-8000-000000000003',true);
select pg_temp.assert_preview('revoked');
select set_config('request.jwt.claim.sub','11111111-0000-4000-8000-000000000004',true);
select pg_temp.assert_preview('unavailable');
reset role;
update public.invitations set revoked_at=null,accepted_at=now(),accepted_by='11111111-0000-4000-8000-000000000003' where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-0000-4000-8000-000000000003',true);
select pg_temp.assert_preview('used');
reset role;
update public.invitations set accepted_at=null,accepted_by=null,created_at=now()-interval '10 days',expires_at=now()-interval '1 day' where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');
set local role authenticated;
select pg_temp.assert_preview('expired');
reset role;
update public.invitations set expires_at=now()+interval '1 day' where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');

-- All four supported proposed roles use the same authenticated disclosure.
update public.invitations set role='steward' where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');
set local role authenticated;
select pg_temp.assert_preview('ready','synthetic-null-email-probe','steward');
reset role;
update public.invitations set role='keeper' where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');
set local role authenticated;
select pg_temp.assert_preview('ready','synthetic-null-email-probe','keeper');
reset role;
update public.invitations set role='hand' where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');
set local role authenticated;
select pg_temp.assert_preview('ready','synthetic-null-email-probe','hand');
reset role;
update public.invitations set role='guest' where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');
set local role authenticated;
select pg_temp.assert_preview('ready','synthetic-null-email-probe','guest');
reset role;
update public.invitations set role='guest' where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');
set local role anon;
do $$ begin
 begin perform public.preview_invitation('synthetic-null-email-probe');raise exception 'Anonymous preview succeeded';
 exception when insufficient_privilege then null;end;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
 begin perform public.preview_invitation('synthetic-null-email-probe');raise exception 'Unauthenticated preview succeeded';
 exception when sqlstate '28000' then null;end;
end $$;

-- Acceptance remains authoritative: a preview does not reserve or consume token.
select set_config('request.jwt.claim.sub','11111111-0000-4000-8000-000000000003',true);
select pg_temp.assert_preview('ready');
reset role;
update public.invitations set revoked_at=now() where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');
set local role authenticated;
select pg_temp.reject_accept('synthetic-null-email-probe');
reset role;
update public.invitations set revoked_at=null,expires_at=now()+interval '1 day' where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');
set local role authenticated;
select pg_temp.assert_preview('ready');
reset role;
update public.invitations set expires_at=now()-interval '1 hour' where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');
set local role authenticated;
select pg_temp.reject_accept('synthetic-null-email-probe');
reset role;
update public.invitations set expires_at=now()+interval '1 day',accepted_at=null where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');
set local role authenticated;
select pg_temp.assert_preview('ready');
reset role;
update public.invitations set accepted_at=now() where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');
set local role authenticated;
select pg_temp.reject_accept('synthetic-null-email-probe');
reset role;
update public.invitations set accepted_at=null where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');
update public.invitations set revoked_at=null where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex');
create temp table before_accept as select pg_temp.data_snapshot() as value;
set local role authenticated;
select public.accept_invitation('synthetic-null-email-probe');
select pg_temp.assert_preview('already_member');
select pg_temp.reject_accept('synthetic-null-email-probe','23505');
reset role;
do $$ begin
 if (select count(*) from public.homestead_members where user_id='11111111-0000-4000-8000-000000000003' and role='guest' and status='active') <> 1 then raise exception 'Valid acceptance did not create exactly one correct membership'; end if;
 if not exists(select 1 from public.invitations where accepted_at is not null and accepted_by='11111111-0000-4000-8000-000000000003') then raise exception 'Token not marked used';end if;
 if (select count(*) from public.audit_entries where action='invitation_accept' and actor_user_id='11111111-0000-4000-8000-000000000003') <> 1 then raise exception 'Acceptance audit incorrect';end if;
end $$;
do $$ declare prior jsonb := (select value from before_accept); current_data jsonb := pg_temp.data_snapshot(); begin
 if jsonb_array_length(current_data->'members') <> jsonb_array_length(prior->'members')+1 or jsonb_array_length(current_data->'audit') <> coalesce(jsonb_array_length(prior->'audit'),0)+3 then raise exception 'Acceptance must add one membership and exactly three existing audit events'; end if;
 if (select jsonb_agg(e order by e->>'id') from jsonb_array_elements(current_data->'invitations') e where e->>'homestead_id'='22222222-0000-4000-8000-000000000002') is distinct from (select jsonb_agg(e order by e->>'id') from jsonb_array_elements(prior->'invitations') e where e->>'homestead_id'='22222222-0000-4000-8000-000000000002') then raise exception 'Other tenant invitation mutated'; end if;
 if (select jsonb_agg(e - 'accepted_at' - 'accepted_by' order by e->>'id') from jsonb_array_elements(current_data->'invitations') e) is distinct from (select jsonb_agg(e - 'accepted_at' - 'accepted_by' order by e->>'id') from jsonb_array_elements(prior->'invitations') e) then raise exception 'Acceptance changed unexpected invitation fields'; end if;
 if (select count(*) from public.invitations where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex') and accepted_at is not null and accepted_by='11111111-0000-4000-8000-000000000003') <> 1 then raise exception 'Exact token not consumed once'; end if;
 if (select count(*) from jsonb_array_elements(current_data->'audit') a where not exists(select 1 from jsonb_array_elements(prior->'audit') p where p->>'id'=a->>'id') and a->>'actor_user_id'='11111111-0000-4000-8000-000000000003' and a->>'homestead_id'='22222222-0000-4000-8000-000000000001' and ((a->>'action'='insert' and a->>'table_name'='homestead_members' and a->>'row_id'=(select id::text from public.homestead_members where user_id='11111111-0000-4000-8000-000000000003')) or (a->>'action' in ('update','invitation_accept') and a->>'table_name'='invitations' and a->>'row_id'=(select id::text from public.invitations where token_hash=encode(extensions.digest('synthetic-null-email-probe','sha256'),'hex'))))) <> 3 then raise exception 'Acceptance audit event identity/action/row mismatch'; end if;
 raise notice 'PASS exact single-use acceptance delta and second-tenant isolation';
end $$;
select version() as fixture_server_version;
select 'PASS native invitation preview: minimal disclosure, roles, grants/authentication, NULL-email rejection, no mutation, authoritative single-use acceptance' as result;
rollback;
