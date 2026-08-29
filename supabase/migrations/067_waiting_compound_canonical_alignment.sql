-- Waiting for Compound canonical alignment.
-- Additive. No new tables, columns, or indexes.
-- Align assignment occupancy with canonical presence AND the unique-index
-- predicate (idx_trailers_active_compound_position_unique).
-- Do not treat this file as applied to production until approved.

begin;

create or replace function public.is_trailer_eligible_for_waiting_compound_assignment(
  p_trailer_id uuid
)
returns boolean
language sql
stable
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.trailers t
    where t.id = p_trailer_id
      and t.departure_date is null
      and coalesce(t.is_local, false) = false
      and not exists (
        select 1
        from public.export_allocations allocation
        where allocation.trailer_id = t.id
          and allocation.status in ('delivered_empty', 'waiting_loading', 'collected_loaded')
      )
      and not exists (
        select 1
        from public.delivery_bookings booking
        where booking.trailer_id = t.id
          and booking.status in ('on_delivery', 'delivered', 'waiting_collection')
      )
  );
$$;

revoke execute on function public.is_trailer_eligible_for_waiting_compound_assignment(uuid) from public;
revoke execute on function public.is_trailer_eligible_for_waiting_compound_assignment(uuid) from anon;
grant execute on function public.is_trailer_eligible_for_waiting_compound_assignment(uuid) to authenticated;
grant execute on function public.is_trailer_eligible_for_waiting_compound_assignment(uuid) to service_role;

create or replace function public.is_compound_position_held_by_unique_index(
  p_position text,
  p_exclude_trailer_id uuid default null
)
returns boolean
language sql
stable
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.trailers t
    where t.departure_date is null
      and coalesce(t.is_local, false) = false
      and public.normalize_compound_position(t.compound_position) is not null
      and public.normalize_compound_position(t.compound_position)
        = public.normalize_compound_position(p_position)
      and (p_exclude_trailer_id is null or t.id is distinct from p_exclude_trailer_id)
  );
$$;

revoke execute on function public.is_compound_position_held_by_unique_index(text, uuid) from public;
revoke execute on function public.is_compound_position_held_by_unique_index(text, uuid) from anon;
grant execute on function public.is_compound_position_held_by_unique_index(text, uuid) to authenticated;
grant execute on function public.is_compound_position_held_by_unique_index(text, uuid) to service_role;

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
    public.normalize_compound_position(p_position) ~ '^P(0[1-9]|[1-4][0-9]|50)$'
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
  where public.is_compound_position_assignable(p.position_code, null)
  order by p.position_number
  limit 1;
$$;

revoke execute on function public.get_first_available_compound_position() from public;
revoke execute on function public.get_first_available_compound_position() from anon;
grant execute on function public.get_first_available_compound_position() to authenticated;
grant execute on function public.get_first_available_compound_position() to service_role;

create or replace function public.cancel_ineligible_compound_waiting(
  p_waiting_id uuid,
  p_reason text default null,
  p_performed_by text default null
)
returns public.compound_waiting_list
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_waiting public.compound_waiting_list%rowtype;
  v_trailer public.trailers%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_note text;
begin
  select *
  into v_waiting
  from public.compound_waiting_list
  where id = p_waiting_id
  for update;

  if not found then
    raise exception 'Waiting record not found.';
  end if;

  if v_waiting.status is distinct from 'waiting' then
    return v_waiting;
  end if;

  select *
  into v_trailer
  from public.trailers
  where id = v_waiting.trailer_id;

  v_note := coalesce(
    v_reason,
    'Cancelled because the trailer is not eligible for Compound assignment.'
  );

  update public.compound_waiting_list
  set
    status = 'cancelled',
    notes = case
      when notes is null or btrim(notes) = '' then v_note
      else notes || E'\n' || v_note
    end,
    updated_at = v_now
  where id = p_waiting_id
  returning * into v_waiting;

  insert into public.trailer_events (
    trailer_id, trailer_number, event_type, event_description, old_value, new_value, created_by, created_at
  )
  values (
    v_waiting.trailer_id,
    coalesce(v_waiting.trailer_number, v_trailer.trailer_number, 'Unknown trailer'),
    'compound_waiting_cancelled',
    v_note,
    jsonb_build_object(
      'waiting_id', p_waiting_id,
      'status', 'waiting',
      'compound_position', v_trailer.compound_position
    ),
    jsonb_strip_nulls(jsonb_build_object(
      'waiting_id', p_waiting_id,
      'status', 'cancelled',
      'compound_position', v_trailer.compound_position,
      'reason', v_note,
      'migration', case when coalesce(p_performed_by, '') = 'migration_067' then '067' else null end,
      'source_module', 'compound'
    )),
    coalesce(nullif(btrim(coalesce(p_performed_by, '')), ''), 'system'),
    v_now
  );

  insert into public.trailer_activity_log (
    trailer_id, trailer_number, event_type, event_title, event_description,
    source_module, source_record_id, previous_status, new_status,
    previous_compound_position, new_compound_position, metadata, performed_by, created_at
  )
  values (
    v_waiting.trailer_id,
    coalesce(v_waiting.trailer_number, v_trailer.trailer_number, 'Unknown trailer'),
    'compound_waiting_cancelled',
    'Waiting for Compound cancelled',
    v_note,
    'compound',
    p_waiting_id,
    'waiting',
    'cancelled',
    v_trailer.compound_position,
    v_trailer.compound_position,
    jsonb_strip_nulls(jsonb_build_object(
      'reason', v_note,
      'waiting_id', p_waiting_id,
      'migration', case when coalesce(p_performed_by, '') = 'migration_067' then '067' else null end,
      'source_module', 'compound',
      'delivery_status', (
        select booking.status
        from public.delivery_bookings booking
        where booking.trailer_id = v_waiting.trailer_id
          and booking.status in ('on_delivery', 'delivered', 'waiting_collection')
        order by booking.updated_at desc nulls last
        limit 1
      ),
      'export_status', (
        select allocation.status
        from public.export_allocations allocation
        where allocation.trailer_id = v_waiting.trailer_id
          and allocation.status in ('delivered_empty', 'waiting_loading', 'collected_loaded')
        order by allocation.updated_at desc nulls last
        limit 1
      )
    )),
    coalesce(nullif(btrim(coalesce(p_performed_by, '')), ''), 'system'),
    v_now
  );

  return v_waiting;
end;
$$;

revoke execute on function public.cancel_ineligible_compound_waiting(uuid, text, text) from public;
revoke execute on function public.cancel_ineligible_compound_waiting(uuid, text, text) from anon;
grant execute on function public.cancel_ineligible_compound_waiting(uuid, text, text) to authenticated;
grant execute on function public.cancel_ineligible_compound_waiting(uuid, text, text) to service_role;

create or replace function public.assign_waiting_trailer_to_compound(
  p_waiting_id uuid,
  p_position text default null,
  p_assigned_by text default null
)
returns table (
  waiting_id uuid,
  trailer_id uuid,
  trailer_number text,
  assigned_position text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_waiting public.compound_waiting_list%rowtype;
  v_trailer public.trailers%rowtype;
  v_position text;
  v_capacity integer;
  v_position_number integer;
begin
  select *
  into v_waiting
  from public.compound_waiting_list
  where id = p_waiting_id
  for update;

  if not found then
    raise exception 'Waiting record not found.';
  end if;

  if v_waiting.status <> 'waiting' then
    raise exception
      'Trailer % is not waiting. Current status: %.',
      v_waiting.trailer_number,
      v_waiting.status;
  end if;

  select *
  into v_trailer
  from public.trailers
  where id = v_waiting.trailer_id
  for update;

  if not found then
    perform public.cancel_ineligible_compound_waiting(
      p_waiting_id,
      'Cancelled because the waiting trailer no longer exists.',
      p_assigned_by
    );
    raise exception 'Trailer is not eligible for waiting Compound assignment.';
  end if;

  if not public.is_trailer_eligible_for_waiting_compound_assignment(v_waiting.trailer_id) then
    perform public.cancel_ineligible_compound_waiting(
      p_waiting_id,
      'Cancelled because the trailer is not eligible for Compound assignment.',
      p_assigned_by
    );
    raise exception 'Trailer is not eligible for waiting Compound assignment.';
  end if;

  select coalesce(physical_capacity, 50)::integer
  into v_capacity
  from public.compound_settings
  where id = 1;

  v_capacity := coalesce(v_capacity, 50);

  if p_position is null or btrim(p_position) = '' then
    v_position := public.get_first_available_compound_position();
  else
    v_position := public.normalize_compound_position(p_position);
  end if;

  if v_position is null then
    raise exception 'Compound is full. No position is available.';
  end if;

  v_position_number :=
    nullif(regexp_replace(v_position, '[^0-9]', '', 'g'), '')::integer;

  if v_position_number is null
     or v_position_number < 1
     or v_position_number > v_capacity then
    raise exception
      'Position % is outside the configured compound capacity of %.',
      v_position,
      v_capacity;
  end if;

  if not public.is_compound_position_assignable(v_position, v_waiting.trailer_id) then
    raise exception 'Compound position % is already occupied.', v_position;
  end if;

  update public.trailers
  set
    compound_position = v_position,
    operational_status = 'in_compound'
  where id = v_waiting.trailer_id;

  update public.compound_waiting_list
  set
    status = 'assigned',
    assigned_position = v_position,
    assigned_at = now(),
    assigned_by = p_assigned_by,
    updated_at = now()
  where id = p_waiting_id
  returning * into v_waiting;

  return query
  select
    v_waiting.id,
    v_waiting.trailer_id,
    v_waiting.trailer_number,
    v_position;
exception
  when unique_violation then
    raise exception 'Compound position % is already occupied.', v_position;
end;
$$;

revoke execute on function public.assign_waiting_trailer_to_compound(uuid, text, text) from public;
revoke execute on function public.assign_waiting_trailer_to_compound(uuid, text, text) from anon;
grant execute on function public.assign_waiting_trailer_to_compound(uuid, text, text) to authenticated;
grant execute on function public.assign_waiting_trailer_to_compound(uuid, text, text) to service_role;

create or replace function public.assign_next_waiting_trailer(
  p_assigned_by text default null
)
returns table (
  waiting_id uuid,
  trailer_id uuid,
  trailer_number text,
  assigned_position text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_waiting_id uuid;
begin
  <<queue>>
  loop
    v_waiting_id := null;

    select cwl.id
    into v_waiting_id
    from public.compound_waiting_list cwl
    where cwl.status = 'waiting'
    order by
      case cwl.priority_level
        when 'urgent' then 1
        when 'high' then 2
        when 'normal' then 3
        when 'low' then 4
        else 5
      end,
      cwl.waiting_since asc
    limit 1
    for update skip locked;

    if v_waiting_id is null then
      raise exception 'There are no trailers waiting for compound.';
    end if;

    if not public.is_trailer_eligible_for_waiting_compound_assignment(
      (
        select cwl.trailer_id
        from public.compound_waiting_list cwl
        where cwl.id = v_waiting_id
      )
    ) then
      perform public.cancel_ineligible_compound_waiting(
        v_waiting_id,
        'Cancelled because the queue head is not eligible for Compound assignment.',
        p_assigned_by
      );
      continue queue;
    end if;

    return query
    select *
    from public.assign_waiting_trailer_to_compound(
      v_waiting_id,
      null,
      p_assigned_by
    );

    return;
  end loop;
end;
$$;

revoke execute on function public.assign_next_waiting_trailer(text) from public;
revoke execute on function public.assign_next_waiting_trailer(text) from anon;
grant execute on function public.assign_next_waiting_trailer(text) to authenticated;
grant execute on function public.assign_next_waiting_trailer(text) to service_role;

-- Leftover Delivery bay reconciliation.
-- Clears unique-index-held P01-P50 strings for trailers already physically
-- off Compound because of on_delivery / delivered / waiting_collection.
-- scheduled / ready keep their bay. Local trailers are not mutated.
-- Delivery status, load_status, customer, departure_date, is_local, and
-- operational_status are not changed.
with leftover_off_compound_delivery_bays as (
  select distinct on (t.id)
    t.id as trailer_id,
    t.trailer_number,
    t.compound_position,
    t.load_status,
    t.operational_status,
    booking.id as delivery_booking_id,
    booking.status as delivery_status
  from public.trailers t
  inner join public.delivery_bookings booking
    on booking.trailer_id = t.id
   and booking.status in ('on_delivery', 'delivered', 'waiting_collection')
  where coalesce(t.is_local, false) = false
    and t.departure_date is null
    and public.normalize_compound_position(t.compound_position) ~ '^P(0[1-9]|[1-4][0-9]|50)$'
  order by
    t.id,
    case booking.status
      when 'on_delivery' then 1
      when 'delivered' then 2
      else 3
    end,
    booking.updated_at desc nulls last,
    booking.id
),
cleared as (
  update public.trailers t
  set compound_position = null
  from leftover_off_compound_delivery_bays leftover
  where t.id = leftover.trailer_id
  returning
    t.id as trailer_id,
    t.trailer_number,
    leftover.compound_position as previous_compound_position,
    t.load_status,
    leftover.operational_status as operational_status,
    leftover.delivery_booking_id,
    leftover.delivery_status
),
ins_events as (
  insert into public.trailer_events (
    trailer_id, trailer_number, event_type, event_description, old_value, new_value, created_by, created_at
  )
  select
    cleared.trailer_id,
    coalesce(cleared.trailer_number, 'Unknown trailer'),
    'delivery_physical_leave',
    format(
      'Leftover Compound position %s cleared so unique-index occupancy matches canonical Delivery presence.',
      cleared.previous_compound_position
    ),
    jsonb_build_object(
      'compound_position', cleared.previous_compound_position,
      'operational_status', cleared.operational_status,
      'load_status', cleared.load_status,
      'delivery_booking_id', cleared.delivery_booking_id,
      'delivery_status', cleared.delivery_status
    ),
    jsonb_build_object(
      'compound_position', null,
      'operational_status', cleared.operational_status,
      'load_status', cleared.load_status,
      'physical_leave', true,
      'physical_return', false,
      'reason', 'waiting_compound_canonical_alignment',
      'previous_compound_position', cleared.previous_compound_position,
      'delivery_booking_id', cleared.delivery_booking_id,
      'delivery_status', cleared.delivery_status,
      'migration', '067',
      'source_module', 'compound'
    ),
    'migration_067',
    now()
  from cleared
  returning trailer_id
)
insert into public.trailer_activity_log (
  trailer_id, trailer_number, event_type, event_title, event_description,
  source_module, source_record_id, previous_status, new_status,
  previous_compound_position, new_compound_position, metadata, performed_by, created_at
)
select
  cleared.trailer_id,
  coalesce(cleared.trailer_number, 'Unknown trailer'),
  'delivery_physical_leave',
  'Leftover Delivery Compound position cleared',
  format(
    'Leftover Compound position %s cleared so unique bay occupancy matches canonical Delivery presence.',
    cleared.previous_compound_position
  ),
  'compound',
  cleared.delivery_booking_id,
  cleared.operational_status,
  cleared.operational_status,
  cleared.previous_compound_position,
  null,
  jsonb_build_object(
    'reason', 'waiting_compound_canonical_alignment',
    'previous_compound_position', cleared.previous_compound_position,
    'delivery_booking_id', cleared.delivery_booking_id,
    'delivery_status', cleared.delivery_status,
    'migration', '067',
    'previous_load_status', cleared.load_status,
    'new_load_status', cleared.load_status,
    'physical_leave', true,
    'physical_return', false,
    'source_module', 'compound'
  ),
  'migration_067',
  now()
from cleared;

do $$
declare
  v_waiting record;
begin
  for v_waiting in
    select cwl.id
    from public.compound_waiting_list cwl
    where cwl.status = 'waiting'
      and not public.is_trailer_eligible_for_waiting_compound_assignment(cwl.trailer_id)
  loop
    perform public.cancel_ineligible_compound_waiting(
      v_waiting.id,
      'Cancelled because the trailer is not eligible for Compound assignment.',
      'migration_067'
    );
  end loop;
end
$$;

do $$
begin
  if exists (
    select 1
    from public.trailers t
    inner join public.delivery_bookings booking
      on booking.trailer_id = t.id
     and booking.status in ('on_delivery', 'delivered', 'waiting_collection')
    where coalesce(t.is_local, false) = false
      and t.departure_date is null
      and public.normalize_compound_position(t.compound_position) ~ '^P(0[1-9]|[1-4][0-9]|50)$'
  ) then
    raise exception 'Migration 067 reconciliation failed: leftover Delivery Compound positions remain.';
  end if;

  if exists (
    select 1
    from public.compound_waiting_list cwl
    where cwl.status = 'waiting'
      and not public.is_trailer_eligible_for_waiting_compound_assignment(cwl.trailer_id)
  ) then
    raise exception 'Migration 067 reconciliation failed: ineligible formal waiting rows remain.';
  end if;
end
$$;

commit;
