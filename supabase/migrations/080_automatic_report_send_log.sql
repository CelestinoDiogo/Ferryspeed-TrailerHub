-- Ferryspeed TrailerHub - Migration 080
-- Additive send log for automatic Daily Operations reports.
-- A scheduled row is claimed before Gmail send. One scheduled row per
-- report_key + Guernsey occurrence date, including failed, so a timeout
-- or worker retry cannot send a second automatic email.
-- Test sends use send_kind = 'test' and must not use the scheduled date key.
-- This migration is not applied by application code.

begin;

create table if not exists public.automatic_report_send_log (
  id uuid primary key default gen_random_uuid(),
  report_key text not null,
  occurrence_key text not null,
  send_kind text not null,
  status text not null,
  provider_message_id text,
  claimed_at timestamptz,
  sent_at timestamptz,
  error_code text,
  created_at timestamptz not null default now(),
  constraint automatic_report_send_log_report_key_check
    check (char_length(btrim(report_key)) > 0),
  constraint automatic_report_send_log_occurrence_key_check
    check (char_length(btrim(occurrence_key)) > 0),
  constraint automatic_report_send_log_send_kind_check
    check (send_kind in ('scheduled', 'test')),
  constraint automatic_report_send_log_status_check
    check (status in ('claimed', 'sent', 'failed'))
);

create unique index if not exists automatic_report_send_log_scheduled_occurrence_uidx
  on public.automatic_report_send_log (report_key, occurrence_key)
  where send_kind = 'scheduled';

comment on table public.automatic_report_send_log is
  'Idempotency log for automatic reports. Scheduled Daily Operations uses the Guernsey YYYY-MM-DD as occurrence_key. Test sends use a distinct test:<id> key and do not consume the scheduled day.';

alter table public.automatic_report_send_log enable row level security;

drop policy if exists "Active administrators can read automatic report send log" on public.automatic_report_send_log;

create policy "Active administrators can read automatic report send log"
  on public.automatic_report_send_log
  for select
  to authenticated
  using (public.is_active_operational_staff(array['administrator']));

revoke all privileges on table public.automatic_report_send_log from public;
revoke all privileges on table public.automatic_report_send_log from anon;
revoke all privileges on table public.automatic_report_send_log from authenticated;

grant select on table public.automatic_report_send_log to authenticated;
grant all privileges on table public.automatic_report_send_log to service_role;

commit;
