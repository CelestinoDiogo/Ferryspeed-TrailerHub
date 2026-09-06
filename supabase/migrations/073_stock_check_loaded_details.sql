-- Migration 073 — Stock Check Empty → Loaded can record optional trailer load details
-- in the same protected correction transaction.
-- Additive. Does not edit 066, 068, or 069 in place.
-- Does not add trailer columns.
--
-- Reuses:
--   trailers.consignee
--   trailers.customer
--   trailers.load_description
--   trailers.container_number
--   trailers.notes
--
-- Omitted JSON keys (and blank strings) leave existing values unchanged.
-- Loaded → Empty ignores p_load_details so cargo fields are never cleared here.
-- already_applied load_status still applies supplied load details.
--
-- CRITICAL: drop superseded signatures before CREATE so PostgREST has
-- exactly one live callable signature (069 ambiguity lesson).

begin;

drop function if exists public.apply_trailer_load_status_correction(uuid, text, text, text, text, text, uuid, uuid);
drop function if exists public.apply_trailer_load_status_correction(uuid, text, text, text, text, text, uuid, uuid, jsonb);
drop function if exists public.correct_stock_check_trailer_load_status(uuid, uuid, text, text, text, text);
drop function if exists public.correct_stock_check_trailer_load_status(uuid, uuid, text, text, text, text, jsonb);

create or replace function public.apply_trailer_load_status_correction(
  p_trailer_id uuid,
  p_expected_current text,
  p_new_load_status text,
  p_reason text,
  p_performed_by text,
  p_source_module text,
  p_stock_check_id uuid,
  p_stock_check_item_id uuid,
  p_load_details jsonb default '{}'::jsonb
)
returns table (
  trailer_id uuid,
  trailer_number text,
  previous_load_status text,
  new_load_status text,
  already_applied boolean,
  occurred_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_trailer record;
  v_expected text := initcap(lower(trim(coalesce(p_expected_current, ''))));
  v_new_load_status text := initcap(lower(trim(coalesce(p_new_load_status, ''))));
  v_reason text := nullif(trim(p_reason), '');
  v_actor text := coalesce(nullif(trim(p_performed_by), ''), 'TrailerHub User');
  v_source_module text := coalesce(nullif(trim(p_source_module), ''), 'operations');
  v_blocking_export_id uuid;
  v_blocking_delivery_id uuid;
  v_blocking_stock_check_id uuid;
  v_blocking_item_id uuid;
  v_raw jsonb;
  v_status_changed boolean;
  v_apply_consignee boolean := false;
  v_apply_customer boolean := false;
  v_apply_description boolean := false;
  v_apply_container boolean := false;
  v_apply_notes boolean := false;
  v_new_consignee text;
  v_new_customer text;
  v_new_description text;
  v_new_container text;
  v_new_notes text;
  v_changed_keys text[] := '{}';
  v_short jsonb := '{}'::jsonb;
  v_event_description text;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']) then
    raise exception 'Trailer correction permission denied.';
  end if;

  if v_expected not in ('Empty', 'Loaded') then
    raise exception 'Expected load status must be Empty or Loaded.';
  end if;

  if v_new_load_status not in ('Empty', 'Loaded') then
    raise exception 'Physical load status must be Empty or Loaded.';
  end if;

  if v_source_module not in ('operations', 'stock_check') then
    raise exception 'Load status correction source is not permitted.';
  end if;

  select t.id, t.trailer_number, t.load_status, t.compound_position, t.customer, t.consignee,
         t.container_number, t.load_description, t.notes, t.is_local, t.operational_status, t.departure_date
  into v_trailer
  from public.trailers t
  where t.id = p_trailer_id
  for update;

  if not found then
    raise exception 'Trailer not found.';
  end if;

  if v_trailer.departure_date is not null then
    raise exception 'Departed trailers cannot have load status corrected.';
  end if;

  if coalesce(v_trailer.load_status, '') is distinct from v_expected then
    raise exception 'Current load status is %, not %.', coalesce(v_trailer.load_status, 'unknown'), v_expected;
  end if;

  select ea.id
  into v_blocking_export_id
  from public.export_allocations ea
  where ea.trailer_id = v_trailer.id
    and ea.status in ('delivered_empty', 'waiting_loading', 'collected_loaded')
  order by ea.updated_at desc nulls last
  limit 1
  for update;

  if v_blocking_export_id is not null then
    raise exception 'Load status is currently controlled by Export.';
  end if;

  select booking.id
  into v_blocking_delivery_id
  from public.delivery_bookings booking
  where booking.trailer_id = v_trailer.id
    and booking.status in ('on_delivery', 'delivered', 'waiting_collection')
  order by booking.updated_at desc nulls last
  limit 1
  for update;

  if v_blocking_delivery_id is not null then
    raise exception 'Load status is currently controlled by Delivery.';
  end if;

  select c.id, i.id
  into v_blocking_stock_check_id, v_blocking_item_id
  from public.compound_stock_check_items i
  join public.compound_stock_checks c on c.id = i.stock_check_id
  where i.trailer_id = v_trailer.id
    and c.status = 'in_progress'
  order by i.created_at asc
  limit 1
  for update of i;

  if v_blocking_stock_check_id is not null then
    if p_stock_check_id is null
      or p_stock_check_item_id is null
      or v_blocking_stock_check_id is distinct from p_stock_check_id
      or v_blocking_item_id is distinct from p_stock_check_item_id then
      raise exception 'Complete the active Stock Check before correcting load status.';
    end if;
  end if;

  v_status_changed := v_trailer.load_status is distinct from v_new_load_status;

  v_raw := case
    when v_new_load_status is distinct from 'Loaded' then '{}'::jsonb
    when p_load_details is null then '{}'::jsonb
    when jsonb_typeof(p_load_details) = 'object' then p_load_details
    else '{}'::jsonb
  end;

  if v_raw ? 'consignee' then
    v_new_consignee := nullif(trim(v_raw->>'consignee'), '');
    if v_new_consignee is not null and v_new_consignee is distinct from coalesce(v_trailer.consignee, '') then
      v_apply_consignee := true;
      v_changed_keys := array_append(v_changed_keys, 'consignee');
      v_short := v_short || jsonb_build_object('consignee', left(v_new_consignee, 80));
    end if;
  end if;

  if v_raw ? 'customer' then
    v_new_customer := nullif(trim(v_raw->>'customer'), '');
    if v_new_customer is not null and v_new_customer is distinct from coalesce(v_trailer.customer, '') then
      v_apply_customer := true;
      v_changed_keys := array_append(v_changed_keys, 'customer');
      v_short := v_short || jsonb_build_object('customer', left(v_new_customer, 80));
    end if;
  end if;

  if v_raw ? 'load_description' then
    v_new_description := nullif(trim(v_raw->>'load_description'), '');
    if v_new_description is not null and v_new_description is distinct from coalesce(v_trailer.load_description, '') then
      v_apply_description := true;
      v_changed_keys := array_append(v_changed_keys, 'load_description');
    end if;
  end if;

  if v_raw ? 'container_number' then
    v_new_container := nullif(trim(v_raw->>'container_number'), '');
    if v_new_container is not null and v_new_container is distinct from coalesce(v_trailer.container_number, '') then
      v_apply_container := true;
      v_changed_keys := array_append(v_changed_keys, 'container_number');
      v_short := v_short || jsonb_build_object('container_number', left(v_new_container, 80));
    end if;
  end if;

  if v_raw ? 'notes' then
    v_new_notes := nullif(trim(v_raw->>'notes'), '');
    if v_new_notes is not null and v_new_notes is distinct from coalesce(v_trailer.notes, '') then
      v_apply_notes := true;
      v_changed_keys := array_append(v_changed_keys, 'notes');
    end if;
  end if;

  if not v_status_changed
    and not v_apply_consignee
    and not v_apply_customer
    and not v_apply_description
    and not v_apply_container
    and not v_apply_notes then
    return query select
      v_trailer.id,
      v_trailer.trailer_number,
      v_trailer.load_status,
      v_new_load_status,
      true,
      v_now;
    return;
  end if;

  update public.trailers t
  set
    load_status = case when v_status_changed then v_new_load_status else t.load_status end,
    consignee = case when v_apply_consignee then v_new_consignee else t.consignee end,
    customer = case when v_apply_customer then v_new_customer else t.customer end,
    load_description = case when v_apply_description then v_new_description else t.load_description end,
    container_number = case when v_apply_container then v_new_container else t.container_number end,
    notes = case when v_apply_notes then v_new_notes else t.notes end
  where t.id = v_trailer.id;

  v_event_description := case
    when v_status_changed then
      format('Load status corrected from %s to %s.', v_trailer.load_status, v_new_load_status)
    else
      format('Load details updated; load status remained %s.', v_new_load_status)
  end;

  insert into public.trailer_events (
    trailer_id, trailer_number, event_type, event_description, old_value, new_value, created_by, created_at
  )
  values (
    v_trailer.id,
    v_trailer.trailer_number,
    'load_status_corrected',
    v_event_description,
    jsonb_build_object(
      'load_status', v_trailer.load_status,
      'previous_load_status', v_trailer.load_status
    ),
    jsonb_strip_nulls(
      jsonb_build_object(
        'load_status', v_new_load_status,
        'new_load_status', v_new_load_status,
        'previous_load_status', v_trailer.load_status,
        'reason', v_reason,
        'source_module', v_source_module,
        'stock_check_id', p_stock_check_id,
        'stock_check_item_id', p_stock_check_item_id,
        'changed_load_detail_keys', to_jsonb(v_changed_keys),
        'consignee', v_short->'consignee',
        'customer', v_short->'customer',
        'container_number', v_short->'container_number'
      )
    ),
    v_actor,
    v_now
  );

  insert into public.trailer_activity_log (
    trailer_id, trailer_number, event_type, event_title, event_description,
    source_module, source_record_id, previous_status, new_status,
    previous_compound_position, new_compound_position, metadata, performed_by, created_at
  )
  values (
    v_trailer.id,
    coalesce(v_trailer.trailer_number, v_trailer.id::text),
    'load_status_changed',
    case when v_status_changed then 'Load status corrected' else 'Load details updated' end,
    v_event_description,
    v_source_module,
    coalesce(p_stock_check_item_id, v_trailer.id),
    v_trailer.load_status,
    v_new_load_status,
    v_trailer.compound_position,
    v_trailer.compound_position,
    jsonb_strip_nulls(
      jsonb_build_object(
        'previous_load_status', v_trailer.load_status,
        'new_load_status', v_new_load_status,
        'reason', v_reason,
        'stock_check_id', p_stock_check_id,
        'stock_check_item_id', p_stock_check_item_id,
        'changed_load_detail_keys', to_jsonb(v_changed_keys),
        'consignee', v_short->'consignee',
        'customer', v_short->'customer',
        'container_number', v_short->'container_number'
      )
    ),
    v_actor,
    v_now
  );

  return query select
    v_trailer.id,
    v_trailer.trailer_number,
    v_trailer.load_status,
    v_new_load_status,
    not v_status_changed,
    v_now;
end;
$$;

revoke all on function public.apply_trailer_load_status_correction(uuid, text, text, text, text, text, uuid, uuid, jsonb) from public;
revoke all on function public.apply_trailer_load_status_correction(uuid, text, text, text, text, text, uuid, uuid, jsonb) from anon;
revoke all on function public.apply_trailer_load_status_correction(uuid, text, text, text, text, text, uuid, uuid, jsonb) from authenticated;
grant execute on function public.apply_trailer_load_status_correction(uuid, text, text, text, text, text, uuid, uuid, jsonb) to service_role;

create or replace function public.correct_stock_check_trailer_load_status(
  p_stock_check_id uuid,
  p_stock_check_item_id uuid,
  p_expected_current text,
  p_new_load_status text,
  p_reason text default null,
  p_performed_by text default null,
  p_load_details jsonb default '{}'::jsonb
)
returns table (
  stock_check_item_id uuid,
  trailer_id uuid,
  trailer_number text,
  previous_load_status text,
  new_load_status text,
  discrepancy_type text,
  resolution_status text,
  already_applied boolean
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_session public.compound_stock_checks%rowtype;
  v_item public.compound_stock_check_items%rowtype;
  v_correction record;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']) then
    raise exception 'Stock check permission denied.';
  end if;

  if p_stock_check_id is null then
    raise exception 'Stock check not found.';
  end if;

  select *
  into v_session
  from public.compound_stock_checks session_row
  where session_row.id = p_stock_check_id
  for update;

  if not found then
    raise exception 'Stock check not found.';
  end if;

  if v_session.status is distinct from 'in_progress' then
    raise exception 'This stock check is no longer in progress.';
  end if;

  select *
  into v_item
  from public.compound_stock_check_items item
  where item.id = p_stock_check_item_id
    and item.stock_check_id = p_stock_check_id
  for update;

  if not found or v_item.trailer_id is null then
    raise exception 'Open stock check item with linked trailer not found.';
  end if;

  if v_item.expected_in_compound is not true then
    raise exception 'Load status can only be corrected for an expected Stock Check item.';
  end if;

  select *
  into v_correction
  from public.apply_trailer_load_status_correction(
    v_item.trailer_id,
    p_expected_current,
    p_new_load_status,
    coalesce(nullif(trim(p_reason), ''), 'Stock Check physical observation'),
    p_performed_by,
    'stock_check',
    p_stock_check_id,
    p_stock_check_item_id,
    coalesce(p_load_details, '{}'::jsonb)
  );

  update public.compound_stock_check_items item
  set
    system_load_status = v_correction.new_load_status,
    discrepancy_type = case
      when item.discrepancy_type in ('wrong_status', 'wrong_load_status') then 'matched'
      else item.discrepancy_type
    end,
    updated_at = v_now
  where item.id = v_item.id
  returning * into v_item;

  update public.compound_stock_checks session_row
  set
    wrong_status_total = (
      select count(*)::integer
      from public.compound_stock_check_items item
      where item.stock_check_id = p_stock_check_id
        and item.physically_present is not null
        and item.discrepancy_type in ('wrong_status', 'wrong_load_status')
    ),
    updated_at = v_now
  where session_row.id = p_stock_check_id;

  return query
  select
    v_item.id,
    v_correction.trailer_id,
    coalesce(v_correction.trailer_number, v_item.trailer_number),
    v_correction.previous_load_status,
    v_correction.new_load_status,
    v_item.discrepancy_type,
    v_item.resolution_status,
    v_correction.already_applied;
end;
$$;

revoke execute on function public.correct_stock_check_trailer_load_status(uuid, uuid, text, text, text, text, jsonb) from public;
revoke execute on function public.correct_stock_check_trailer_load_status(uuid, uuid, text, text, text, text, jsonb) from anon;
grant execute on function public.correct_stock_check_trailer_load_status(uuid, uuid, text, text, text, text, jsonb) to authenticated;
grant execute on function public.correct_stock_check_trailer_load_status(uuid, uuid, text, text, text, text, jsonb) to service_role;

commit;
