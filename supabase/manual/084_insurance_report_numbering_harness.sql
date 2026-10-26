-- Ferryspeed TrailerHub - migration 084 SQL harness.
-- This is not a migration. Do not run it on production.
-- It inserts disposable rows and rolls the transaction back.
--
-- Prerequisites:
--   Migrations 082, 083, and 084 are applied on a disposable database.
--   The session is table owner or superuser.
--
-- Start the session with:
--   select set_config('ferryspeed.allow_084_harness', 'scratch', false);
--
-- Two real sessions are still required for the concurrency case at the bottom.
-- The single session below proves idempotency, rollback, uniqueness, signing,
-- permissions, and historical-row preservation.

begin;

do $harness$
declare
  v_operation uuid := '08400000-0000-4000-8000-000000000084';
  v_trailer_a uuid := '08400000-0000-4000-8000-0000000000a1';
  v_trailer_b uuid := '08400000-0000-4000-8000-0000000000b2';
  v_trailer_c uuid := '08400000-0000-4000-8000-0000000000c3';
  v_trailer_d uuid := '08400000-0000-4000-8000-0000000000d4';
  v_report_a uuid := '08400000-0000-4000-8000-000000000aa1';
  v_report_b uuid := '08400000-0000-4000-8000-000000000bb2';
  v_report_c uuid := '08400000-0000-4000-8000-000000000cc3';
  v_report_d uuid := '08400000-0000-4000-8000-000000000dd4';
  v_year text;
  v_counter_before integer;
  v_counter_after integer;
  v_first text;
  v_second text;
  v_other text;
  v_prefix text;
  v_def text;
  v_historical_changed integer;
begin
  if coalesce(pg_catalog.current_setting('ferryspeed.allow_084_harness', true), '') <> 'scratch' then
    raise exception '084 harness refused. Set ferryspeed.allow_084_harness to scratch on a disposable database.';
  end if;

  v_def := pg_catalog.pg_get_functiondef('public.allocate_insurance_report_reference(uuid,uuid)'::pg_catalog.regprocedure);
  if v_def not ilike '%security definer%' then
    raise exception 'FAIL: allocator is not security definer.';
  end if;
  if position('for update' in pg_catalog.lower(v_def)) = 0
    or position('on conflict (year)' in pg_catalog.lower(v_def)) = 0
    or position('for update' in pg_catalog.lower(v_def)) > position('on conflict (year)' in pg_catalog.lower(v_def)) then
    raise exception 'FAIL: allocator does not lock the report before the yearly counter.';
  end if;
  if position('nextval' in pg_catalog.lower(v_def)) > 0 then
    raise exception 'FAIL: allocator uses a sequence.';
  end if;
  if position('europe/guernsey' in pg_catalog.lower(v_def)) = 0 then
    raise exception 'FAIL: allocator does not use Europe/Guernsey.';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_proc as proc
    join pg_catalog.pg_namespace as namespace on namespace.oid = proc.pronamespace
    where namespace.nspname = 'public'
      and proc.proname = 'allocate_insurance_report_reference'
      and proc.prosecdef
      and proc.proconfig @> array['search_path=pg_catalog, public']::text[]
  ) then
    raise exception 'FAIL: allocator search_path or definer flag is missing.';
  end if;

  if exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticated') then
    if pg_catalog.has_column_privilege('authenticated', 'public.insurance_damage_reports', 'report_reference', 'UPDATE')
      or pg_catalog.has_column_privilege('authenticated', 'public.insurance_damage_reports', 'report_reference', 'INSERT') then
      raise exception 'FAIL: authenticated can write report_reference.';
    end if;
    if not pg_catalog.has_column_privilege('authenticated', 'public.insurance_damage_reports', 'status', 'UPDATE')
      or not pg_catalog.has_column_privilege('authenticated', 'public.insurance_damage_reports', 'updated_at', 'UPDATE')
      or not pg_catalog.has_column_privilege('authenticated', 'public.insurance_damage_reports', 'incident_number', 'UPDATE')
      or not pg_catalog.has_column_privilege('authenticated', 'public.insurance_damage_reports', 'quay_responsible', 'UPDATE')
      or not pg_catalog.has_table_privilege('authenticated', 'public.insurance_damage_reports', 'SELECT')
      or not pg_catalog.has_table_privilege('authenticated', 'public.insurance_damage_reports', 'DELETE') then
      raise exception 'FAIL: authenticated lost a pending-report permission.';
    end if;
    if pg_catalog.has_table_privilege('authenticated', 'public.insurance_report_number_counters', 'SELECT')
      or pg_catalog.has_table_privilege('authenticated', 'public.insurance_report_number_counters', 'UPDATE')
      or pg_catalog.has_function_privilege('authenticated', 'public.allocate_insurance_report_reference(uuid,uuid)', 'EXECUTE')
      or pg_catalog.has_function_privilege('authenticated', 'public.sign_insurance_damage_report(uuid,uuid,text,text,boolean,text,text,text)', 'EXECUTE') then
      raise exception 'FAIL: authenticated can read the counter, allocate, or sign.';
    end if;
  end if;

  if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
    if not pg_catalog.has_function_privilege('service_role', 'public.allocate_insurance_report_reference(uuid,uuid)', 'EXECUTE')
      or not pg_catalog.has_function_privilege('service_role', 'public.sign_insurance_damage_report(uuid,uuid,text,text,boolean,text,text,text)', 'EXECUTE') then
      raise exception 'FAIL: service_role cannot execute numbering or signing.';
    end if;
    if pg_catalog.has_table_privilege('service_role', 'public.insurance_report_number_counters', 'UPDATE') then
      raise exception 'FAIL: service_role can update the counter directly.';
    end if;
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_class as relation
    join pg_catalog.pg_namespace as namespace on namespace.oid = relation.relnamespace
    where namespace.nspname = 'public'
      and relation.relname = 'insurance_report_number_counters'
      and relation.relrowsecurity
  ) then
    raise exception 'FAIL: counter RLS is not enabled.';
  end if;

  create temporary table harness_signed_before on commit drop as
  select
    id,
    report_reference,
    pdf_storage_path,
    signature_storage_path,
    signer_name,
    status,
    incident_number,
    quay_responsible
  from public.insurance_damage_reports
  where status = 'signed';

  v_year := extract(year from (pg_catalog.now() at time zone 'Europe/Guernsey'))::text;
  select counter.last_value
    into v_counter_before
  from public.insurance_report_number_counters as counter
  where counter.year = v_year::integer;

  insert into public.vessel_operations (id, vessel_name)
  values (v_operation, '084 HARNESS VESSEL');

  insert into public.vessel_operation_trailers (id, vessel_operation_id, trailer_number)
  values
    (v_trailer_a, v_operation, '084HARNESS-A'),
    (v_trailer_b, v_operation, '084HARNESS-B'),
    (v_trailer_c, v_operation, '084HARNESS-C'),
    (v_trailer_d, v_operation, '084HARNESS-D');

  insert into public.insurance_damage_reports (
    id, vessel_trailer_id, vessel_operation_id, status, signer_name
  ) values
    (v_report_a, v_trailer_a, v_operation, 'pending_signature', null),
    (v_report_b, v_trailer_b, v_operation, 'pending_signature', null),
    (v_report_c, v_trailer_c, v_operation, 'pending_signature', null);

  insert into public.insurance_damage_reports (
    id,
    vessel_trailer_id,
    vessel_operation_id,
    status,
    report_reference,
    signer_name,
    signature_storage_path,
    pdf_storage_path
  ) values (
    v_report_d,
    v_trailer_d,
    v_operation,
    'signed',
    'IDR-HISTOR01-TEST',
    'Historical Signer',
    'insurance-reports/' || v_operation::text || '/' || v_trailer_d::text || '/IDR-HISTOR01-TEST/signature.png',
    'insurance-reports/' || v_operation::text || '/' || v_trailer_d::text || '/IDR-HISTOR01-TEST/report.pdf'
  );

  insert into public.insurance_damage_marks (
    report_id, vessel_trailer_id, diagram_view, position_x, position_y, severity, description
  ) values
    (v_report_a, v_trailer_a, 'left', 0.25, 0.40, 'minor', 'Harness mark A'),
    (v_report_b, v_trailer_b, 'rear', 0.50, 0.50, 'major', 'Harness mark B'),
    (v_report_c, v_trailer_c, 'front', 0.50, 0.40, 'minor', 'Harness mark C');

  begin
    update public.insurance_damage_reports
    set incident_number = ''
    where id = v_report_a;
    raise exception 'FAIL: blank incident number was accepted.';
  exception
    when check_violation then
      null;
  end;

  begin
    update public.insurance_damage_reports
    set quay_responsible = ' '
    where id = v_report_a;
    raise exception 'FAIL: blank quay responsible was accepted.';
  exception
    when check_violation then
      null;
  end;

  update public.insurance_damage_reports
  set incident_number = null,
      quay_responsible = null,
      updated_at = pg_catalog.now(),
      updated_by = '084 harness'
  where id = v_report_a
    and status = 'pending_signature';

  begin
    perform public.allocate_insurance_report_reference(v_report_a, v_operation);
    raise exception 'rollback allocation probe';
  exception
    when others then
      if sqlerrm <> 'rollback allocation probe' then
        raise;
      end if;
  end;

  if exists (
    select 1
    from public.insurance_damage_reports
    where id = v_report_a
      and report_reference is not null
  ) then
    raise exception 'FAIL: rolled-back allocation stored a reference.';
  end if;

  select counter.last_value
    into v_counter_after
  from public.insurance_report_number_counters as counter
  where counter.year = v_year::integer;

  if v_counter_after is distinct from v_counter_before then
    raise exception 'FAIL: rolled-back allocation changed the yearly counter.';
  end if;

  v_first := public.allocate_insurance_report_reference(v_report_a, v_operation);
  v_second := public.allocate_insurance_report_reference(v_report_a, v_operation);
  if v_first <> v_second or v_first !~ ('^FTH-DR-' || v_year || '-[0-9]{4,}$') then
    raise exception 'FAIL: retry did not reuse the first reference.';
  end if;

  select counter.last_value
    into v_counter_after
  from public.insurance_report_number_counters as counter
  where counter.year = v_year::integer;

  v_other := public.allocate_insurance_report_reference(v_report_b, v_operation);
  if v_other = v_first or v_other !~ ('^FTH-DR-' || v_year || '-[0-9]{4,}$') then
    raise exception 'FAIL: two reports received the same reference.';
  end if;

  if (
    select counter.last_value
    from public.insurance_report_number_counters as counter
    where counter.year = v_year::integer
  ) <> v_counter_after + 1 then
    raise exception 'FAIL: the second report did not take the next yearly number.';
  end if;

  begin
    update public.insurance_damage_reports
    set report_reference = v_first
    where id = v_report_b;
    raise exception 'FAIL: duplicate reference was accepted.';
  exception
    when unique_violation then
      null;
  end;

  begin
    perform public.allocate_insurance_report_reference(v_report_d, v_operation);
    raise exception 'FAIL: signed report was numbered again.';
  exception
    when others then
      if sqlerrm <> 'This insurance report is signed and cannot be changed.' then
        raise;
      end if;
  end;

  if (
    select report.report_reference
    from public.insurance_damage_reports as report
    where report.id = v_report_d
  ) <> 'IDR-HISTOR01-TEST' then
    raise exception 'FAIL: signed historical reference changed.';
  end if;

  begin
    perform public.sign_insurance_damage_report(
      v_report_c,
      v_operation,
      'Harness Signer',
      '084 harness',
      true,
      'FTH-DR-' || v_year || '-0099',
      'insurance-reports/' || v_operation::text || '/' || v_trailer_c::text || '/FTH-DR-' || v_year || '-0099/signature.png',
      'insurance-reports/' || v_operation::text || '/' || v_trailer_c::text || '/FTH-DR-' || v_year || '-0099/report.pdf'
    );
    raise exception 'FAIL: client-supplied FTH reference was accepted.';
  exception
    when others then
      if sqlerrm <> 'The insurance report reference is not valid.' then
        raise;
      end if;
  end;

  v_prefix := 'insurance-reports/' || v_operation::text || '/' || v_trailer_c::text || '/IDR-HARNESS1-C003/';
  perform public.sign_insurance_damage_report(
    v_report_c,
    v_operation,
    'Harness Signer',
    '084 harness',
    true,
    'IDR-HARNESS1-C003',
    v_prefix || 'signature.png',
    v_prefix || 'report.pdf'
  );

  v_prefix := 'insurance-reports/' || v_operation::text || '/' || v_trailer_a::text || '/' || v_first || '/';
  perform public.sign_insurance_damage_report(
    v_report_a,
    v_operation,
    'Harness Signer',
    '084 harness',
    true,
    v_first,
    v_prefix || 'signature.png',
    v_prefix || 'report.pdf'
  );

  begin
    perform public.sign_insurance_damage_report(
      v_report_a,
      v_operation,
      'Harness Signer',
      '084 harness',
      true,
      v_first,
      v_prefix || 'signature.png',
      v_prefix || 'report.pdf'
    );
    raise exception 'FAIL: signed report was signed again.';
  exception
    when others then
      if sqlerrm <> 'This insurance report is signed and cannot be changed.' then
        raise;
      end if;
  end;

  if (
    select report.report_reference || '|' || report.pdf_storage_path
    from public.insurance_damage_reports as report
    where report.id = v_report_a
  ) <> v_first || '|' || v_prefix || 'report.pdf' then
    raise exception 'FAIL: signed FTH reference or PDF path changed after the second sign.';
  end if;

  select count(*)
    into v_historical_changed
  from harness_signed_before as before
  join public.insurance_damage_reports as report on report.id = before.id
  where report.report_reference is distinct from before.report_reference
    or report.pdf_storage_path is distinct from before.pdf_storage_path
    or report.signature_storage_path is distinct from before.signature_storage_path
    or report.signer_name is distinct from before.signer_name
    or report.status is distinct from before.status
    or report.incident_number is distinct from before.incident_number
    or report.quay_responsible is distinct from before.quay_responsible;

  if v_historical_changed <> 0 then
    raise exception 'FAIL: an existing signed report was modified.';
  end if;

  if (
    select report.report_reference || '|' || report.pdf_storage_path
    from public.insurance_damage_reports as report
    where report.id = v_report_d
  ) <> 'IDR-HISTOR01-TEST|insurance-reports/' || v_operation::text || '/' || v_trailer_d::text || '/IDR-HISTOR01-TEST/report.pdf' then
    raise exception 'FAIL: harness historical PDF path changed.';
  end if;
end;
$harness$;

rollback;

-- Concurrent allocation, two sessions on a disposable database.
-- Session 1:
--   begin;
--   select public.allocate_insurance_report_reference(:'report_one'::uuid, :'operation'::uuid);
-- Session 2, before session 1 commits:
--   begin;
--   select public.allocate_insurance_report_reference(:'report_two'::uuid, :'operation'::uuid);
-- Commit both. The references must differ and the year counter must increase by 2.
-- Repeat both calls against report_one. Both must return report_one's stored reference.
