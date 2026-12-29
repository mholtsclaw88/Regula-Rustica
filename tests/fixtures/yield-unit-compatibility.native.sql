\set ON_ERROR_STOP on
begin;

-- Isolated CHECK regression, not a full hosted Auth/RLS/RPC fixture.
do $$ begin
  if current_database() !~ '^rr_invitation_preview_fixture(_[a-z0-9_]+)?$'
    or to_regclass('public.yield_entries') is not null then
    raise exception 'Requires a disposable fixture database with no yield_entries table';
  end if;
end $$;

-- The deployed Yield CHECK expressions, with tenant/auth foreign keys omitted
-- because this fixture exercises constraints only. The migration below is exact.
create table public.yield_entries (
  id uuid primary key,
  yield_type text not null check (yield_type in ('milk','eggs','meat','harvest','forage')),
  session text not null default 'other' check (session in ('morning','evening','other')),
  quantity numeric not null check (quantity > 0),
  unit text not null check (length(btrim(unit)) between 1 and 30),
  unusable_quantity numeric not null default 0,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  schema_version integer not null default 1 check (schema_version > 0),
  version integer not null default 1 check (version > 0),
  constraint yield_entries_unusable_quantity_check check (unusable_quantity >= 0 and unusable_quantity <= quantity),
  constraint yield_entries_check1 check (yield_type <> 'eggs' or unit = 'eggs')
);
create temporary table unchanged_checks as
  select conname,pg_get_constraintdef(oid) definition from pg_constraint
  where conrelid='public.yield_entries'::regclass and conname<>'yield_entries_check1';

create function pg_temp.expect_check(statement text, expected text) returns void language plpgsql as $$
declare actual text;
begin
  begin
    execute statement;
  exception when check_violation then
    get stacked diagnostics actual=constraint_name;
    if actual<>expected then raise exception 'Expected CHECK %, got %',expected,actual; end if;
    raise notice 'PASS expected 23514 CHECK %',actual;
    return;
  end;
  raise exception 'Expected CHECK % to reject statement',expected;
end $$;

select pg_temp.expect_check($sql$insert into public.yield_entries(id,yield_type,quantity,unit,unusable_quantity) values ('00000000-0000-4000-8000-000000000001','eggs',2,'dozen',0.25)$sql$,'yield_entries_check1');
insert into public.yield_entries(id,yield_type,quantity,unit) values ('00000000-0000-4000-8000-000000000002','eggs',12,'eggs');

\ir ../../supabase/migrations/20261229000000_yield_egg_units.sql

insert into public.yield_entries(id,yield_type,quantity,unit,unusable_quantity) values ('00000000-0000-4000-8000-000000000001','eggs',2,'dozen',0.25);
insert into public.yield_entries(id,yield_type,quantity,unit,unusable_quantity) values ('00000000-0000-4000-8000-000000000001','eggs',2,'dozen',0.25) on conflict(id) do nothing;
do $$ begin
  if (select count(*) from public.yield_entries)<>2 or not exists(
    select 1 from public.yield_entries where id='00000000-0000-4000-8000-000000000001'
    and quantity=2 and unit='dozen' and unusable_quantity=0.25)
    then raise exception 'Identity or original quantities not preserved'; end if;
  if exists((select conname,definition from unchanged_checks) except
    (select conname,pg_get_constraintdef(oid) from pg_constraint where conrelid='public.yield_entries'::regclass))
    then raise exception 'Unrelated constraint changed'; end if;
  raise notice 'PASS exact migration accepts original dozen payload, preserves egg rows and unrelated constraints';
end $$;
select pg_temp.expect_check($sql$insert into public.yield_entries(id,yield_type,quantity,unit) values (gen_random_uuid(),'eggs',2,'gal')$sql$,'yield_entries_check1');
select pg_temp.expect_check($sql$insert into public.yield_entries(id,yield_type,quantity,unit) values (gen_random_uuid(),'milk',0,'gal')$sql$,'yield_entries_quantity_check');
select pg_temp.expect_check($sql$insert into public.yield_entries(id,yield_type,quantity,unit,unusable_quantity) values (gen_random_uuid(),'eggs',2,'dozen',3)$sql$,'yield_entries_unusable_quantity_check');
select pg_temp.expect_check($sql$insert into public.yield_entries(id,yield_type,quantity,unit,unusable_quantity) values (gen_random_uuid(),'eggs',2,'dozen',-1)$sql$,'yield_entries_unusable_quantity_check');
select pg_temp.expect_check($sql$insert into public.yield_entries(id,yield_type,quantity,unit,session) values (gen_random_uuid(),'eggs',2,'dozen','invalid')$sql$,'yield_entries_session_check');
select pg_temp.expect_check($sql$insert into public.yield_entries(id,yield_type,quantity,unit) values (gen_random_uuid(),'invalid',2,'each')$sql$,'yield_entries_yield_type_check');
select pg_temp.expect_check($sql$insert into public.yield_entries(id,yield_type,quantity,unit) values (gen_random_uuid(),'milk',2,' ')$sql$,'yield_entries_unit_check');
select pg_temp.expect_check($sql$insert into public.yield_entries(id,yield_type,quantity,unit,details) values (gen_random_uuid(),'eggs',2,'dozen','[]')$sql$,'yield_entries_details_check');
select pg_temp.expect_check($sql$insert into public.yield_entries(id,yield_type,quantity,unit,schema_version) values (gen_random_uuid(),'eggs',2,'dozen',0)$sql$,'yield_entries_schema_version_check');
select pg_temp.expect_check($sql$insert into public.yield_entries(id,yield_type,quantity,unit,version) values (gen_random_uuid(),'eggs',2,'dozen',0)$sql$,'yield_entries_version_check');
rollback;
\echo PASS Yield unit compatibility transaction rolled back
