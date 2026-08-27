-- Ferryspeed TrailerHub - Migration 062
-- Operational email send history for damage reports and reusable outbound email audit.
-- Additive table only. Damage Email API uses the caller's JWT via PostgREST
-- (authenticated), not service_role, so SELECT/INSERT for authenticated must remain.

begin;

create table if not exists public.operational_email_send_history (
  id uuid primary key default gen_random_uuid(),
  email_kind text not null,
  vessel_operation_id uuid references public.vessel_operations(id) on delete set null,
  vessel_trailer_id uuid references public.vessel_operation_trailers(id) on delete set null,
  trailer_number text,
  subject text not null,
  recipients jsonb not null default '[]'::jsonb,
  cc jsonb not null default '[]'::jsonb,
  photo_ids jsonb not null default '[]'::jsonb,
  delivery_status text not null default 'queued',
  provider_message_id text,
  error_code text,
  sent_at timestamptz,
  sent_by text,
  created_at timestamptz not null default now(),
  constraint operational_email_send_history_kind_check
    check (email_kind in ('damage_report', 'vessel_report')),
  constraint operational_email_send_history_status_check
    check (delivery_status in ('queued', 'sent', 'failed'))
);

create index if not exists operational_email_send_history_kind_idx
  on public.operational_email_send_history(email_kind, created_at desc);

create index if not exists operational_email_send_history_trailer_idx
  on public.operational_email_send_history(vessel_trailer_id, created_at desc);

comment on table public.operational_email_send_history is
  'Append-only outbound email audit. Explicit resend inserts another sent row, so uniqueness is not enforced.';

create or replace function public.prevent_operational_email_send_history_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  raise exception 'Operational email send history is immutable.';
end;
$$;

drop trigger if exists operational_email_send_history_immutable on public.operational_email_send_history;
create trigger operational_email_send_history_immutable
before update or delete on public.operational_email_send_history
for each row execute function public.prevent_operational_email_send_history_mutation();

alter table if exists public.operational_email_send_history enable row level security;

drop policy if exists "Authenticated users can read operational_email_send_history" on public.operational_email_send_history;
drop policy if exists "Authenticated users can insert operational_email_send_history" on public.operational_email_send_history;
drop policy if exists "Operational staff can read operational_email_send_history" on public.operational_email_send_history;
drop policy if exists "Operational staff can insert operational_email_send_history" on public.operational_email_send_history;
drop policy if exists "Direct operational email send history updates are blocked" on public.operational_email_send_history;
drop policy if exists "Direct operational email send history deletes are blocked" on public.operational_email_send_history;

create policy "Operational staff can read operational_email_send_history"
  on public.operational_email_send_history
  for select
  to authenticated
  using (public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']));

create policy "Operational staff can insert operational_email_send_history"
  on public.operational_email_send_history
  for insert
  to authenticated
  with check (public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']));

create policy "Direct operational email send history updates are blocked"
  on public.operational_email_send_history
  for update
  to authenticated
  using (false)
  with check (false);

create policy "Direct operational email send history deletes are blocked"
  on public.operational_email_send_history
  for delete
  to authenticated
  using (false);

revoke all privileges on table public.operational_email_send_history from public;
revoke all privileges on table public.operational_email_send_history from anon;
revoke all privileges on table public.operational_email_send_history from authenticated;
revoke update, delete, truncate, references, trigger
  on table public.operational_email_send_history
  from authenticated;
grant select, insert
  on table public.operational_email_send_history
  to authenticated;
grant all
  on table public.operational_email_send_history
  to service_role;

commit;
