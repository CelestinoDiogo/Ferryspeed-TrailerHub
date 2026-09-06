-- Delivery reservation concurrency hardening.
-- Additive. Does not edit 063, 065, 067, 068, 069, 070, or 071 in place.
-- Does not change Compound presence, Stock Check, or Trailer Request eligibility.
--
-- Production apply order (Supabase numeric): 070 then 071 then 072.
-- 072 does not call 071 functions. Delivery protection is independent of 071.
-- Export assign RPC calls 070 assert_trailer_available_for_new_export_allocation
-- (resolved at runtime). Apply 070 before 072. Do not apply 071 before 070.
--
-- Why a trigger is required:
-- RLS still allows operational staff to INSERT/UPDATE delivery_bookings.
-- RPC conversion alone cannot stop a leftover browser/table write.
-- The trigger acquires the SAME per-trailer lock as Export CREATE (070)
-- and Trailer Request allocate (064) before a new/resumed reservation.
--
-- Unique index is the Delivery vs Delivery last line of defence.
-- Migration is fail-closed: if duplicate active bookings exist, it raises
-- and does not delete or merge historical rows.

begin;

-- ---------------------------------------------------------------------------
-- 1. Fail closed if multiple active Deliveries already exist per trailer
-- ---------------------------------------------------------------------------

do $$
declare
  v_duplicates text;
begin
  select string_agg(format('%s x%s', trailer_id, active_count), ', ' order by active_count desc, trailer_id::text)
  into v_duplicates
  from (
    select trailer_id, count(*)::int as active_count
    from public.delivery_bookings
    where trailer_id is not null
      and status not in ('collected', 'cancelled')
    group by trailer_id
    having count(*) > 1
  ) duplicated;

  if v_duplicates is not null then
    raise exception using
      message = format(
        'BLOCKED: multiple active delivery_bookings exist for the same trailer (%s). Resolve duplicates before applying 072. No rows were deleted or merged.',
        v_duplicates
      );
  end if;
end
$$;

create unique index if not exists idx_delivery_bookings_one_active_per_trailer
  on public.delivery_bookings (trailer_id)
  where trailer_id is not null
    and status not in ('collected', 'cancelled');

comment on index public.idx_delivery_bookings_one_active_per_trailer is
  'At most one reserving Delivery per trailer. Reserving = status not in collected/cancelled.';

-- ---------------------------------------------------------------------------
-- 2. Shared reservation helpers
-- ---------------------------------------------------------------------------

create or replace function public.is_reserving_delivery_booking_status(p_status text)
returns boolean
language sql
immutable
set search_path = pg_catalog, public
as $$
  select coalesce(lower(trim(p_status)), '') <> ''
    and lower(trim(p_status)) not in ('collected', 'cancelled');
$$;

comment on function public.is_reserving_delivery_booking_status(text) is
  'Canonical reserving Delivery = status not in collected/cancelled. Includes scheduled and ready.';

revoke execute on function public.is_reserving_delivery_booking_status(text) from public;
revoke execute on function public.is_reserving_delivery_booking_status(text) from anon;
grant execute on function public.is_reserving_delivery_booking_status(text) to authenticated;
grant execute on function public.is_reserving_delivery_booking_status(text) to service_role;

create or replace function public.lock_trailer_for_job_reservation(p_trailer_id uuid)
returns uuid
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_trailer_id uuid;
begin
  if p_trailer_id is null then
    raise exception 'Trailer is required.';
  end if;

  select t.id
  into v_trailer_id
  from public.trailers t
  where t.id = p_trailer_id
  for update;

  if not found then
    raise exception 'Trailer was not found.';
  end if;

  return v_trailer_id;
end;
$$;

comment on function public.lock_trailer_for_job_reservation(uuid) is
  'Acquires SELECT ... FROM trailers WHERE id = ... FOR UPDATE. Same lock as Export CREATE and Trailer Request allocate.';

revoke execute on function public.lock_trailer_for_job_reservation(uuid) from public;
revoke execute on function public.lock_trailer_for_job_reservation(uuid) from anon;
revoke execute on function public.lock_trailer_for_job_reservation(uuid) from authenticated;
grant execute on function public.lock_trailer_for_job_reservation(uuid) to service_role;

create or replace function public.assert_trailer_free_for_delivery_reservation(
  p_trailer_id uuid,
  p_exclude_booking_id uuid default null
)
returns void
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if exists (
    select 1
    from public.export_allocations allocation
    where allocation.trailer_id = p_trailer_id
      and allocation.status in (
        'allocated',
        'delivered_empty',
        'waiting_loading',
        'collected_loaded',
        'collected_by_haulier',
        'loading',
        'loaded'
      )
  ) then
    raise exception 'This trailer already has an active export allocation.';
  end if;

  if exists (
    select 1
    from public.delivery_bookings booking
    where booking.trailer_id = p_trailer_id
      and public.is_reserving_delivery_booking_status(booking.status)
      and (p_exclude_booking_id is null or booking.id is distinct from p_exclude_booking_id)
  ) then
    raise exception 'This trailer already has an active delivery booking.';
  end if;
end;
$$;

comment on function public.assert_trailer_free_for_delivery_reservation(uuid, uuid) is
  'Internal. Caller must already hold trailers FOR UPDATE. Raises only.';

revoke execute on function public.assert_trailer_free_for_delivery_reservation(uuid, uuid) from public;
revoke execute on function public.assert_trailer_free_for_delivery_reservation(uuid, uuid) from anon;
revoke execute on function public.assert_trailer_free_for_delivery_reservation(uuid, uuid) from authenticated;
grant execute on function public.assert_trailer_free_for_delivery_reservation(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Canonical Delivery CREATE
-- ---------------------------------------------------------------------------

create or replace function public.create_delivery_booking(
  p_trailer_id uuid,
  p_delivery_date date,
  p_driver_id uuid default null,
  p_delivery_time time default null,
  p_customer text default null,
  p_consignee text default null,
  p_delivery_location text default null,
  p_booking_reference text default null,
  p_escort_required boolean default false,
  p_status text default 'scheduled',
  p_notes text default null
)
returns table (
  booking_id uuid
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_status text := lower(trim(coalesce(p_status, 'scheduled')));
  v_booking_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']) then
    raise exception 'Delivery booking permission denied.';
  end if;

  if p_trailer_id is null then
    raise exception 'Trailer is required.';
  end if;

  if p_delivery_date is null then
    raise exception 'Delivery Date is required.';
  end if;

  if v_status not in (
    'scheduled',
    'ready',
    'on_delivery',
    'delivered',
    'waiting_collection',
    'collected',
    'cancelled'
  ) then
    raise exception 'Delivery status is invalid.';
  end if;

  perform public.lock_trailer_for_job_reservation(p_trailer_id);

  if public.is_reserving_delivery_booking_status(v_status) then
    perform public.assert_trailer_free_for_delivery_reservation(p_trailer_id, null);
  end if;

  begin
    insert into public.delivery_bookings (
      trailer_id,
      driver_id,
      delivery_date,
      delivery_time,
      customer,
      consignee,
      delivery_location,
      booking_reference,
      escort_required,
      delivered_with_escort,
      status,
      notes,
      created_at,
      updated_at
    )
    values (
      p_trailer_id,
      p_driver_id,
      p_delivery_date,
      p_delivery_time,
      nullif(trim(coalesce(p_customer, '')), ''),
      nullif(trim(coalesce(p_consignee, '')), ''),
      nullif(trim(coalesce(p_delivery_location, '')), ''),
      nullif(trim(coalesce(p_booking_reference, '')), ''),
      coalesce(p_escort_required, false),
      false,
      v_status,
      nullif(trim(coalesce(p_notes, '')), ''),
      v_now,
      v_now
    )
    returning id into v_booking_id;
  exception
    when unique_violation then
      raise exception 'This trailer already has an active delivery booking.';
  end;

  return query select v_booking_id;
end;
$$;

comment on function public.create_delivery_booking(uuid, date, uuid, time, text, text, text, text, boolean, text, text) is
  'Atomic Delivery CREATE. Locks trailer, rejects active Export and active Delivery, then inserts.';

revoke execute on function public.create_delivery_booking(uuid, date, uuid, time, text, text, text, text, boolean, text, text) from public;
revoke execute on function public.create_delivery_booking(uuid, date, uuid, time, text, text, text, text, boolean, text, text) from anon;
grant execute on function public.create_delivery_booking(uuid, date, uuid, time, text, text, text, text, boolean, text, text) to authenticated;
grant execute on function public.create_delivery_booking(uuid, date, uuid, time, text, text, text, text, boolean, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Reactivation: released -> reserving is a NEW reservation
-- ---------------------------------------------------------------------------

create or replace function public.reactivate_delivery_booking(
  p_booking_id uuid,
  p_target_status text
)
returns table (
  booking_id uuid,
  booking_status text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_target text := lower(trim(coalesce(p_target_status, '')));
  v_booking public.delivery_bookings%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']) then
    raise exception 'Delivery booking permission denied.';
  end if;

  if p_booking_id is null then
    raise exception 'Delivery booking is required.';
  end if;

  if v_target not in (
    'scheduled',
    'ready',
    'on_delivery',
    'delivered',
    'waiting_collection'
  ) then
    raise exception 'Delivery reactivation target is invalid.';
  end if;

  select *
  into v_booking
  from public.delivery_bookings
  where id = p_booking_id
  for update;

  if not found then
    raise exception 'Delivery booking not found.';
  end if;

  if v_booking.status is not distinct from v_target then
    return query select v_booking.id, v_booking.status;
    return;
  end if;

  if public.is_reserving_delivery_booking_status(v_booking.status) then
    raise exception 'Delivery booking is already active.';
  end if;

  perform public.lock_trailer_for_job_reservation(v_booking.trailer_id);
  perform public.assert_trailer_free_for_delivery_reservation(v_booking.trailer_id, v_booking.id);

  update public.delivery_bookings
  set
    status = v_target,
    updated_at = v_now
  where id = v_booking.id;

  return query select v_booking.id, v_target;
end;
$$;

comment on function public.reactivate_delivery_booking(uuid, text) is
  'Atomic released -> reserving. Locks trailer, rejects active Export and another active Delivery.';

revoke execute on function public.reactivate_delivery_booking(uuid, text) from public;
revoke execute on function public.reactivate_delivery_booking(uuid, text) from anon;
grant execute on function public.reactivate_delivery_booking(uuid, text) to authenticated;
grant execute on function public.reactivate_delivery_booking(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Bypass protection: same trailer lock on direct INSERT / reservation UPDATE
-- ---------------------------------------------------------------------------

create or replace function public.enforce_delivery_booking_reservation_guard()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_becoming_reservation boolean := false;
begin
  if tg_op = 'INSERT' then
    if not public.is_reserving_delivery_booking_status(new.status) then
      return new;
    end if;

    perform public.lock_trailer_for_job_reservation(new.trailer_id);
    perform public.assert_trailer_free_for_delivery_reservation(new.trailer_id, null);
    return new;
  end if;

  if not public.is_reserving_delivery_booking_status(new.status) then
    return new;
  end if;

  v_becoming_reservation :=
    not public.is_reserving_delivery_booking_status(old.status)
    or old.trailer_id is distinct from new.trailer_id;

  if not v_becoming_reservation then
    return new;
  end if;

  perform public.lock_trailer_for_job_reservation(new.trailer_id);
  perform public.assert_trailer_free_for_delivery_reservation(new.trailer_id, new.id);
  return new;
end;
$$;

comment on function public.enforce_delivery_booking_reservation_guard() is
  'BEFORE INSERT/UPDATE guard. Locks trailers for new/resumed reservations. Skips collected/cancelled and same-booking lifecycle.';

revoke execute on function public.enforce_delivery_booking_reservation_guard() from public;
revoke execute on function public.enforce_delivery_booking_reservation_guard() from anon;
revoke execute on function public.enforce_delivery_booking_reservation_guard() from authenticated;
grant execute on function public.enforce_delivery_booking_reservation_guard() to service_role;

drop trigger if exists delivery_bookings_reservation_guard on public.delivery_bookings;

create trigger delivery_bookings_reservation_guard
before insert or update of trailer_id, status
on public.delivery_bookings
for each row
execute function public.enforce_delivery_booking_reservation_guard();

-- ---------------------------------------------------------------------------
-- 6. Export trailer assignment: same per-trailer lock
-- ---------------------------------------------------------------------------

create or replace function public.assign_export_allocation_trailer(
  p_allocation_id uuid,
  p_trailer_id uuid,
  p_performed_by text default null
)
returns table (
  allocation_id uuid,
  trailer_id uuid,
  trailer_number text,
  previous_trailer_id uuid,
  previous_trailer_number text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_actor text := nullif(trim(coalesce(p_performed_by, '')), '');
  v_allocation record;
  v_trailer record;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']) then
    raise exception 'Export allocation permission denied.';
  end if;

  if p_allocation_id is null then
    raise exception 'Export allocation is required.';
  end if;

  if p_trailer_id is null then
    raise exception 'Trailer is required.';
  end if;

  select allocation.id, allocation.trailer_id, allocation.trailer_number, allocation.status, allocation.customer
  into v_allocation
  from public.export_allocations allocation
  where allocation.id = p_allocation_id
  for update;

  if not found then
    raise exception 'Export allocation was not found.';
  end if;

  if v_allocation.status is distinct from 'allocated' then
    raise exception 'Trailer cannot be changed after status progressed beyond allocated.';
  end if;

  if v_allocation.trailer_id is not distinct from p_trailer_id then
    return query
    select v_allocation.id, v_allocation.trailer_id, v_allocation.trailer_number, v_allocation.trailer_id, v_allocation.trailer_number;
    return;
  end if;

  select t.id, t.trailer_number
  into v_trailer
  from public.trailers t
  where t.id = p_trailer_id
  for update;

  if not found then
    raise exception 'Trailer was not found.';
  end if;

  perform public.assert_trailer_available_for_new_export_allocation(v_trailer.id);

  begin
    update public.export_allocations
    set
      trailer_id = v_trailer.id,
      trailer_number = v_trailer.trailer_number,
      updated_at = v_now
    where id = v_allocation.id
      and status = 'allocated'
      and trailer_id is not distinct from v_allocation.trailer_id;
  exception
    when unique_violation then
      raise exception 'This trailer already has an active export allocation.';
  end;

  if not found then
    raise exception 'Allocation changed by another user. Refresh and try again.';
  end if;

  update public.compound_waiting_list
  set
    status = 'cancelled',
    notes = 'Automatically removed after export trailer assignment.',
    updated_at = v_now
  where trailer_id = v_trailer.id
    and status = 'waiting';

  insert into public.trailer_events (
    trailer_id,
    trailer_number,
    event_type,
    event_description,
    old_value,
    new_value,
    created_by,
    created_at
  )
  values (
    v_trailer.id,
    coalesce(v_trailer.trailer_number, 'Unknown trailer'),
    'export_allocation_updated',
    case
      when v_allocation.trailer_id is null then
        format('Trailer %s assigned to previously unassigned export allocation.', coalesce(v_trailer.trailer_number, v_trailer.id::text))
      else
        format('Export allocation trailer changed to %s.', coalesce(v_trailer.trailer_number, v_trailer.id::text))
    end,
    jsonb_build_object(
      'export_allocation_id', v_allocation.id,
      'trailer_id', v_allocation.trailer_id,
      'trailer_number', v_allocation.trailer_number,
      'status', v_allocation.status
    ),
    jsonb_build_object(
      'export_allocation_id', v_allocation.id,
      'trailer_id', v_trailer.id,
      'trailer_number', v_trailer.trailer_number,
      'status', v_allocation.status,
      'customer', v_allocation.customer
    ),
    v_actor,
    v_now
  );

  return query
  select
    v_allocation.id,
    v_trailer.id,
    v_trailer.trailer_number,
    v_allocation.trailer_id,
    v_allocation.trailer_number;
end;
$$;

comment on function public.assign_export_allocation_trailer(uuid, uuid, text) is
  'Atomic Export trailer assign. Locks trailer, asserts 070 availability, then assigns.';

revoke execute on function public.assign_export_allocation_trailer(uuid, uuid, text) from public;
revoke execute on function public.assign_export_allocation_trailer(uuid, uuid, text) from anon;
grant execute on function public.assign_export_allocation_trailer(uuid, uuid, text) to authenticated;
grant execute on function public.assign_export_allocation_trailer(uuid, uuid, text) to service_role;

commit;
