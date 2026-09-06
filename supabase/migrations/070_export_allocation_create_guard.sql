-- Export allocation write-time availability guard.
-- Additive. Does not change canonical Compound presence (063/065/067).
-- Does not change Stock Check, auth, or Operational Summary.
--
-- Relationship to Trailer Requests (064):
--   is_trailer_available_for_new_export_allocation
--     Canonical eligibility for a NEW Export allocation.
--     Matches JS isTrailerAvailableForNewExportAllocation:
--       trailer exists, not departed, load_status Empty,
--       operational_status not departed/maintenance/cancelled,
--       leftover off-compound operational status without a bay is excluded,
--       no active Export (allocated/delivered_empty/waiting_loading/collected_loaded
--         plus legacy aliases), no active Delivery (anything except collected/cancelled).
--     Does NOT require canonical P01–P50 presence.
--     Does NOT require is_local IS NOT TRUE.
--     Outsourced / no-bay Export remains allowed when otherwise Empty and uncommitted.
--
--   is_trailer_assignable_on_trailer_request_board
--     = canonical physical Compound presence
--       AND is_trailer_available_for_new_export_allocation
--     Trailer Request is the stricter subset: must also be physically in Compound.
--     allocate_trailer_request_line keeps using the board helper.
--     Do not call create_export_allocation from Trailer Request allocation.
--
-- assert_trailer_available_for_new_export_allocation is read-only (raises only).
-- It is not granted to authenticated so it cannot be used as a mutation path.
-- create_export_allocation is SECURITY DEFINER, checks operational staff, then
-- locks the trailer, asserts, and inserts in one transaction.

begin;

create or replace function public.is_trailer_available_for_new_export_allocation(p_trailer_id uuid)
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
      and lower(trim(coalesce(t.load_status, ''))) = 'empty'
      and lower(trim(coalesce(t.operational_status, ''))) not in ('departed', 'maintenance', 'cancelled')
      and not (
        replace(lower(trim(coalesce(t.operational_status, ''))), '_', ' ')
          in ('delivered empty', 'waiting loading', 'collected loaded')
        and public.normalize_compound_position(t.compound_position) is null
      )
      and not exists (
        select 1
        from public.export_allocations allocation
        where allocation.trailer_id = t.id
          and allocation.status in (
            'allocated',
            'delivered_empty',
            'waiting_loading',
            'collected_loaded',
            'collected_by_haulier',
            'loading',
            'loaded'
          )
      )
      and not exists (
        select 1
        from public.delivery_bookings booking
        where booking.trailer_id = t.id
          and booking.status not in ('collected', 'cancelled')
      )
  );
$$;

comment on function public.is_trailer_available_for_new_export_allocation(uuid) is
  'Canonical new-Export eligibility. Does not require Compound bay presence. Trailer Request board = this AND is_canonical_compound_physical_presence.';

revoke execute on function public.is_trailer_available_for_new_export_allocation(uuid) from public;
revoke execute on function public.is_trailer_available_for_new_export_allocation(uuid) from anon;
grant execute on function public.is_trailer_available_for_new_export_allocation(uuid) to authenticated;
grant execute on function public.is_trailer_available_for_new_export_allocation(uuid) to service_role;

create or replace function public.assert_trailer_available_for_new_export_allocation(p_trailer_id uuid)
returns void
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
  v_trailer record;
begin
  select
    t.id,
    t.departure_date,
    t.load_status,
    t.operational_status,
    t.compound_position
  into v_trailer
  from public.trailers t
  where t.id = p_trailer_id;

  if not found then
    raise exception 'Trailer was not found.';
  end if;

  if v_trailer.departure_date is not null then
    raise exception 'Trailer is no longer available for Export allocation.';
  end if;

  if lower(trim(coalesce(v_trailer.load_status, ''))) is distinct from 'empty' then
    raise exception 'Trailer is no longer Empty.';
  end if;

  if lower(trim(coalesce(v_trailer.operational_status, ''))) in ('departed', 'maintenance', 'cancelled') then
    raise exception 'Trailer is no longer available for Export allocation.';
  end if;

  if replace(lower(trim(coalesce(v_trailer.operational_status, ''))), '_', ' ')
       in ('delivered empty', 'waiting loading', 'collected loaded')
     and public.normalize_compound_position(v_trailer.compound_position) is null then
    raise exception 'Trailer is no longer in Compound.';
  end if;

  if exists (
    select 1
    from public.export_allocations allocation
    where allocation.trailer_id = v_trailer.id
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
    where booking.trailer_id = v_trailer.id
      and booking.status not in ('collected', 'cancelled')
  ) then
    raise exception 'Trailer is reserved for Delivery.';
  end if;

  if not public.is_trailer_available_for_new_export_allocation(v_trailer.id) then
    raise exception 'Trailer is no longer available for Export allocation.';
  end if;
end;
$$;

comment on function public.assert_trailer_available_for_new_export_allocation(uuid) is
  'Internal write-time assertion for new Export allocation. Raises only. Not a mutation path.';

revoke execute on function public.assert_trailer_available_for_new_export_allocation(uuid) from public;
revoke execute on function public.assert_trailer_available_for_new_export_allocation(uuid) from anon;
revoke execute on function public.assert_trailer_available_for_new_export_allocation(uuid) from authenticated;
grant execute on function public.assert_trailer_available_for_new_export_allocation(uuid) to service_role;

create or replace function public.is_trailer_assignable_on_trailer_request_board(p_trailer_id uuid)
returns boolean
language sql
stable
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.trailers t
    where t.id = p_trailer_id
      and public.is_canonical_compound_physical_presence(
        t.id,
        t.departure_date,
        t.is_local,
        t.compound_position
      )
      and public.is_trailer_available_for_new_export_allocation(t.id)
  );
$$;

comment on function public.is_trailer_assignable_on_trailer_request_board(uuid) is
  'Trailer Request board eligibility = canonical Compound presence AND new-Export availability. Stricter than create_export_allocation.';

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

  update public.compound_waiting_list
  set
    status = 'cancelled',
    notes = 'Automatically removed after export allocation creation.',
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

commit;
