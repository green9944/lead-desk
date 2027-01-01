-- Lead desk: shared records, logins and the two functions the app reads and writes through.
begin;
create table public.staff (
  email text primary key check (email = lower(email)),
  name text not null default '',
  role text not null default 'staff' check (role in ('admin','staff')),
  created_at timestamptz not null default now()
);
create table public.records (
  kind text not null check (kind in ('lead','rep','booker','rota','block','spend')),
  id text not null check (length(id) between 1 and 300),
  data jsonb,
  deleted boolean not null default false,
  rev bigint not null,
  seq bigint generated always as identity,
  updated_by text not null default '',
  updated_at timestamptz not null default now(),
  primary key (kind, id),
  check (deleted or jsonb_typeof(data) = 'object')
);
create index records_rev on public.records (rev);
-- One row. It goes up by one with every save, so a browser can tell when its copy is out of date.
create table public.revision (id int primary key default 1 check (id = 1), rev bigint not null default 0);
insert into public.revision default values;

create function public.is_staff() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff where email = lower(auth.jwt()->>'email'))
$$;

alter table public.staff enable row level security;
alter table public.records enable row level security;
alter table public.revision enable row level security;
revoke all on public.staff, public.records, public.revision from anon, authenticated;
grant select on public.staff, public.revision to authenticated;
create policy staff_self on public.staff for select to authenticated using (email = lower(auth.jwt()->>'email'));
create policy revision_read on public.revision for select to authenticated using (public.is_staff());

-- Everything changed since p_since, or null if this login isn't on the staff list.
create function public.pull_records(p_since bigint) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when public.is_staff() then jsonb_build_object(
    'rev', (select rev from public.revision),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'id', id, 'data', data, 'deleted', deleted, 'seq', seq))
                      from public.records where rev > p_since and (p_since > 0 or not deleted)), '[]'::jsonb)) end
$$;

create function public.save_records(p_rev bigint, p_changes jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare cur bigint; c jsonb; who text := lower(auth.jwt()->>'email');
begin
  if not public.is_staff() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) > 500 then raise exception 'bad_changes'; end if;
  select rev into cur from public.revision for update;
  if cur <> p_rev then return jsonb_build_object('ok', false, 'rev', cur); end if;
  for c in select * from jsonb_array_elements(p_changes) loop
    insert into public.records (kind, id, data, deleted, rev, updated_by)
    values (c->>'kind', c->>'id', nullif(c->'data', 'null'::jsonb), coalesce(jsonb_typeof(c->'data'), 'null') = 'null', cur + 1, who)
    on conflict (kind, id) do update set data = coalesce(excluded.data, public.records.data), deleted = excluded.deleted,
      rev = excluded.rev, updated_by = excluded.updated_by, updated_at = now();
  end loop;
  update public.revision set rev = cur + 1 where id = 1;
  return jsonb_build_object('ok', true, 'rev', cur + 1);
end $$;

-- Leads arriving from the Google Sheet. Only adds what isn't here yet, so work done in the app is never overwritten.
create function public.intake_records(p_rows jsonb) returns int language plpgsql security definer set search_path = '' as $$
declare cur bigint; n int;
begin
  select rev into cur from public.revision for update;
  insert into public.records (kind, id, data, rev, updated_by)
  select r->>'kind', r->>'id', r->'data', cur + 1, 'google-sheet' from jsonb_array_elements(p_rows) r
  where r->>'kind' in ('lead','rep')
  on conflict (kind, id) do nothing;
  get diagnostics n = row_count;
  if n > 0 then update public.revision set rev = cur + 1 where id = 1; end if;
  return n;
end $$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.is_staff(), public.pull_records(bigint), public.save_records(bigint, jsonb) to authenticated;
grant execute on function public.intake_records(jsonb) to service_role;
grant select, insert, update, delete on public.staff to service_role;
alter publication supabase_realtime add table public.revision;
commit;
