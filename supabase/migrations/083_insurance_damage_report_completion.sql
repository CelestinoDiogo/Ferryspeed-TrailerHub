-- Ferryspeed TrailerHub - Migration 083
-- Signs an insurance damage report in one step and keeps insurance email
-- claims separate from the operational damage_report email and from
-- claim_damage_report_send. Does not change inspection rows or photo files.
-- This migration is not applied by application code.

begin;

alter table public.insurance_damage_reports
  add column if not exists signer_name text,
  add column if not exists report_reference text;

create unique index if not exists insurance_damage_reports_reference_uidx
  on public.insurance_damage_reports (report_reference)
  where report_reference is not null;

create table if not exists public.insurance_damage_email_claims (
  report_id uuid primary key references public.insurance_damage_reports(id) on delete restrict,
  status text not null,
  claimed_at timestamptz not null default pg_catalog.now(),
  provider_message_id text,
  error_code text,
  sent_at timestamptz,
  sent_by text,
  created_at timestamptz not null default pg_catalog.now(),
  constraint insurance_damage_email_claims_status_check
    check (status in ('claimed', 'sent', 'failed', 'unconfirmed'))
);

comment on table public.insurance_damage_email_claims is
  'One send claim for a signed insurance PDF. This is not automatic_report_send_log and it does not use the operational damage email claim.';

alter table public.operational_email_send_history
  drop constraint if exists operational_email_send_history_kind_check;

alter table public.operational_email_send_history
  add constraint operational_email_send_history_kind_check
  check (email_kind in ('damage_report', 'vessel_report', 'insurance_damage_report'));

alter table public.operational_email_send_history
  drop constraint if exists operational_email_send_history_status_check;

alter table public.operational_email_send_history
  add constraint operational_email_send_history_status_check
  check (delivery_status in ('queued', 'sent', 'failed', 'unconfirmed'));

create or replace function public.sign_insurance_damage_report(
  p_report_id uuid,
  p_vessel_operation_id uuid,
  p_signer_name text,
  p_operator text,
  p_confirm boolean,
  p_report_reference text,
  p_signature_storage_path text,
  p_pdf_storage_path text
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_trailer_id uuid;
  v_vessel_trailer_id uuid;
  v_trailer_number text;
  v_status text;
  v_mark_count integer;
  v_prefix text;
  v_signer text;
  v_operator text;
  v_reference text;
begin
  if coalesce(p_confirm, false) is not true then
    raise exception 'Signing requires explicit confirmation.';
  end if;

  v_signer := btrim(coalesce(p_signer_name, ''));
  v_operator := nullif(btrim(coalesce(p_operator, '')), '');
  v_reference := upper(btrim(coalesce(p_report_reference, '')));

  if char_length(v_signer) < 2 or char_length(v_signer) > 120 then
    raise exception 'A signer name is required.';
  end if;

  if v_reference !~ '^IDR-[A-Z0-9]{8}-[A-Z0-9]{4}$' then
    raise exception 'The insurance report reference is not valid.';
  end if;

  if p_signature_storage_path like '%..%' or p_pdf_storage_path like '%..%' then
    raise exception 'The insurance report file path is not valid.';
  end if;

  select report.vessel_trailer_id, report.status
    into v_vessel_trailer_id, v_status
  from public.insurance_damage_reports as report
  where report.id = p_report_id
    and report.vessel_operation_id = p_vessel_operation_id
  for update;

  if not found then
    raise exception 'The insurance report was not found.';
  end if;

  if v_status = 'signed' then
    raise exception 'This insurance report is signed and cannot be changed.';
  end if;

  if v_status <> 'pending_signature' then
    raise exception 'Only a pending insurance report can be signed.';
  end if;

  select count(*)
    into v_mark_count
  from public.insurance_damage_marks as mark
  where mark.report_id = p_report_id;

  if v_mark_count < 1 then
    raise exception 'Add at least one damage mark before signing.';
  end if;

  v_prefix := 'insurance-reports/' || p_vessel_operation_id::text || '/' || v_vessel_trailer_id::text || '/' || v_reference || '/';

  if p_signature_storage_path <> v_prefix || 'signature.png' then
    raise exception 'The signature file is not stored for this report.';
  end if;

  if p_pdf_storage_path <> v_prefix || 'report.pdf' then
    raise exception 'The insurance PDF is not stored for this report.';
  end if;

  update public.insurance_damage_reports
  set status = 'signed',
      signer_name = v_signer,
      signed_by = v_operator,
      signed_at = pg_catalog.now(),
      report_reference = v_reference,
      signature_storage_path = p_signature_storage_path,
      pdf_storage_path = p_pdf_storage_path,
      updated_at = pg_catalog.now(),
      updated_by = v_operator
  where id = p_report_id
    and status = 'pending_signature';

  if not found then
    raise exception 'This insurance report is signed and cannot be changed.';
  end if;

  select trailer.trailer_id, trailer.trailer_number
    into v_trailer_id, v_trailer_number
  from public.vessel_operation_trailers as trailer
  where trailer.id = v_vessel_trailer_id;

  if nullif(btrim(coalesce(v_trailer_number, '')), '') is not null then
    insert into public.trailer_activity_log (
      trailer_id,
      trailer_number,
      event_type,
      event_title,
      event_description,
      source_module,
      source_record_id,
      new_status,
      performed_by
    ) values (
      v_trailer_id,
      v_trailer_number,
      'insurance_damage_signed',
      'Insurance damage report signed',
      'The insurance report was signed. The inspection damage record was not changed.',
      'inspection',
      p_report_id,
      'signed',
      v_operator
    );
  end if;

  return p_report_id;
end;
$$;

comment on function public.sign_insurance_damage_report(uuid, uuid, text, text, boolean, text, text, text) is
  'Signs one pending insurance report and stores its PDF and signature paths. Does not change inspection damage rows or send email.';

revoke all privileges on function public.sign_insurance_damage_report(uuid, uuid, text, text, boolean, text, text, text) from public;
revoke all privileges on function public.sign_insurance_damage_report(uuid, uuid, text, text, boolean, text, text, text) from anon;
revoke all privileges on function public.sign_insurance_damage_report(uuid, uuid, text, text, boolean, text, text, text) from authenticated;
grant execute on function public.sign_insurance_damage_report(uuid, uuid, text, text, boolean, text, text, text) to service_role;

create or replace function public.claim_insurance_damage_email(
  p_report_id uuid,
  p_resend boolean,
  p_acknowledge_uncertain boolean
) returns timestamptz
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_status text;
  v_pdf text;
  v_claim_status text;
  v_claimed_at timestamptz;
  v_now timestamptz := pg_catalog.now();
  v_lease interval := interval '180 seconds';
begin
  select report.status, report.pdf_storage_path
    into v_status, v_pdf
  from public.insurance_damage_reports as report
  where report.id = p_report_id
  for update;

  if not found or v_status <> 'signed' or nullif(btrim(coalesce(v_pdf, '')), '') is null then
    return null;
  end if;

  select claim.status, claim.claimed_at
    into v_claim_status, v_claimed_at
  from public.insurance_damage_email_claims as claim
  where claim.report_id = p_report_id
  for update;

  if not found then
    begin
      insert into public.insurance_damage_email_claims (report_id, status, claimed_at)
      values (p_report_id, 'claimed', v_now)
      returning claimed_at into v_claimed_at;
      return v_claimed_at;
    exception
      when unique_violation then
        select claim.status, claim.claimed_at
          into v_claim_status, v_claimed_at
        from public.insurance_damage_email_claims as claim
        where claim.report_id = p_report_id
        for update;
    end;
  end if;

  if v_claim_status = 'sent' and coalesce(p_resend, false) is not true then
    return null;
  end if;

  if v_claim_status = 'claimed' and v_claimed_at is not null and v_claimed_at >= v_now - v_lease then
    return null;
  end if;

  if v_claim_status in ('claimed', 'unconfirmed') and coalesce(p_acknowledge_uncertain, false) is not true then
    return null;
  end if;

  update public.insurance_damage_email_claims
  set status = 'claimed',
      claimed_at = v_now,
      error_code = null
  where report_id = p_report_id
  returning claimed_at into v_claimed_at;

  return v_claimed_at;
end;
$$;

comment on function public.claim_insurance_damage_email(uuid, boolean, boolean) is
  'Claims one signed insurance PDF email. It does not call claim_damage_report_send and does not read operational damage email rows.';

revoke all privileges on function public.claim_insurance_damage_email(uuid, boolean, boolean) from public;
revoke all privileges on function public.claim_insurance_damage_email(uuid, boolean, boolean) from anon;
revoke all privileges on function public.claim_insurance_damage_email(uuid, boolean, boolean) from authenticated;
grant execute on function public.claim_insurance_damage_email(uuid, boolean, boolean) to service_role;

create or replace function public.complete_insurance_damage_email(
  p_report_id uuid,
  p_claimed_at timestamptz,
  p_outcome text,
  p_provider_message_id text,
  p_error_code text,
  p_operator text,
  p_recipients jsonb,
  p_subject text
) returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_report public.insurance_damage_reports%rowtype;
  v_trailer_number text;
  v_history_status text;
begin
  if p_outcome not in ('sent', 'failed', 'unconfirmed') then
    return 'lost';
  end if;

  update public.insurance_damage_email_claims
  set status = p_outcome,
      provider_message_id = case when p_outcome = 'sent' then nullif(btrim(coalesce(p_provider_message_id, '')), '') else null end,
      error_code = case when p_outcome = 'sent' then null else nullif(btrim(coalesce(p_error_code, '')), '') end,
      sent_at = case when p_outcome = 'sent' then pg_catalog.now() else null end,
      sent_by = nullif(btrim(coalesce(p_operator, '')), '')
  where report_id = p_report_id
    and status = 'claimed'
    and claimed_at = p_claimed_at;

  if not found then
    return 'lost';
  end if;

  select report.*
    into v_report
  from public.insurance_damage_reports as report
  where report.id = p_report_id;

  select trailer.trailer_number
    into v_trailer_number
  from public.vessel_operation_trailers as trailer
  where trailer.id = v_report.vessel_trailer_id;

  v_history_status := case when p_outcome = 'unconfirmed' then 'unconfirmed' else p_outcome end;

  insert into public.operational_email_send_history (
    email_kind,
    vessel_operation_id,
    vessel_trailer_id,
    trailer_number,
    subject,
    recipients,
    cc,
    photo_ids,
    delivery_status,
    provider_message_id,
    error_code,
    sent_at,
    sent_by
  ) values (
    'insurance_damage_report',
    v_report.vessel_operation_id,
    v_report.vessel_trailer_id,
    v_trailer_number,
    btrim(p_subject),
    coalesce(p_recipients, '[]'::jsonb),
    '[]'::jsonb,
    '[]'::jsonb,
    v_history_status,
    case when p_outcome = 'sent' then nullif(btrim(coalesce(p_provider_message_id, '')), '') else null end,
    case when p_outcome = 'sent' then null else nullif(btrim(coalesce(p_error_code, '')), '') end,
    case when p_outcome = 'sent' then pg_catalog.now() else null end,
    nullif(btrim(coalesce(p_operator, '')), '')
  );

  return 'updated';
end;
$$;

comment on function public.complete_insurance_damage_email(uuid, timestamptz, text, text, text, text, jsonb, text) is
  'Records the insurance PDF email outcome for the matching claim only. Unconfirmed is not stored as a failure.';

revoke all privileges on function public.complete_insurance_damage_email(uuid, timestamptz, text, text, text, text, jsonb, text) from public;
revoke all privileges on function public.complete_insurance_damage_email(uuid, timestamptz, text, text, text, text, jsonb, text) from anon;
revoke all privileges on function public.complete_insurance_damage_email(uuid, timestamptz, text, text, text, text, jsonb, text) from authenticated;
grant execute on function public.complete_insurance_damage_email(uuid, timestamptz, text, text, text, text, jsonb, text) to service_role;

alter table public.insurance_damage_email_claims enable row level security;

revoke all privileges on table public.insurance_damage_email_claims from public;
revoke all privileges on table public.insurance_damage_email_claims from anon;
revoke all privileges on table public.insurance_damage_email_claims from authenticated;
grant all privileges on table public.insurance_damage_email_claims to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'insurance-damage-reports',
  'insurance-damage-reports',
  false,
  8388608,
  array['image/png', 'application/pdf']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

comment on column public.insurance_damage_reports.signature_storage_path is
  'Object path in the private insurance-damage-reports bucket. No authenticated storage policy grants SELECT, INSERT, UPDATE, DELETE, or LIST.';

comment on column public.insurance_damage_reports.pdf_storage_path is
  'Object path in the private insurance-damage-reports bucket. Server-side service-role access is the only storage path.';

commit;
