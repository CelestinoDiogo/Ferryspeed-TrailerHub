-- Canonical current Compound physical presence.
-- Isolated production-shaped replacements. Do not treat prior migration
-- history as proof of the live functions this file replaces.
--
-- Physical presence:
--   departure_date is null
--   is_local is not true
--   valid P01-P50 bay
--   active export status is not delivered_empty / waiting_loading / collected_loaded
-- completed is historical and does not by itself prove physical absence.

begin;

create or replace function public.is_canonical_compound_physical_presence(
  p_trailer_id uuid,
  p_departure_date timestamptz,
  p_is_local boolean,
  p_compound_position text
)
returns boolean
language sql
stable
set search_path = pg_catalog, public
as $$
  select
    p_trailer_id is not null
    and p_departure_date is null
    and coalesce(p_is_local, false) = false
    and public.normalize_compound_position(p_compound_position) ~ '^P(0[1-9]|[1-4][0-9]|50)$'
    and not exists (
      select 1
      from public.export_allocations allocation
      where allocation.trailer_id = p_trailer_id
        and allocation.status in ('delivered_empty', 'waiting_loading', 'collected_loaded')
    );
$$;

revoke execute on function public.is_canonical_compound_physical_presence(uuid, timestamptz, boolean, text) from public;
revoke execute on function public.is_canonical_compound_physical_presence(uuid, timestamptz, boolean, text) from anon;
grant execute on function public.is_canonical_compound_physical_presence(uuid, timestamptz, boolean, text) to authenticated;
grant execute on function public.is_canonical_compound_physical_presence(uuid, timestamptz, boolean, text) to service_role;

create or replace function public.get_compound_occupancy()
returns table (
  physical_capacity integer,
  occupied_positions integer,
  available_positions integer,
  waiting_trailers integer,
  occupancy_percentage numeric,
  compound_status text
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with settings as (
    select
      coalesce(physical_capacity, 50)::integer as capacity,
      coalesce(warning_level, 45)::integer as warning_at,
      coalesce(critical_level, 48)::integer as critical_at
    from public.compound_settings
    where id = 1
  ),
  occupied as (
    select
      count(distinct public.normalize_compound_position(t.compound_position))::integer as total
    from public.trailers t
    cross join settings s
    where public.is_canonical_compound_physical_presence(
        t.id,
        t.departure_date,
        t.is_local,
        t.compound_position
      )
      and substring(public.normalize_compound_position(t.compound_position) from 2)::integer
        between 1 and s.capacity
  ),
  waiting as (
    select count(*)::integer as total
    from public.compound_waiting_list
    where status = 'waiting'
  )
  select
    s.capacity as physical_capacity,
    least(o.total, s.capacity)::integer as occupied_positions,
    greatest(s.capacity - o.total, 0)::integer as available_positions,
    w.total as waiting_trailers,
    case
      when s.capacity <= 0 then 0
      else round(least(o.total, s.capacity)::numeric / s.capacity::numeric * 100, 1)
    end as occupancy_percentage,
    case
      when o.total >= s.capacity then 'full'
      when o.total >= s.critical_at then 'critical'
      when o.total >= s.warning_at then 'warning'
      else 'available'
    end as compound_status
  from settings s
  cross join occupied o
  cross join waiting w;
$$;

revoke execute on function public.get_compound_occupancy() from public;
revoke execute on function public.get_compound_occupancy() from anon;
grant execute on function public.get_compound_occupancy() to authenticated;
grant execute on function public.get_compound_occupancy() to service_role;

create or replace function public.get_first_available_compound_position()
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with settings as (
    select coalesce(physical_capacity, 50)::integer as capacity
    from public.compound_settings
    where id = 1
  ),
  positions as (
    select
      position_number,
      'P' || lpad(position_number::text, 2, '0') as position_code
    from settings
    cross join lateral generate_series(1, settings.capacity) as position_number
  )
  select p.position_code
  from positions p
  where not exists (
    select 1
    from public.trailers t
    where public.normalize_compound_position(t.compound_position) = p.position_code
      and public.is_canonical_compound_physical_presence(
        t.id,
        t.departure_date,
        t.is_local,
        t.compound_position
      )
  )
  order by p.position_number
  limit 1;
$$;

revoke execute on function public.get_first_available_compound_position() from public;
revoke execute on function public.get_first_available_compound_position() from anon;
grant execute on function public.get_first_available_compound_position() to authenticated;
grant execute on function public.get_first_available_compound_position() to service_role;

create or replace function public.start_compound_stock_check(
  p_started_by text default null
)
returns public.compound_stock_checks
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_check public.compound_stock_checks;
  v_total integer;
begin
  if exists (
    select 1
    from public.compound_stock_checks
    where status = 'in_progress'
  ) then
    raise exception 'There is already a Compound Stock Check in progress.';
  end if;

  insert into public.compound_stock_checks (
    status,
    started_at,
    started_by
  )
  values (
    'in_progress',
    now(),
    nullif(trim(p_started_by), '')
  )
  returning * into v_check;

  insert into public.compound_stock_check_items (
    stock_check_id,
    trailer_id,
    trailer_number,
    expected_in_compound,
    physically_present,
    expected_position,
    actual_position,
    system_load_status,
    system_operational_status,
    discrepancy_type,
    resolution_status
  )
  select
    v_check.id,
    t.id,
    upper(trim(t.trailer_number)),
    true,
    null,
    public.normalize_compound_position(t.compound_position),
    null,
    to_jsonb(t) ->> 'load_status',
    to_jsonb(t) ->> 'operational_status',
    'unchecked',
    'unresolved'
  from public.trailers t
  where public.is_canonical_compound_physical_presence(
    t.id,
    t.departure_date,
    t.is_local,
    t.compound_position
  );

  get diagnostics v_total = row_count;

  update public.compound_stock_checks
  set expected_total = v_total
  where id = v_check.id
  returning * into v_check;

  return v_check;
end;
$$;

revoke execute on function public.start_compound_stock_check(text) from public;
revoke execute on function public.start_compound_stock_check(text) from anon;
grant execute on function public.start_compound_stock_check(text) to authenticated;
grant execute on function public.start_compound_stock_check(text) to service_role;

create or replace function public.advance_export_allocation_load_lifecycle(
  p_allocation_id uuid,
  p_expected_current_status text,
  p_target_status text,
  p_performed_by text default null
)
returns table (
  transitioned boolean,
  trailer_id uuid,
  previous_compound_position text,
  previous_load_status text,
  new_load_status text,
  occurred_at timestamptz
)
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_allocation record;
  v_trailer record;
  v_required_load_status text;
  v_timestamp_column text;
  v_next_operational_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not exists (
      select 1
      from public.app_user_roles actor_role
      where actor_role.user_id = auth.uid()
        and actor_role.is_active = true
        and actor_role.role_key in ('administrator', 'supervisor', 'operator')
    ) then
    raise exception 'Export lifecycle permission denied.';
  end if;

  select ea.* into v_allocation
  from public.export_allocations ea
  where ea.id = p_allocation_id
  for update;

  if not found or v_allocation.status is distinct from p_expected_current_status then
    return query select false, v_allocation.trailer_id, null::text, null::text, null::text, v_now;
    return;
  end if;

  if not (
    (v_allocation.status = 'allocated' and p_target_status = 'delivered_empty')
    or (v_allocation.status = 'delivered_empty' and p_target_status = 'waiting_loading')
    or (v_allocation.status = 'waiting_loading' and p_target_status = 'collected_loaded')
    or (v_allocation.status = 'collected_loaded' and p_target_status = 'completed')
  ) then
    raise exception 'Invalid export allocation lifecycle transition.';
  end if;

  if v_allocation.trailer_id is null then
    raise exception 'Assign a trailer before continuing this operation.';
  end if;

  select t.id, t.trailer_number, t.compound_position, t.load_status, t.operational_status
  into v_trailer
  from public.trailers t
  where t.id = v_allocation.trailer_id
  for update;

  if not found then
    raise exception 'Linked trailer not found.';
  end if;

  v_required_load_status := case
    when p_target_status = 'delivered_empty' then 'Empty'
    when p_target_status = 'collected_loaded' then 'Loaded'
    else v_trailer.load_status
  end;

  v_next_operational_status := case p_target_status
    when 'delivered_empty' then 'Delivered Empty'
    when 'waiting_loading' then 'Waiting Loading'
    when 'collected_loaded' then 'Collected Loaded'
    else v_trailer.operational_status
  end;

  v_timestamp_column := case p_target_status
    when 'delivered_empty' then 'delivered_empty_at'
    when 'waiting_loading' then 'waiting_loading_at'
    when 'collected_loaded' then 'collected_loaded_at'
    when 'completed' then 'completed_at'
  end;

  execute format(
    'update public.export_allocations set status = $1, %I = $2, updated_at = $2 where id = $3',
    v_timestamp_column
  ) using p_target_status, v_now, v_allocation.id;

  update public.trailers
  set
    load_status = v_required_load_status,
    compound_position = case when p_target_status = 'delivered_empty' then null else compound_position end,
    operational_status = v_next_operational_status
  where id = v_allocation.trailer_id;

  insert into public.trailer_events (
    trailer_id, trailer_number, event_type, event_description, old_value, new_value, created_by, created_at
  )
  values (
    v_allocation.trailer_id,
    coalesce(v_allocation.trailer_number, v_trailer.trailer_number, 'Unknown trailer'),
    'export_allocation_status_changed',
    format('Export allocation changed from %s to %s.', v_allocation.status, p_target_status),
    jsonb_build_object(
      'export_allocation_id', v_allocation.id,
      'status', v_allocation.status,
      'load_status', v_trailer.load_status,
      'compound_position', v_trailer.compound_position,
      'operational_status', v_trailer.operational_status
    ),
    jsonb_build_object(
      'export_allocation_id', v_allocation.id,
      'status', p_target_status,
      'load_status', v_required_load_status,
      'compound_position', case when p_target_status = 'delivered_empty' then null else v_trailer.compound_position end,
      'operational_status', v_next_operational_status,
      'source_module', 'export'
    ),
    p_performed_by,
    v_now
  );

  insert into public.trailer_activity_log (
    trailer_id, trailer_number, event_type, event_title, event_description,
    source_module, source_record_id, previous_status, new_status,
    previous_compound_position, new_compound_position, metadata, performed_by, created_at
  )
  values (
    v_allocation.trailer_id,
    coalesce(v_allocation.trailer_number, v_trailer.trailer_number, 'Unknown trailer'),
    'export_status_changed',
    'Export allocation status changed',
    format('Export allocation changed from %s to %s.', v_allocation.status, p_target_status),
    'export',
    v_allocation.id,
    v_allocation.status,
    p_target_status,
    v_trailer.compound_position,
    case when p_target_status = 'delivered_empty' then null else v_trailer.compound_position end,
    jsonb_build_object(
      'previous_load_status', v_trailer.load_status,
      'new_load_status', v_required_load_status,
      'previous_operational_status', v_trailer.operational_status,
      'new_operational_status', v_next_operational_status
    ),
    p_performed_by,
    v_now
  );

  return query select true, v_allocation.trailer_id, v_trailer.compound_position, v_trailer.load_status, v_required_load_status, v_now;
end;
$$;

revoke execute on function public.advance_export_allocation_load_lifecycle(uuid, text, text, text) from public;
revoke execute on function public.advance_export_allocation_load_lifecycle(uuid, text, text, text) from anon;
grant execute on function public.advance_export_allocation_load_lifecycle(uuid, text, text, text) to authenticated;
grant execute on function public.advance_export_allocation_load_lifecycle(uuid, text, text, text) to service_role;

create or replace function public.undo_export_allocation_load_lifecycle(
  p_allocation_id uuid,
  p_expected_current_status text,
  p_performed_by text default null
)
returns table (
  transitioned boolean,
  trailer_id uuid,
  previous_status text,
  restored_compound_position text,
  fallback_position_used boolean,
  occurred_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_allocation record;
  v_trailer record;
  v_previous_status text;
  v_previous_position text;
  v_target_position text;
  v_target_load_status text;
  v_target_operational_status text;
  v_trailer_number text;
  v_previous_load_status text;
  v_previous_compound_position text;
  v_previous_operational_status text;
  v_fallback boolean := false;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']) then
    raise exception 'Export lifecycle permission denied.';
  end if;

  select allocation.* into v_allocation
  from public.export_allocations allocation
  where allocation.id = p_allocation_id
  for update;

  if not found or v_allocation.status is distinct from p_expected_current_status then
    return query select false, v_allocation.trailer_id, null::text, null::text, false, v_now;
    return;
  end if;

  v_previous_status := case v_allocation.status
    when 'delivered_empty' then 'allocated'
    when 'waiting_loading' then 'delivered_empty'
    when 'collected_loaded' then 'waiting_loading'
    when 'completed' then 'collected_loaded'
    else null
  end;

  if v_allocation.status = 'cancelled' then
    select event.old_value ->> 'status' into v_previous_status
    from public.trailer_events event
    where event.event_type = 'export_allocation_cancelled'
      and event.old_value ->> 'export_allocation_id' = v_allocation.id::text
      and event.old_value ->> 'status' in ('allocated', 'delivered_empty', 'waiting_loading', 'collected_loaded')
    order by event.created_at desc
    limit 1;
  end if;

  if v_previous_status is null then
    raise exception 'Invalid export allocation rollback transition.';
  end if;

  if v_allocation.trailer_id is not null then
    select trailer.id, trailer.trailer_number, trailer.compound_position, trailer.load_status, trailer.operational_status
    into v_trailer
    from public.trailers trailer
    where trailer.id = v_allocation.trailer_id
    for update;

    if not found then
      raise exception 'Linked trailer not found.';
    end if;

    v_trailer_number := v_trailer.trailer_number;
    v_previous_load_status := v_trailer.load_status;
    v_previous_compound_position := v_trailer.compound_position;
    v_previous_operational_status := v_trailer.operational_status;
  end if;

  if v_allocation.status = 'delivered_empty' and v_previous_status = 'allocated' and v_allocation.trailer_id is not null then
    select coalesce(
      nullif(trim(event.old_value ->> 'compound_position'), ''),
      nullif(trim(event.old_value -> 'movement' ->> 'previous_compound_position'), '')
    )
    into v_previous_position
    from public.trailer_events event
    where event.event_type = 'export_allocation_status_changed'
      and event.old_value ->> 'export_allocation_id' = v_allocation.id::text
      and event.new_value ->> 'status' = 'delivered_empty'
    order by event.created_at desc
    limit 1;

    v_target_position := public.normalize_compound_position(v_previous_position);
    if v_target_position is null or exists (
      select 1 from public.trailers occupied
      where occupied.id <> v_allocation.trailer_id
        and public.is_canonical_compound_physical_presence(
          occupied.id,
          occupied.departure_date,
          occupied.is_local,
          occupied.compound_position
        )
        and public.normalize_compound_position(occupied.compound_position) = v_target_position
    ) then
      v_target_position := null;
    end if;

    if v_target_position is null then
      v_target_position := public.get_first_available_compound_position();
      v_fallback := true;
    end if;

    if v_target_position is null then
      raise exception 'No available compound position to restore trailer after undo.';
    end if;

    perform pg_advisory_xact_lock(hashtext('compound_position:' || v_target_position));

    if exists (
      select 1 from public.trailers occupied
      where occupied.id <> v_allocation.trailer_id
        and public.is_canonical_compound_physical_presence(
          occupied.id,
          occupied.departure_date,
          occupied.is_local,
          occupied.compound_position
        )
        and public.normalize_compound_position(occupied.compound_position) = v_target_position
    ) then
      raise exception 'Compound position is already occupied.';
    end if;
  end if;

  v_target_load_status := case
    when v_allocation.status = 'collected_loaded' then 'Empty'
    when v_previous_status = 'collected_loaded' then 'Loaded'
    else v_previous_load_status
  end;

  v_target_operational_status := case v_previous_status
    when 'allocated' then 'In Compound'
    when 'delivered_empty' then 'Delivered Empty'
    when 'waiting_loading' then 'Waiting Loading'
    when 'collected_loaded' then 'Collected Loaded'
    else coalesce(v_previous_operational_status, 'In Compound')
  end;

  update public.export_allocations
  set
    status = v_previous_status,
    delivered_empty_at = case when v_allocation.status = 'delivered_empty' then null else delivered_empty_at end,
    waiting_loading_at = case when v_allocation.status = 'waiting_loading' then null else waiting_loading_at end,
    collected_loaded_at = case when v_allocation.status = 'collected_loaded' then null else collected_loaded_at end,
    completed_at = case when v_allocation.status = 'completed' then null else completed_at end,
    cancelled_at = case when v_allocation.status = 'cancelled' then null else cancelled_at end,
    updated_at = v_now
  where id = v_allocation.id;

  if v_allocation.trailer_id is not null then
    update public.trailers
    set
      load_status = v_target_load_status,
      compound_position = case
        when v_allocation.status = 'delivered_empty' and v_previous_status = 'allocated' then v_target_position
        else compound_position
      end,
      operational_status = v_target_operational_status
    where id = v_allocation.trailer_id;
  end if;

  insert into public.trailer_events (
    trailer_id, trailer_number, event_type, event_description, old_value, new_value, created_by, created_at
  ) values (
    v_allocation.trailer_id,
    coalesce(v_allocation.trailer_number, v_trailer_number, 'Unknown trailer'),
    'export_allocation_status_changed',
    format('Export allocation rollback changed %s to %s.', v_allocation.status, v_previous_status),
    jsonb_build_object(
      'export_allocation_id', v_allocation.id,
      'status', v_allocation.status,
      'load_status', v_previous_load_status,
      'compound_position', v_previous_compound_position,
      'operational_status', v_previous_operational_status
    ),
    jsonb_build_object(
      'export_allocation_id', v_allocation.id,
      'status', v_previous_status,
      'load_status', v_target_load_status,
      'compound_position', coalesce(v_target_position, v_previous_compound_position),
      'operational_status', v_target_operational_status,
      'source_module', 'export',
      'rollback', true
    ),
    p_performed_by,
    v_now
  );

  insert into public.trailer_activity_log (
    trailer_id, trailer_number, event_type, event_title, event_description,
    source_module, source_record_id, previous_status, new_status,
    previous_compound_position, new_compound_position, metadata, performed_by, created_at
  ) values (
    v_allocation.trailer_id,
    coalesce(v_allocation.trailer_number, v_trailer_number, 'Unknown trailer'),
    'export_status_changed',
    'Export allocation rollback',
    format('Export allocation rollback changed %s to %s.', v_allocation.status, v_previous_status),
    'export',
    v_allocation.id,
    v_allocation.status,
    v_previous_status,
    v_previous_compound_position,
    coalesce(v_target_position, v_previous_compound_position),
    jsonb_build_object(
      'previous_load_status', v_previous_load_status,
      'new_load_status', v_target_load_status,
      'fallback_position_used', v_fallback,
      'rollback', true
    ),
    p_performed_by,
    v_now
  );

  return query select true, v_allocation.trailer_id, v_previous_status, v_target_position, v_fallback, v_now;
end;
$$;

revoke execute on function public.undo_export_allocation_load_lifecycle(uuid, text, text) from public;
revoke execute on function public.undo_export_allocation_load_lifecycle(uuid, text, text) from anon;
grant execute on function public.undo_export_allocation_load_lifecycle(uuid, text, text) to authenticated;
grant execute on function public.undo_export_allocation_load_lifecycle(uuid, text, text) to service_role;

commit;
