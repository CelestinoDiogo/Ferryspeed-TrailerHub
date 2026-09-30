-- Individual Full Load for Customer.
-- Additive. Does not edit 051, 065, 070, 072, or 075 in place.
-- Does not change confirm_vessel_trailer_arrival, create_delivery_booking,
-- Compound presence, or Bulk Confirm Reception.
--
-- One transaction:
--   confirm_vessel_trailer_arrival (Loaded, compound or awaiting_position)
--   then create_delivery_booking (scheduled)
--   then the same delivery_booking_created trailer event as manual Delivery create.
-- A failure in delivery creation rolls back reception.
-- An active Export fails inside create_delivery_booking and rolls this transaction back.
-- Retry of an already received trailer returns the existing active delivery.
-- It does not create a delivery to repair a reception that has no active delivery.

begin;

create or replace function public.confirm_vessel_trailer_full_load_for_customer(
  p_vessel_operation_trailer_id uuid,
  p_received_at timestamptz,
  p_compound_position text,
  p_arrival_notes text,
  p_condition_on_arrival text,
  p_confirmed_by text,
  p_customer text,
  p_destination text,
  p_trailer_source text,
  p_external_company text,
  p_delivery_date date default null,
  p_booking_reference text default null
)
returns table (
  trailer_id uuid,
  delivery_booking_id uuid
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_row record;
  v_received_at timestamptz;
  v_customer text;
  v_delivery_date date;
  v_booking_reference text;
  v_trailer_id uuid;
  v_booking_id uuid;
  v_active_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not exists (
      select 1
      from public.app_user_roles actor_role
      where actor_role.user_id = auth.uid()
        and actor_role.is_active = true
        and actor_role.role_key in ('administrator', 'supervisor', 'operator')
    ) then
    raise exception 'Vessel arrival permission denied.';
  end if;

  if p_vessel_operation_trailer_id is null then
    raise exception 'Vessel operation trailer not found.';
  end if;

  select vot.*
  into v_row
  from public.vessel_operation_trailers vot
  join public.vessel_operations vo on vo.id = vot.vessel_operation_id
  where vot.id = p_vessel_operation_trailer_id
  for update of vot, vo;

  if not found then
    raise exception 'Vessel operation trailer not found.';
  end if;

  if v_row.arrival_record_id is not null then
    if not exists (
      select 1
      from public.trailers existing_trailer
      where existing_trailer.id = v_row.arrival_record_id
    ) then
      raise exception 'Full Load consistency error: reception is already confirmed and the received trailer record is missing. A delivery was not created.';
    end if;

    perform public.lock_trailer_for_job_reservation(v_row.arrival_record_id);

    select count(*)::integer
    into v_active_count
    from public.delivery_bookings booking
    where booking.trailer_id = v_row.arrival_record_id
      and public.is_reserving_delivery_booking_status(booking.status);

    if v_active_count = 1 then
      select booking.id
      into strict v_booking_id
      from public.delivery_bookings booking
      where booking.trailer_id = v_row.arrival_record_id
        and public.is_reserving_delivery_booking_status(booking.status);

      return query
      select v_row.arrival_record_id, v_booking_id;
      return;
    end if;

    if v_active_count = 0 then
      raise exception 'Full Load consistency error: reception is already confirmed and no active delivery exists. A delivery was not created.';
    end if;

    raise exception 'Full Load consistency error: more than one active delivery exists for this trailer.';
  end if;

  v_customer := nullif(trim(coalesce(p_customer, '')), '');
  if v_customer is null then
    raise exception 'Customer is required for Full Load for Customer.';
  end if;

  if p_destination is distinct from 'compound'
    and p_destination is distinct from 'awaiting_position' then
    raise exception 'Full Load destination must be Compound or Waiting Compound.';
  end if;

  if p_destination = 'compound' and nullif(trim(coalesce(p_compound_position, '')), '') is null then
    raise exception 'Compound position is required for Full Load into Compound.';
  end if;

  v_received_at := coalesce(p_received_at, now());
  v_delivery_date := coalesce(
    p_delivery_date,
    (v_received_at at time zone 'Europe/Guernsey')::date
  );
  v_booking_reference := coalesce(
    nullif(trim(coalesce(v_row.booking_reference, '')), ''),
    nullif(trim(coalesce(p_booking_reference, '')), '')
  );

  v_trailer_id := public.confirm_vessel_trailer_arrival(
    p_vessel_operation_trailer_id => p_vessel_operation_trailer_id,
    p_received_at => v_received_at,
    p_compound_position => p_compound_position,
    p_arrival_notes => p_arrival_notes,
    p_condition_on_arrival => p_condition_on_arrival,
    p_confirmed_by => p_confirmed_by,
    p_explicit_load_status => 'Loaded',
    p_customer => v_customer,
    p_destination => p_destination,
    p_trailer_source => p_trailer_source,
    p_external_company => p_external_company,
    p_is_local => false
  );

  if v_trailer_id is null then
    raise exception 'Unable to confirm vessel reception.';
  end if;

  select created.booking_id
  into v_booking_id
  from public.create_delivery_booking(
    p_trailer_id => v_trailer_id,
    p_delivery_date => v_delivery_date,
    p_customer => v_customer,
    p_booking_reference => v_booking_reference,
    p_status => 'scheduled'
  ) as created;

  if v_booking_id is null then
    raise exception 'Unable to create delivery booking.';
  end if;

  insert into public.trailer_events (
    trailer_id,
    trailer_number,
    event_type,
    event_description,
    old_value,
    new_value,
    created_by
  )
  values (
    v_trailer_id,
    coalesce(nullif(trim(coalesce(v_row.trailer_number, '')), ''), 'Unknown'),
    'delivery_booking_created',
    format('Delivery booking created for %s.', v_delivery_date),
    null,
    jsonb_build_object(
      'delivery_date', v_delivery_date,
      'delivery_time', null,
      'customer', v_customer,
      'status', 'scheduled'
    ),
    nullif(trim(coalesce(p_confirmed_by, '')), '')
  );

  return query
  select v_trailer_id, v_booking_id;
end;
$$;

comment on function public.confirm_vessel_trailer_full_load_for_customer(uuid, timestamptz, text, text, text, text, text, text, text, text, date, text) is
  'Atomic individual Full Load reception. Calls confirm_vessel_trailer_arrival then create_delivery_booking. Scheduled delivery only. Does not move the trailer out of Compound.';

revoke execute on function public.confirm_vessel_trailer_full_load_for_customer(uuid, timestamptz, text, text, text, text, text, text, text, text, date, text) from public;
revoke execute on function public.confirm_vessel_trailer_full_load_for_customer(uuid, timestamptz, text, text, text, text, text, text, text, text, date, text) from anon;
grant execute on function public.confirm_vessel_trailer_full_load_for_customer(uuid, timestamptz, text, text, text, text, text, text, text, text, date, text) to authenticated;
grant execute on function public.confirm_vessel_trailer_full_load_for_customer(uuid, timestamptz, text, text, text, text, text, text, text, text, date, text) to service_role;

commit;
