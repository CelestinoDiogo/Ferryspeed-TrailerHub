-- Trailer operational corrections V1.
-- Additive. No new tables or columns. No production data mutation.
-- Load status physical correction + Fleet → Local conversion.

begin;

create or replace function public.correct_trailer_load_status(
  p_trailer_id uuid,
  p_expected_current text,
  p_new_load_status text,
  p_reason text default null,
  p_performed_by text default null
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
  v_blocking_export_id uuid;
  v_blocking_delivery_id uuid;
  v_blocking_stock_check_id uuid;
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

  select t.id, t.trailer_number, t.load_status, t.compound_position, t.customer, t.consignee,
         t.container_number, t.load_description, t.is_local, t.operational_status, t.departure_date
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

  select c.id
  into v_blocking_stock_check_id
  from public.compound_stock_check_items i
  join public.compound_stock_checks c on c.id = i.stock_check_id
  where i.trailer_id = v_trailer.id
    and c.status = 'in_progress'
  limit 1
  for update of i;

  if v_blocking_stock_check_id is not null then
    raise exception 'Complete the active Stock Check before correcting load status.';
  end if;

  if v_trailer.load_status is not distinct from v_new_load_status then
    return query select
      v_trailer.id,
      v_trailer.trailer_number,
      v_trailer.load_status,
      v_new_load_status,
      true,
      v_now;
    return;
  end if;

  update public.trailers
  set load_status = v_new_load_status
  where id = v_trailer.id;

  insert into public.trailer_events (
    trailer_id, trailer_number, event_type, event_description, old_value, new_value, created_by, created_at
  )
  values (
    v_trailer.id,
    v_trailer.trailer_number,
    'load_status_corrected',
    format('Load status corrected from %s to %s.', v_trailer.load_status, v_new_load_status),
    jsonb_build_object(
      'load_status', v_trailer.load_status,
      'previous_load_status', v_trailer.load_status
    ),
    jsonb_build_object(
      'load_status', v_new_load_status,
      'new_load_status', v_new_load_status,
      'previous_load_status', v_trailer.load_status,
      'reason', v_reason,
      'source_module', 'operations'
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
    'Load status corrected',
    format('Load status corrected from %s to %s.', v_trailer.load_status, v_new_load_status),
    'operations',
    v_trailer.id,
    v_trailer.load_status,
    v_new_load_status,
    v_trailer.compound_position,
    v_trailer.compound_position,
    jsonb_build_object(
      'previous_load_status', v_trailer.load_status,
      'new_load_status', v_new_load_status,
      'reason', v_reason
    ),
    v_actor,
    v_now
  );

  return query select
    v_trailer.id,
    v_trailer.trailer_number,
    v_trailer.load_status,
    v_new_load_status,
    false,
    v_now;
end;
$$;

revoke execute on function public.correct_trailer_load_status(uuid, text, text, text, text) from public;
revoke execute on function public.correct_trailer_load_status(uuid, text, text, text, text) from anon;
grant execute on function public.correct_trailer_load_status(uuid, text, text, text, text) to authenticated;
grant execute on function public.correct_trailer_load_status(uuid, text, text, text, text) to service_role;

create or replace function public.convert_trailer_to_local(
  p_trailer_id uuid,
  p_reason text default null,
  p_performed_by text default null
)
returns table (
  trailer_id uuid,
  trailer_number text,
  previous_is_local boolean,
  new_is_local boolean,
  previous_compound_position text,
  new_compound_position text,
  previous_operational_status text,
  new_operational_status text,
  waiting_list_cancelled boolean,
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
  v_reason text := nullif(trim(p_reason), '');
  v_actor text := coalesce(nullif(trim(p_performed_by), ''), 'TrailerHub User');
  v_previous_is_local boolean;
  v_previous_position text;
  v_previous_operational_status text;
  v_next_operational_status text;
  v_waiting_cancelled integer := 0;
  v_blocking_export_id uuid;
  v_blocking_delivery_id uuid;
  v_blocking_request_id uuid;
  v_blocking_vessel_id uuid;
  v_blocking_stock_check_id uuid;
  v_already_local boolean;
  v_stale_compound_label boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']) then
    raise exception 'Trailer correction permission denied.';
  end if;

  select t.id, t.trailer_number, t.load_status, t.customer, t.consignee, t.container_number,
         t.load_description, t.compound_position, t.is_local, t.operational_status, t.departure_date
  into v_trailer
  from public.trailers t
  where t.id = p_trailer_id
  for update;

  if not found then
    raise exception 'Trailer not found.';
  end if;

  v_previous_is_local := coalesce(v_trailer.is_local, false);
  v_previous_position := v_trailer.compound_position;
  v_previous_operational_status := v_trailer.operational_status;
  v_already_local := v_previous_is_local is true;
  v_stale_compound_label := lower(trim(replace(coalesce(v_trailer.operational_status, ''), '_', ' ')))
    in ('in compound', 'awaiting position', 'waiting for compound', 'local trailer', '');

  if v_trailer.departure_date is not null then
    raise exception 'Departed trailers cannot be converted to Local.';
  end if;

  if not v_already_local then
    select ea.id
    into v_blocking_export_id
    from public.export_allocations ea
    where ea.trailer_id = v_trailer.id
      and ea.status in ('allocated', 'delivered_empty', 'waiting_loading', 'collected_loaded')
    order by ea.updated_at desc nulls last
    limit 1
    for update;

    if v_blocking_export_id is not null then
      raise exception 'This trailer has an active Export and cannot be converted to Local.';
    end if;

    select booking.id
    into v_blocking_delivery_id
    from public.delivery_bookings booking
    where booking.trailer_id = v_trailer.id
      and booking.status in ('scheduled', 'ready', 'on_delivery', 'delivered', 'waiting_collection')
    order by booking.updated_at desc nulls last
    limit 1
    for update;

    if v_blocking_delivery_id is not null then
      raise exception 'This trailer has an active Delivery and cannot be converted to Local.';
    end if;

    select line.id
    into v_blocking_request_id
    from public.export_allocations ea
    inner join public.trailer_request_lines line
      on line.id = ea.request_line_id
      or line.export_allocation_id = ea.id
    where ea.trailer_id = v_trailer.id
      and line.status in ('outstanding', 'allocated')
    limit 1
    for update of line;

    if v_blocking_request_id is not null then
      raise exception 'This trailer has an active Trailer Request and cannot be converted to Local.';
    end if;

    select vot.id
    into v_blocking_vessel_id
    from public.vessel_operation_trailers vot
    where coalesce(vot.arrival_status, 'expected') in ('expected', 'available_for_arrival', 'not_discharged')
      and (
        vot.trailer_id = v_trailer.id
        or (
          vot.trailer_id is null
          and nullif(trim(v_trailer.trailer_number), '') is not null
          and upper(trim(vot.trailer_number)) = upper(trim(v_trailer.trailer_number))
        )
      )
    limit 1
    for update;

    if v_blocking_vessel_id is not null then
      raise exception 'This trailer is still expected on a Vessel operation and cannot be converted to Local.';
    end if;

    select c.id
    into v_blocking_stock_check_id
    from public.compound_stock_check_items i
    join public.compound_stock_checks c on c.id = i.stock_check_id
    where i.trailer_id = v_trailer.id
      and c.status = 'in_progress'
    limit 1
    for update of i;

    if v_blocking_stock_check_id is not null then
      raise exception 'Complete the active Stock Check before converting this trailer to Local.';
    end if;
  end if;

  update public.compound_waiting_list
  set
    status = 'cancelled',
    notes = concat_ws(E'\n', nullif(trim(notes), ''), 'Cancelled because trailer was converted to Local.'),
    updated_at = v_now
  where status = 'waiting'
    and (
      trailer_id = v_trailer.id
      or (
        trailer_id is null
        and nullif(trim(v_trailer.trailer_number), '') is not null
        and upper(trim(trailer_number)) = upper(trim(v_trailer.trailer_number))
      )
    );

  get diagnostics v_waiting_cancelled = row_count;

  if v_already_local
    and nullif(trim(coalesce(v_previous_position, '')), '') is null
    and v_waiting_cancelled = 0
    and lower(trim(replace(coalesce(v_previous_operational_status, ''), '_', ' '))) = 'local trailer' then
    return query select
      v_trailer.id,
      v_trailer.trailer_number,
      true,
      true,
      v_previous_position,
      null::text,
      v_previous_operational_status,
      v_previous_operational_status,
      false,
      true,
      v_now;
    return;
  end if;

  if v_already_local
    and nullif(trim(coalesce(v_previous_position, '')), '') is null
    and v_waiting_cancelled = 0
    and not v_stale_compound_label then
    return query select
      v_trailer.id,
      v_trailer.trailer_number,
      true,
      true,
      v_previous_position,
      null::text,
      v_previous_operational_status,
      v_previous_operational_status,
      false,
      true,
      v_now;
    return;
  end if;

  if v_already_local then
    v_next_operational_status := case
      when v_stale_compound_label then 'Local Trailer'
      else coalesce(v_previous_operational_status, 'Local Trailer')
    end;
  else
    v_next_operational_status := 'Local Trailer';
  end if;

  update public.trailers
  set
    is_local = true,
    compound_position = null,
    operational_status = v_next_operational_status
  where id = v_trailer.id;

  insert into public.trailer_events (
    trailer_id, trailer_number, event_type, event_description, old_value, new_value, created_by, created_at
  )
  values (
    v_trailer.id,
    v_trailer.trailer_number,
    'trailer_converted_to_local',
    case
      when v_already_local then 'Local trailer stale Compound bay released.'
      else 'Trailer converted from Fleet to Local. Compound bay released.'
    end,
    jsonb_build_object(
      'is_local', v_previous_is_local,
      'previous_is_local', v_previous_is_local,
      'compound_position', v_previous_position,
      'previous_compound_position', v_previous_position,
      'operational_status', v_previous_operational_status
    ),
    jsonb_build_object(
      'is_local', true,
      'new_is_local', true,
      'compound_position', null,
      'new_compound_position', null,
      'previous_compound_position', v_previous_position,
      'operational_status', v_next_operational_status,
      'reason', v_reason,
      'source_module', 'operations',
      'waiting_list_cancelled', v_waiting_cancelled > 0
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
    'trailer_location_changed',
    case
      when v_already_local then 'Local trailer bay released'
      else 'Trailer converted to Local'
    end,
    case
      when v_already_local then 'Stale Compound bay cleared for an already-Local trailer.'
      else 'Trailer classification changed from Fleet to Local. Compound bay released.'
    end,
    'operations',
    v_trailer.id,
    v_previous_operational_status,
    v_next_operational_status,
    v_previous_position,
    null,
    jsonb_build_object(
      'previous_is_local', v_previous_is_local,
      'new_is_local', true,
      'previous_compound_position', v_previous_position,
      'new_compound_position', null,
      'previous_operational_status', v_previous_operational_status,
      'new_operational_status', v_next_operational_status,
      'reason', v_reason,
      'waiting_list_cancelled', v_waiting_cancelled > 0
    ),
    v_actor,
    v_now
  );

  return query select
    v_trailer.id,
    v_trailer.trailer_number,
    v_previous_is_local,
    true,
    v_previous_position,
    null::text,
    v_previous_operational_status,
    v_next_operational_status,
    v_waiting_cancelled > 0,
    v_already_local,
    v_now;
end;
$$;

revoke execute on function public.convert_trailer_to_local(uuid, text, text) from public;
revoke execute on function public.convert_trailer_to_local(uuid, text, text) from anon;
grant execute on function public.convert_trailer_to_local(uuid, text, text) to authenticated;
grant execute on function public.convert_trailer_to_local(uuid, text, text) to service_role;

commit;
