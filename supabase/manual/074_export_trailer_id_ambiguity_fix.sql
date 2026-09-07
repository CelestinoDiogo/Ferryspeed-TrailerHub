-- Qualify Export CREATE/ASSIGN SQL so RETURNS TABLE output name trailer_id
-- does not collide with table columns under plpgsql.variable_conflict = error.
-- Same class as 069 (stock_check_id). Live production raised:
--   column reference "trailer_id" is ambiguous  (SQLSTATE 42702)
--
-- Replaces only:
--   public.create_export_allocation(...)
--   public.assign_export_allocation_trailer(...)
--
-- Does not change 070 availability, 071 Trailer Request board, 072 locking,
-- unique active Delivery, or canonical Compound presence.
-- CREATE OR REPLACE preserves existing grants; revoke/grant below are idempotent.
--
-- DO NOT apply until freeze review. Do NOT use supabase db push.

begin;

create or replace function public.create_export_allocation(
  p_trailer_id uuid,
  p_customer text,
  p_collection_date date,
  p_collection_address text default null,
  p_haulier text default null,
  p_booking_reference text default null,
  p_load_type text default null,
  p_expected_return_at timestamptz default null,
  p_priority text default 'normal',
  p_escort_needed boolean default false,
  p_notes text default null,
  p_performed_by text default null
)
returns table (
  allocation_id uuid,
  trailer_id uuid,
  trailer_number text,
  allocation_status text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_trailer record;
  v_allocation_id uuid;
  v_customer text := trim(coalesce(p_customer, ''));
  v_priority text := lower(trim(coalesce(p_priority, 'normal')));
  v_actor text := nullif(trim(coalesce(p_performed_by, '')), '');
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']) then
    raise exception 'Export allocation permission denied.';
  end if;

  if p_trailer_id is null then
    raise exception 'Trailer is required.';
  end if;

  if v_customer = '' then
    raise exception 'Customer is required.';
  end if;

  if p_collection_date is null then
    raise exception 'Collection Date is required.';
  end if;

  if v_priority not in ('low', 'normal', 'high', 'urgent') then
    raise exception 'Priority is invalid.';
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
    insert into public.export_allocations (
      trailer_id,
      trailer_number,
      customer,
      collection_address,
      haulier,
      booking_reference,
      load_type,
      collection_date,
      expected_return_at,
      priority,
      notes,
      status,
      allocated_at,
      updated_at,
      escort_needed,
      delivered_with_escort
    )
    values (
      v_trailer.id,
      v_trailer.trailer_number,
      v_customer,
      nullif(trim(coalesce(p_collection_address, '')), ''),
      nullif(trim(coalesce(p_haulier, '')), ''),
      nullif(trim(coalesce(p_booking_reference, '')), ''),
      nullif(trim(coalesce(p_load_type, '')), ''),
      p_collection_date,
      p_expected_return_at,
      v_priority,
      nullif(trim(coalesce(p_notes, '')), ''),
      'allocated',
      v_now,
      v_now,
      coalesce(p_escort_needed, false),
      false
    )
    returning id into v_allocation_id;
  exception
    when unique_violation then
      raise exception 'This trailer already has an active export allocation.';
  end;

  update public.compound_waiting_list waiting
  set
    status = 'cancelled',
    notes = 'Automatically removed after export allocation creation.',
    updated_at = v_now
  where waiting.trailer_id = v_trailer.id
    and waiting.status = 'waiting';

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
    'export_allocation_created',
    format('Trailer allocated to %s.', v_customer),
    null,
    jsonb_build_object(
      'export_allocation_id', v_allocation_id,
      'customer', v_customer,
      'collection_date', p_collection_date,
      'status', 'allocated',
      'trailer_id', v_trailer.id
    ),
    v_actor,
    v_now
  );

  return query
  select v_allocation_id, v_trailer.id, v_trailer.trailer_number, 'allocated'::text;
end;
$$;

comment on function public.create_export_allocation(uuid, text, date, text, text, text, text, timestamptz, text, boolean, text, text) is
  'Atomic new Export allocation. Locks trailer, asserts canonical availability, inserts allocation, cancels waiting, writes trailer_events.';

revoke execute on function public.create_export_allocation(uuid, text, date, text, text, text, text, timestamptz, text, boolean, text, text) from public;
revoke execute on function public.create_export_allocation(uuid, text, date, text, text, text, text, timestamptz, text, boolean, text, text) from anon;
grant execute on function public.create_export_allocation(uuid, text, date, text, text, text, text, timestamptz, text, boolean, text, text) to authenticated;
grant execute on function public.create_export_allocation(uuid, text, date, text, text, text, text, timestamptz, text, boolean, text, text) to service_role;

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
    update public.export_allocations allocation
    set
      trailer_id = v_trailer.id,
      trailer_number = v_trailer.trailer_number,
      updated_at = v_now
    where allocation.id = v_allocation.id
      and allocation.status = 'allocated'
      and allocation.trailer_id is not distinct from v_allocation.trailer_id;
  exception
    when unique_violation then
      raise exception 'This trailer already has an active export allocation.';
  end;

  if not found then
    raise exception 'Allocation changed by another user. Refresh and try again.';
  end if;

  update public.compound_waiting_list waiting
  set
    status = 'cancelled',
    notes = 'Automatically removed after export trailer assignment.',
    updated_at = v_now
  where waiting.trailer_id = v_trailer.id
    and waiting.status = 'waiting';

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
