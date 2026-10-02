-- Extend physical Main Compound bays from P01-P50 to P01-P80.
-- Leaves public.normalize_compound_position and the active position unique index unchanged.
-- Does not insert a second compound, renumber bays, or update trailer rows.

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
    and public.normalize_compound_position(p_compound_position) ~ '^P(0[1-9]|[1-7][0-9]|80)$'
    and not exists (
      select 1
      from public.export_allocations allocation
      where allocation.trailer_id = p_trailer_id
        and allocation.status in ('delivered_empty', 'waiting_loading', 'collected_loaded')
    )
    and not exists (
      select 1
      from public.delivery_bookings booking
      where booking.trailer_id = p_trailer_id
        and booking.status in ('on_delivery', 'delivered', 'waiting_collection')
    );
$$;

revoke execute on function public.is_canonical_compound_physical_presence(uuid, timestamptz, boolean, text) from public;
revoke execute on function public.is_canonical_compound_physical_presence(uuid, timestamptz, boolean, text) from anon;
grant execute on function public.is_canonical_compound_physical_presence(uuid, timestamptz, boolean, text) to authenticated;
grant execute on function public.is_canonical_compound_physical_presence(uuid, timestamptz, boolean, text) to service_role;

create or replace function public.is_compound_position_assignable(
  p_position text,
  p_exclude_trailer_id uuid default null
)
returns boolean
language sql
stable
set search_path = pg_catalog, public
as $$
  select
    public.normalize_compound_position(p_position) ~ '^P(0[1-9]|[1-7][0-9]|80)$'
    and not exists (
      select 1
      from public.trailers t
      where public.normalize_compound_position(t.compound_position)
          = public.normalize_compound_position(p_position)
        and public.is_canonical_compound_physical_presence(
          t.id,
          t.departure_date,
          t.is_local,
          t.compound_position
        )
        and (p_exclude_trailer_id is null or t.id is distinct from p_exclude_trailer_id)
    )
    and not public.is_compound_position_held_by_unique_index(p_position, p_exclude_trailer_id);
$$;

revoke execute on function public.is_compound_position_assignable(text, uuid) from public;
revoke execute on function public.is_compound_position_assignable(text, uuid) from anon;
grant execute on function public.is_compound_position_assignable(text, uuid) to authenticated;
grant execute on function public.is_compound_position_assignable(text, uuid) to service_role;

create or replace function public.undo_export_allocation_delivered_empty(
  p_allocation_id uuid,
  p_expected_current_status text default 'delivered_empty',
  p_preferred_compound_position text default null
)
returns table (
  transitioned boolean,
  trailer_id uuid,
  restored_compound_position text,
  fallback_position_used boolean
)
language plpgsql
security invoker
as $$
declare
  v_now timestamptz := now();
  v_allocation record;
  v_trailer record;
  v_previous_compound_position text;
  v_preferred text;
  v_target text;
  v_fallback boolean := false;
begin
  select ea.id, ea.trailer_id, ea.trailer_number, ea.status
  into v_allocation
  from public.export_allocations ea
  where ea.id = p_allocation_id
  for update;

  if not found then
    return query select false, null::uuid, null::text, false;
    return;
  end if;

  if v_allocation.status is distinct from p_expected_current_status then
    return query select false, v_allocation.trailer_id, null::text, false;
    return;
  end if;

  if v_allocation.status <> 'delivered_empty' then
    return query select false, v_allocation.trailer_id, null::text, false;
    return;
  end if;

  if v_allocation.trailer_id is null then
    update public.export_allocations
    set
      status = 'allocated',
      delivered_empty_at = null,
      updated_at = v_now
    where id = v_allocation.id;

    return query select true, null::uuid, null::text, false;
    return;
  end if;

  select t.id, t.trailer_number
  into v_trailer
  from public.trailers t
  where t.id = v_allocation.trailer_id
  for update;

  select te.old_value -> 'movement' ->> 'previous_compound_position'
  into v_previous_compound_position
  from public.trailer_events te
  where te.trailer_id = v_allocation.trailer_id
    and te.event_type = 'export_allocation_status_changed'
    and te.old_value ->> 'export_allocation_id' = v_allocation.id::text
    and te.new_value ->> 'status' = 'delivered_empty'
  order by te.created_at desc
  limit 1;

  v_preferred := upper(trim(coalesce(p_preferred_compound_position, v_previous_compound_position, '')));
  if v_preferred !~ '^P[0-9]{2}$' then
    v_preferred := null;
  end if;

  if v_preferred is not null and exists (
    select 1
    from public.trailers t
    where t.id <> v_allocation.trailer_id
      and t.departure_date is null
      and coalesce(t.is_local, false) = false
      and upper(trim(coalesce(t.compound_position, ''))) = v_preferred
  ) then
    v_preferred := null;
  end if;

  if v_preferred is null then
    select candidate.position
    into v_target
    from (
      select 'P' || lpad(gs::text, 2, '0') as position
      from generate_series(1, 80) gs
    ) candidate
    where not exists (
      select 1
      from public.trailers t
      where t.id <> v_allocation.trailer_id
        and t.departure_date is null
        and coalesce(t.is_local, false) = false
        and upper(trim(coalesce(t.compound_position, ''))) = candidate.position
    )
    order by candidate.position
    limit 1;

    v_fallback := true;
  else
    v_target := v_preferred;
  end if;

  if v_target is null then
    return query select false, v_allocation.trailer_id, null::text, false;
    return;
  end if;

  update public.export_allocations
  set
    status = 'allocated',
    delivered_empty_at = null,
    updated_at = v_now
  where id = v_allocation.id;

  -- Return trailer to compound while keeping it active and linked.
  update public.trailers
  set compound_position = v_target
  where id = v_allocation.trailer_id;

  insert into public.trailer_events (
    trailer_id,
    trailer_number,
    event_type,
    event_description,
    old_value,
    new_value,
    created_at
  )
  values (
    v_allocation.trailer_id,
    coalesce(v_allocation.trailer_number, v_trailer.trailer_number, 'Unknown trailer'),
    'export_allocation_status_changed',
    'Export allocation status changed from Delivered Empty to Allocated.',
    jsonb_build_object(
      'export_allocation_id', v_allocation.id,
      'status', 'delivered_empty',
      'movement', jsonb_build_object(
        'reason', 'export_undo_return',
        'previous_compound_position', v_previous_compound_position,
        'restored_compound_position', v_target,
        'fallback_position_used', v_fallback
      )
    ),
    jsonb_build_object(
      'export_allocation_id', v_allocation.id,
      'status', 'allocated',
      'movement', jsonb_build_object(
        'reason', 'export_undo_return',
        'previous_compound_position', v_previous_compound_position,
        'restored_compound_position', v_target,
        'fallback_position_used', v_fallback
      )
    ),
    v_now
  );

  return query select true, v_allocation.trailer_id, v_target, v_fallback;
end;
$$;

do $$
declare
  v_row_count integer;
  v_updated integer;
begin
  select count(*) into v_row_count
  from public.compound_settings;

  if v_row_count <> 1
     or (select count(*) from public.compound_settings where id = 1) <> 1 then
    raise exception
      'Compound settings must contain exactly one row with id = 1 before capacity expansion. Found % row(s).',
      v_row_count;
  end if;

  update public.compound_settings
  set
    physical_capacity = 80,
    warning_level = 72,
    critical_level = 77,
    updated_at = now()
  where id = 1;

  get diagnostics v_updated = row_count;

  if v_updated <> 1 then
    raise exception
      'Compound settings update affected % rows; expected exactly one row with id = 1.',
      v_updated;
  end if;

  if not exists (
    select 1
    from public.compound_settings
    where id = 1
      and physical_capacity = 80
      and warning_level = 72
      and critical_level = 77
  ) then
    raise exception 'Compound settings id = 1 were not updated to capacity 80.';
  end if;
end
$$;

commit;
