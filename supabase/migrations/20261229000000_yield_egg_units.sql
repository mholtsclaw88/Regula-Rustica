-- Match the existing Yield form without rewriting pending or stored quantities.
alter table public.yield_entries
  drop constraint yield_entries_check1,
  add constraint yield_entries_check1
  check (yield_type <> 'eggs' or unit in ('eggs', 'dozen'));
