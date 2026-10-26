-- Ferryspeed TrailerHub - Migration 084
-- Adds incident and quay fields, and a transaction-safe yearly report number.
-- Does not update existing report rows, marks, inspections, photographs,
-- email claims, or stored PDF paths.
-- This migration is not applied by application code.

begin;

alter table public.insurance_damage_reports
  add column if not exists incident_number text,
  add column if not exists quay_responsible text;

alter table public.insurance_damage_reports
  drop constraint if exists insurance_damage_reports_incident_number_check;

alter table public.insurance_damage_reports
  add constraint insurance_damage_reports_incident_number_check
  check (
    incident_number is null
    or (
      char_length(incident_number) between 1 and 80
      and incident_number = btrim(incident_number)
    )
  );

alter table public.insurance_damage_reports
  drop constraint if exists insurance_damage_reports_quay_responsible_check;

alter table public.insurance_damage_reports
  add constraint insurance_damage_reports_quay_responsible_check
  check (
    quay_responsible is null
    or (
      char_length(quay_responsible) between 1 and 120
      and quay_responsible = btrim(quay_responsible)
    )
  );

comment on column public.insurance_damage_reports.incident_number is
  'Optional incident number. Null until an operator records one. Existing rows are not backfilled.';

comment on column public.insurance_damage_reports.quay_responsible is
  'Optional quay responsible name. Null until an operator records one. Existing rows are not backfilled.';

create table if not exists public.insurance_report_number_counters (
  year integer primary key,
  last_value integer not null,
  updated_at timestamptz not null default pg_catalog.now(),
  constraint insurance_report_number_counters_year_check
    check (year between 2000 and 9999),
  constraint insurance_report_number_counters_last_value_check
    check (last_value >= 1)
);

comment on table public.insurance_report_number_counters is
  'One counter row per Europe/Guernsey year. The increment is undone if the allocating transaction rolls back. This is not a PostgreSQL sequence.';

alter table public.insurance_report_number_counters enable row level security;

revoke all privileges on table public.insurance_report_number_counters from public;
revoke all privileges on table public.insurance_report_number_counters from anon;
revoke all privileges on table public.insurance_report_number_counters from authenticated;
revoke all privileges on table public.insurance_report_number_counters from service_role;

-- Table-level UPDATE also grants every column, including report_reference.
-- Replace it with column grants that omit report_reference so a pending-report
-- update can still change the fields the form writes.
revoke insert, update on table public.insurance_damage_reports from authenticated;

grant insert (
  id,
  vessel_trailer_id,
  vessel_operation_id,
  status,
  created_at,
  updated_at,
  created_by,
  updated_by,
  signed_at,
  signed_by,
  signature_storage_path,
  pdf_storage_path,
  signer_name,
  incident_number,
  quay_responsible
), update (
  id,
  vessel_trailer_id,
  vessel_operation_id,
  status,
  created_at,
  updated_at,
  created_by,
  updated_by,
  signed_at,
  signed_by,
  signature_storage_path,
  pdf_storage_path,
  signer_name,
  incident_number,
  quay_responsible
) on table public.insurance_damage_reports to authenticated;

create or replace function public.allocate_insurance_report_reference(
  p_report_id uuid,
  p_vessel_operation_id uuid
) returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_status text;
  v_existing text;
  v_year integer;
  v_value integer;
  v_reference text;
begin
  -- Lock the report before the counter so two callers of the same report
  -- cannot each take a new number.
  select report.status, report.report_reference
    into v_status, v_existing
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
    raise exception 'Only a pending insurance report can be numbered.';
  end if;

  if v_existing is not null then
    return v_existing;
  end if;

  v_year := extract(year from (pg_catalog.now() at time zone 'Europe/Guernsey'))::integer;

  insert into public.insurance_report_number_counters as counter (year, last_value)
  values (v_year, 1)
  on conflict (year) do update
  set last_value = counter.last_value + 1,
      updated_at = pg_catalog.now()
  returning counter.last_value into v_value;

  v_reference := 'FTH-DR-' || v_year::text || '-' || pg_catalog.lpad(v_value::text, 4, '0');

  update public.insurance_damage_reports
  set report_reference = v_reference,
      updated_at = pg_catalog.now()
  where id = p_report_id
    and vessel_operation_id = p_vessel_operation_id
    and status = 'pending_signature'
    and report_reference is null;

  if not found then
    raise exception 'The insurance report number could not be stored.';
  end if;

  return v_reference;
end;
$$;

comment on function public.allocate_insurance_report_reference(uuid, uuid) is
  'Stores one FTH-DR-YYYY-0001 reference on a pending report. A later call returns the stored reference. A signed report is rejected.';

revoke all privileges on function public.allocate_insurance_report_reference(uuid, uuid) from public;
revoke all privileges on function public.allocate_insurance_report_reference(uuid, uuid) from anon;
revoke all privileges on function public.allocate_insurance_report_reference(uuid, uuid) from authenticated;
grant execute on function public.allocate_insurance_report_reference(uuid, uuid) to service_role;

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
  v_stored_reference text;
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

  if p_signature_storage_path like '%..%' or p_pdf_storage_path like '%..%' then
    raise exception 'The insurance report file path is not valid.';
  end if;

  select report.vessel_trailer_id, report.status, report.report_reference
    into v_vessel_trailer_id, v_status, v_stored_reference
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

  -- A stored reference wins. A null reference still accepts the current
  -- application's IDR value. A client-supplied FTH number is rejected.
  if v_stored_reference is null then
    if v_reference !~ '^IDR-[A-Z0-9]{8}-[A-Z0-9]{4}$' then
      raise exception 'The insurance report reference is not valid.';
    end if;
  elsif v_reference <> v_stored_reference
    or (
      v_stored_reference !~ '^IDR-[A-Z0-9]{8}-[A-Z0-9]{4}$'
      and v_stored_reference !~ '^FTH-DR-[0-9]{4}-[0-9]{4,}$'
    ) then
    raise exception 'The insurance report reference is not valid.';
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

commit;
