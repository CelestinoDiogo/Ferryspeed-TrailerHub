-- Delivery off-compound states participate in canonical Compound physical presence.
-- Additive replacement of 063 presence helper. Do not treat this file as applied
-- until approved.
--
-- Physical presence:
--   departure_date is null
--   is_local is not true
--   valid P01-P50 bay
--   active export status is not delivered_empty / waiting_loading / collected_loaded
--   active delivery status is not on_delivery / delivered / waiting_collection
-- completed / collected are historical and do not by themselves prove physical absence.
-- collected does not restore a bay.
--
-- Same transaction also reconciles leftover Delivery bays that would remain in
-- idx_trailers_active_compound_position_unique after the helper change.
-- Predicate only. No hard-coded trailer numbers. No replacement bay assignment.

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

create or replace function public.advance_delivery_booking_lifecycle(
  p_booking_id uuid,
  p_expected_current_status text,
  p_target_status text,
  p_performed_by text default null,
  p_delivered_with_escort boolean default null
)
returns public.delivery_bookings
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_booking public.delivery_bookings%rowtype;
  v_updated public.delivery_bookings%rowtype;
  v_trailer record;
  v_leave boolean := false;
  v_previous_position text;
  v_next_operational_status text;
begin
  if p_target_status not in ('ready', 'on_delivery', 'delivered', 'waiting_collection') then
    raise exception 'Invalid delivery lifecycle target.';
  end if;

  select * into v_booking
  from public.delivery_bookings
  where id = p_booking_id
  for update;

  if not found then
    raise exception 'Delivery booking not found.';
  end if;

  if coalesce(auth.role(), '') <> 'service_role'
    and not exists (
      select 1
      from public.app_user_roles actor_role
      where actor_role.user_id = auth.uid()
        and actor_role.is_active = true
        and actor_role.role_key in ('administrator', 'supervisor', 'operator')
    )
    and not exists (
      select 1
      from public.drivers assigned_driver
      where assigned_driver.id = v_booking.driver_id
        and assigned_driver.user_id = auth.uid()
        and assigned_driver.active = true
    ) then
    raise exception 'Delivery lifecycle permission denied.';
  end if;

  if v_booking.status is distinct from p_expected_current_status then
    raise exception 'Delivery booking is not in the expected status.';
  end if;

  if v_booking.status is not distinct from p_target_status then
    return v_booking;
  end if;

  if not (
    (v_booking.status = 'scheduled' and p_target_status in ('ready', 'on_delivery', 'delivered', 'waiting_collection'))
    or (v_booking.status = 'ready' and p_target_status in ('on_delivery', 'delivered', 'waiting_collection'))
    or (v_booking.status = 'on_delivery' and p_target_status in ('delivered', 'waiting_collection'))
    or (v_booking.status = 'delivered' and p_target_status = 'waiting_collection')
  ) then
    raise exception 'Invalid delivery lifecycle transition.';
  end if;

  select t.id, t.trailer_number, t.compound_position, t.load_status, t.operational_status
  into v_trailer
  from public.trailers t
  where t.id = v_booking.trailer_id
  for update;

  if not found then
    raise exception 'Linked trailer not found.';
  end if;

  v_leave :=
    p_target_status in ('on_delivery', 'delivered', 'waiting_collection')
    and v_trailer.compound_position is not null
    and public.normalize_compound_position(v_trailer.compound_position) is not null;

  v_previous_position := v_trailer.compound_position;
  v_next_operational_status := case p_target_status
    when 'on_delivery' then 'On Delivery'
    else 'Waiting Collection'
  end;

  update public.delivery_bookings
  set
    status = p_target_status,
    delivered_at = case
      when p_target_status = 'delivered' then coalesce(delivered_at, v_now)
      else delivered_at
    end,
    waiting_collection_since = case
      when p_target_status = 'waiting_collection' then coalesce(waiting_collection_since, v_now)
      else waiting_collection_since
    end,
    delivered_with_escort = case
      when p_target_status in ('delivered', 'waiting_collection') and p_delivered_with_escort is not null
        then p_delivered_with_escort
      else delivered_with_escort
    end,
    updated_at = v_now
  where id = v_booking.id
  returning * into v_updated;

  if v_leave then
    update public.trailers
    set
      compound_position = null,
      operational_status = v_next_operational_status
    where id = v_booking.trailer_id;
  elsif p_target_status in ('on_delivery', 'delivered', 'waiting_collection')
    and (
      v_trailer.operational_status is null
      or lower(trim(v_trailer.operational_status)) in ('in compound', 'in_compound', 'allocated', 'awaiting position')
    ) then
    update public.trailers
    set operational_status = v_next_operational_status
    where id = v_booking.trailer_id;
  end if;

  insert into public.trailer_events (
    trailer_id, trailer_number, event_type, event_description, old_value, new_value, created_by, created_at
  )
  values (
    v_booking.trailer_id,
    coalesce(v_trailer.trailer_number, 'Unknown trailer'),
    'delivery_status_changed',
    format('Delivery status changed from %s to %s.', v_booking.status, p_target_status),
    jsonb_build_object(
      'delivery_booking_id', v_booking.id,
      'status', v_booking.status,
      'compound_position', v_trailer.compound_position,
      'operational_status', v_trailer.operational_status,
      'load_status', v_trailer.load_status
    ),
    jsonb_build_object(
      'delivery_booking_id', v_booking.id,
      'status', p_target_status,
      'compound_position', case when v_leave then null else v_trailer.compound_position end,
      'operational_status', case
        when v_leave then v_next_operational_status
        when p_target_status in ('on_delivery', 'delivered', 'waiting_collection') then v_next_operational_status
        else v_trailer.operational_status
      end,
      'load_status', v_trailer.load_status,
      'source_module', 'delivery',
      'physical_leave', v_leave
    ),
    p_performed_by,
    v_now
  );

  if p_target_status = 'delivered' and v_booking.delivered_at is null then
    insert into public.trailer_events (
      trailer_id, trailer_number, event_type, event_description, old_value, new_value, created_by, created_at
    )
    values (
      v_booking.trailer_id,
      coalesce(v_trailer.trailer_number, 'Unknown trailer'),
      'delivery_completed',
      'Delivery marked as completed.',
      null,
      jsonb_build_object('delivered_at', v_updated.delivered_at, 'delivery_booking_id', v_booking.id),
      p_performed_by,
      v_now
    );
  end if;

  if p_target_status = 'waiting_collection' and v_booking.waiting_collection_since is null then
    insert into public.trailer_events (
      trailer_id, trailer_number, event_type, event_description, old_value, new_value, created_by, created_at
    )
    values (
      v_booking.trailer_id,
      coalesce(v_trailer.trailer_number, 'Unknown trailer'),
      'waiting_collection_started',
      'Trailer is now waiting for collection.',
      jsonb_build_object('status', v_booking.status),
      jsonb_build_object('status', 'waiting_collection', 'waiting_collection_since', v_updated.waiting_collection_since),
      p_performed_by,
      v_now
    );
  end if;

  insert into public.trailer_activity_log (
    trailer_id, trailer_number, event_type, event_title, event_description,
    source_module, source_record_id, previous_status, new_status,
    previous_compound_position, new_compound_position, metadata, performed_by, created_at
  )
  values (
    v_booking.trailer_id,
    coalesce(v_trailer.trailer_number, 'Unknown trailer'),
    case when v_leave then 'delivery_physical_leave' else 'delivery_status_changed' end,
    case when v_leave then 'Delivery left Compound' else 'Delivery status changed' end,
    case
      when v_leave then format('Delivery left Compound from %s. Status changed from %s to %s.', v_previous_position, v_booking.status, p_target_status)
      else format('Delivery status changed from %s to %s.', v_booking.status, p_target_status)
    end,
    'delivery',
    v_booking.id,
    v_booking.status,
    p_target_status,
    v_trailer.compound_position,
    case when v_leave then null else v_trailer.compound_position end,
    jsonb_build_object(
      'previous_load_status', v_trailer.load_status,
      'new_load_status', v_trailer.load_status,
      'previous_operational_status', v_trailer.operational_status,
      'new_operational_status', case
        when v_leave then v_next_operational_status
        when p_target_status in ('on_delivery', 'delivered', 'waiting_collection') then v_next_operational_status
        else v_trailer.operational_status
      end,
      'physical_leave', v_leave,
      'delivered_at', v_updated.delivered_at
    ),
    p_performed_by,
    v_now
  );

  return v_updated;
end;
$$;

revoke execute on function public.advance_delivery_booking_lifecycle(uuid, text, text, text, boolean) from public;
revoke execute on function public.advance_delivery_booking_lifecycle(uuid, text, text, text, boolean) from anon;
grant execute on function public.advance_delivery_booking_lifecycle(uuid, text, text, text, boolean) to authenticated;
grant execute on function public.advance_delivery_booking_lifecycle(uuid, text, text, text, boolean) to service_role;

create or replace function public.complete_delivery_customer_collection(
  p_booking_id uuid,
  p_expected_current_status text,
  p_resulting_load_status text,
  p_collected_temperature_c numeric default null,
  p_performed_by text default null
)
returns public.delivery_bookings
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_booking public.delivery_bookings%rowtype;
  v_updated public.delivery_bookings%rowtype;
  v_trailer record;
  v_cleared_position text;
begin
  if p_resulting_load_status not in ('Empty', 'Loaded') then
    raise exception 'Collection physical outcome must be Empty or Loaded.';
  end if;

  select * into v_booking
  from public.delivery_bookings
  where id = p_booking_id
  for update;

  if not found then
    raise exception 'Delivery booking not found.';
  end if;

  if coalesce(auth.role(), '') <> 'service_role'
    and not exists (
      select 1
      from public.app_user_roles actor_role
      where actor_role.user_id = auth.uid()
        and actor_role.is_active = true
        and actor_role.role_key in ('administrator', 'supervisor', 'operator')
    )
    and not exists (
      select 1
      from public.drivers assigned_driver
      where assigned_driver.id = v_booking.driver_id
        and assigned_driver.user_id = auth.uid()
        and assigned_driver.active = true
    ) then
    raise exception 'Delivery collection permission denied.';
  end if;

  if v_booking.status is distinct from p_expected_current_status
    or v_booking.status <> 'waiting_collection' then
    raise exception 'Delivery booking is not awaiting customer collection.';
  end if;

  if v_booking.temperature_required and p_collected_temperature_c is null then
    raise exception 'Temperature reading is required before marking this booking as collected.';
  end if;

  select t.id, t.trailer_number, t.load_status, t.compound_position, t.operational_status
  into v_trailer
  from public.trailers t
  where t.id = v_booking.trailer_id
  for update;

  if not found then
    raise exception 'Linked trailer not found.';
  end if;

  update public.delivery_bookings
  set
    status = 'collected',
    collected_at = coalesce(collected_at, v_now),
    collected_temperature_c = coalesce(p_collected_temperature_c, collected_temperature_c),
    updated_at = v_now
  where id = v_booking.id
  returning * into v_updated;

  v_cleared_position := v_trailer.compound_position;

  update public.trailers
  set
    load_status = p_resulting_load_status,
    compound_position = null,
    operational_status = case
      when lower(trim(coalesce(operational_status, ''))) in ('in compound', 'in_compound', 'allocated', '')
        then 'Waiting Collection'
      else operational_status
    end
  where id = v_booking.trailer_id;

  insert into public.trailer_events (
    trailer_id, trailer_number, event_type, event_description, old_value, new_value, created_by, created_at
  )
  values (
    v_booking.trailer_id,
    v_trailer.trailer_number,
    'trailer_collected',
    format('Trailer collected from customer with physical outcome %s.', p_resulting_load_status),
    jsonb_build_object(
      'delivery_booking_id', v_booking.id,
      'status', v_booking.status,
      'load_status', v_trailer.load_status,
      'compound_position', v_trailer.compound_position
    ),
    jsonb_build_object(
      'delivery_booking_id', v_booking.id,
      'status', 'collected',
      'load_status', p_resulting_load_status,
      'compound_position', null,
      'source_module', 'delivery',
      'physical_return', false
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
    v_booking.trailer_id,
    v_trailer.trailer_number,
    'load_status_changed',
    'Customer collection completed',
    format('Trailer collected from customer as %s. Trailer remains off Compound.', p_resulting_load_status),
    'delivery',
    v_booking.id,
    v_booking.status,
    'collected',
    v_cleared_position,
    null,
    jsonb_build_object(
      'previous_load_status', v_trailer.load_status,
      'new_load_status', p_resulting_load_status,
      'physical_return', false,
      'leftover_compound_position_cleared', v_cleared_position is not null
    ),
    p_performed_by,
    v_now
  );

  return v_updated;
end;
$$;

revoke execute on function public.complete_delivery_customer_collection(uuid, text, text, numeric, text) from public;
revoke execute on function public.complete_delivery_customer_collection(uuid, text, text, numeric, text) from anon;
grant execute on function public.complete_delivery_customer_collection(uuid, text, text, numeric, text) to authenticated;
grant execute on function public.complete_delivery_customer_collection(uuid, text, text, numeric, text) to service_role;

-- Legacy leftover Delivery bay reconciliation.
-- Clears unique-index-held P01-P50 strings for trailers that are already physically
-- off Compound because of on_delivery / delivered / waiting_collection.
-- scheduled / ready keep their bay. Local trailers are not mutated.
-- load_status, departure_date, is_local, and Delivery status are not changed.
with legacy_off_compound_delivery_bays as (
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
  set
    compound_position = null,
    operational_status = case legacy.delivery_status
      when 'on_delivery' then 'On Delivery'
      else 'Waiting Collection'
    end
  from legacy_off_compound_delivery_bays legacy
  where t.id = legacy.trailer_id
  returning
    t.id as trailer_id,
    t.trailer_number,
    legacy.compound_position as previous_compound_position,
    t.load_status,
    legacy.operational_status as previous_operational_status,
    t.operational_status as new_operational_status,
    legacy.delivery_booking_id,
    legacy.delivery_status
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
      'Legacy leftover Compound position %s cleared for off-compound Delivery.',
      cleared.previous_compound_position
    ),
    jsonb_build_object(
      'compound_position', cleared.previous_compound_position,
      'operational_status', cleared.previous_operational_status,
      'load_status', cleared.load_status,
      'delivery_booking_id', cleared.delivery_booking_id,
      'delivery_status', cleared.delivery_status
    ),
    jsonb_build_object(
      'compound_position', null,
      'operational_status', cleared.new_operational_status,
      'load_status', cleared.load_status,
      'physical_leave', true,
      'physical_return', false,
      'reason', 'delivery_compound_presence_reconciliation',
      'previous_compound_position', cleared.previous_compound_position,
      'delivery_booking_id', cleared.delivery_booking_id,
      'delivery_status', cleared.delivery_status,
      'migration', '065',
      'source_module', 'delivery'
    ),
    'migration_065',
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
  'Legacy Delivery leftover Compound position cleared',
  format(
    'Leftover Compound position %s cleared so unique bay occupancy matches canonical Delivery presence.',
    cleared.previous_compound_position
  ),
  'delivery',
  cleared.delivery_booking_id,
  cleared.previous_operational_status,
  cleared.new_operational_status,
  cleared.previous_compound_position,
  null,
  jsonb_build_object(
    'reason', 'delivery_compound_presence_reconciliation',
    'previous_compound_position', cleared.previous_compound_position,
    'delivery_booking_id', cleared.delivery_booking_id,
    'delivery_status', cleared.delivery_status,
    'migration', '065',
    'previous_load_status', cleared.load_status,
    'new_load_status', cleared.load_status,
    'physical_leave', true,
    'physical_return', false
  ),
  'migration_065',
  now()
from cleared;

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
    raise exception 'Migration 065 reconciliation failed: leftover Delivery Compound positions remain.';
  end if;
end
$$;

commit;
