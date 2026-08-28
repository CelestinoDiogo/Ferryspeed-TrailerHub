-- Trailer Request V1: weekly customer demand lines.
-- Planning demand is not an Export allocation until a trailer is assigned.
-- Do not treat this file as applied to production until approved.

begin;

alter table public.export_allocations
  add column if not exists request_line_id uuid;

create table if not exists public.trailer_request_lines (
  id uuid primary key default gen_random_uuid(),
  customer text not null,
  week_commencing date not null,
  collection_date date not null,
  collection_address text not null,
  load_type text not null,
  requested_trailer_type text not null,
  priority text not null,
  booking_reference text,
  expected_return_at timestamptz,
  notes text,
  status text not null default 'outstanding',
  export_allocation_id uuid,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trailer_request_lines_customer_check check (length(trim(customer)) > 0),
  constraint trailer_request_lines_address_check check (length(trim(collection_address)) > 0),
  constraint trailer_request_lines_load_type_check check (length(trim(load_type)) > 0),
  constraint trailer_request_lines_trailer_type_check check (length(trim(requested_trailer_type)) > 0),
  constraint trailer_request_lines_priority_check check (priority in ('low', 'normal', 'high', 'urgent')),
  constraint trailer_request_lines_status_check check (status in ('outstanding', 'allocated', 'cancelled')),
  constraint trailer_request_lines_collection_in_week_check check (
    collection_date >= week_commencing
    and collection_date < week_commencing + 7
  )
);

create unique index if not exists idx_trailer_request_lines_export_allocation_id
  on public.trailer_request_lines (export_allocation_id)
  where export_allocation_id is not null;

create index if not exists idx_trailer_request_lines_week_commencing
  on public.trailer_request_lines (week_commencing);

create index if not exists idx_trailer_request_lines_customer
  on public.trailer_request_lines (customer);

create index if not exists idx_trailer_request_lines_status
  on public.trailer_request_lines (status);

create unique index if not exists idx_export_allocations_request_line_id
  on public.export_allocations (request_line_id)
  where request_line_id is not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'export_allocations_request_line_id_fkey'
  ) then
    alter table public.export_allocations
      add constraint export_allocations_request_line_id_fkey
      foreign key (request_line_id)
      references public.trailer_request_lines (id)
      on delete set null;
  end if;
end
$$;

comment on table public.trailer_request_lines is
  'Weekly customer trailer demand. Not an Export allocation until a trailer is assigned.';

comment on column public.export_allocations.request_line_id is
  'Optional Trailer Request line that created this allocation. Null for manual/Excel Export jobs.';

alter table public.trailer_request_lines enable row level security;

drop policy if exists "Operational staff can read trailer request lines" on public.trailer_request_lines;
drop policy if exists "Operational staff can insert trailer request lines" on public.trailer_request_lines;
drop policy if exists "Operational staff can update trailer request lines" on public.trailer_request_lines;
drop policy if exists "Managers can delete trailer request lines" on public.trailer_request_lines;

create policy "Operational staff can read trailer request lines"
  on public.trailer_request_lines for select to authenticated
  using (public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']));

create policy "Operational staff can insert trailer request lines"
  on public.trailer_request_lines for insert to authenticated
  with check (public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']));

create policy "Operational staff can update trailer request lines"
  on public.trailer_request_lines for update to authenticated
  using (public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']))
  with check (public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']));

create policy "Managers can delete trailer request lines"
  on public.trailer_request_lines for delete to authenticated
  using (public.is_active_operational_staff(array['administrator', 'supervisor']));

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
      and lower(trim(coalesce(t.load_status, ''))) = 'empty'
      and lower(trim(coalesce(t.operational_status, ''))) not in ('departed', 'maintenance', 'cancelled')
      and not exists (
        select 1
        from public.export_allocations allocation
        where allocation.trailer_id = t.id
          and allocation.status in ('allocated', 'delivered_empty', 'waiting_loading', 'collected_loaded')
      )
      and not exists (
        select 1
        from public.delivery_bookings booking
        where booking.trailer_id = t.id
          and booking.status not in ('collected', 'cancelled')
      )
  );
$$;

revoke execute on function public.is_trailer_assignable_on_trailer_request_board(uuid) from public;
revoke execute on function public.is_trailer_assignable_on_trailer_request_board(uuid) from anon;
grant execute on function public.is_trailer_assignable_on_trailer_request_board(uuid) to authenticated;
grant execute on function public.is_trailer_assignable_on_trailer_request_board(uuid) to service_role;

create or replace function public.create_trailer_request_lines(
  p_customer text,
  p_week_commencing date,
  p_collection_date date,
  p_collection_address text,
  p_load_type text,
  p_requested_trailer_type text,
  p_priority text,
  p_quantity integer,
  p_booking_reference text default null,
  p_expected_return_at timestamptz default null,
  p_notes text default null,
  p_created_by text default null
)
returns setof public.trailer_request_lines
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']) then
    raise exception 'Trailer Request permission denied.';
  end if;

  if p_quantity is null or p_quantity < 1 or p_quantity > 40 then
    raise exception 'Quantity must be between 1 and 40.';
  end if;

  return query
  with inserted as (
    insert into public.trailer_request_lines (
      customer,
      week_commencing,
      collection_date,
      collection_address,
      load_type,
      requested_trailer_type,
      priority,
      booking_reference,
      expected_return_at,
      notes,
      status,
      created_by
    )
    select
      trim(p_customer),
      p_week_commencing,
      p_collection_date,
      trim(p_collection_address),
      trim(p_load_type),
      trim(p_requested_trailer_type),
      p_priority,
      nullif(trim(coalesce(p_booking_reference, '')), ''),
      p_expected_return_at,
      nullif(trim(coalesce(p_notes, '')), ''),
      'outstanding',
      nullif(trim(coalesce(p_created_by, '')), '')
    from generate_series(1, p_quantity)
    returning *
  ),
  logged as (
    insert into public.trailer_activity_log (
      trailer_id, trailer_number, event_type, event_title, event_description,
      source_module, source_record_id, previous_status, new_status, metadata, performed_by, created_at
    )
    select
      null,
      inserted.customer,
      'note_added',
      'Trailer request created',
      format('Outstanding trailer request created for %s on %s.', inserted.customer, inserted.collection_date),
      'export',
      inserted.id,
      null,
      'outstanding',
      jsonb_build_object(
        'trailer_request_line_id', inserted.id,
        'created', true,
        'export_allocation_id', null
      ),
      nullif(trim(coalesce(p_created_by, '')), ''),
      now()
    from inserted
    returning source_record_id
  )
  select inserted.*
  from inserted
  where exists (select 1 from logged);
end;
$$;

revoke execute on function public.create_trailer_request_lines(text, date, date, text, text, text, text, integer, text, timestamptz, text, text) from public;
revoke execute on function public.create_trailer_request_lines(text, date, date, text, text, text, text, integer, text, timestamptz, text, text) from anon;
grant execute on function public.create_trailer_request_lines(text, date, date, text, text, text, text, integer, text, timestamptz, text, text) to authenticated;
grant execute on function public.create_trailer_request_lines(text, date, date, text, text, text, text, integer, text, timestamptz, text, text) to service_role;

create or replace function public.allocate_trailer_request_line(
  p_request_line_id uuid,
  p_trailer_id uuid,
  p_performed_by text default null
)
returns table (
  request_line_id uuid,
  export_allocation_id uuid,
  trailer_id uuid,
  trailer_number text,
  request_status text
)
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_line public.trailer_request_lines;
  v_trailer record;
  v_allocation_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']) then
    raise exception 'Trailer Request permission denied.';
  end if;

  select line.*
  into v_line
  from public.trailer_request_lines line
  where line.id = p_request_line_id
  for update;

  if not found then
    raise exception 'Trailer request line was not found.';
  end if;

  if v_line.status is distinct from 'outstanding' then
    raise exception 'Trailer request line is not outstanding.';
  end if;

  select t.id, t.trailer_number, t.compound_position, t.load_status, t.operational_status, t.trailer_type
  into v_trailer
  from public.trailers t
  where t.id = p_trailer_id
  for update;

  if not found then
    raise exception 'Trailer was not found.';
  end if;

  if not public.is_trailer_assignable_on_trailer_request_board(v_trailer.id) then
    raise exception 'This trailer is no longer available for allocation.';
  end if;

  insert into public.export_allocations (
    trailer_id,
    trailer_number,
    customer,
    collection_address,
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
    delivered_with_escort,
    request_line_id
  )
  values (
    v_trailer.id,
    v_trailer.trailer_number,
    v_line.customer,
    v_line.collection_address,
    v_line.booking_reference,
    v_line.load_type,
    v_line.collection_date,
    v_line.expected_return_at,
    v_line.priority,
    v_line.notes,
    'allocated',
    v_now,
    v_now,
    false,
    false,
    v_line.id
  )
  returning id into v_allocation_id;

  update public.trailer_request_lines
  set
    status = 'allocated',
    export_allocation_id = v_allocation_id,
    updated_at = v_now
  where id = v_line.id;

  insert into public.trailer_events (
    trailer_id, trailer_number, event_type, event_description, old_value, new_value, created_by, created_at
  )
  values (
    v_trailer.id,
    coalesce(v_trailer.trailer_number, 'Unknown trailer'),
    'export_allocation_status_changed',
    format('Trailer request allocated %s to %s.', coalesce(v_trailer.trailer_number, 'trailer'), v_line.customer),
    jsonb_build_object(
      'trailer_request_line_id', v_line.id,
      'status', 'outstanding'
    ),
    jsonb_build_object(
      'trailer_request_line_id', v_line.id,
      'export_allocation_id', v_allocation_id,
      'status', 'allocated',
      'trailer_id', v_trailer.id,
      'source_module', 'export'
    ),
    p_performed_by,
    v_now
  );

  insert into public.trailer_activity_log (
    trailer_id, trailer_number, event_type, event_title, event_description,
    source_module, source_record_id, previous_status, new_status, metadata, performed_by, created_at
  )
  values (
    v_trailer.id,
    coalesce(v_trailer.trailer_number, 'Unknown trailer'),
    'export_allocated',
    'Trailer request allocated',
    format('Trailer request converted to Export allocation for %s.', v_line.customer),
    'export',
    v_allocation_id,
    'outstanding',
    'allocated',
    jsonb_build_object(
      'trailer_request_line_id', v_line.id,
      'export_allocation_id', v_allocation_id
    ),
    p_performed_by,
    v_now
  );

  return query
  select v_line.id, v_allocation_id, v_trailer.id, v_trailer.trailer_number, 'allocated'::text;
end;
$$;

revoke execute on function public.allocate_trailer_request_line(uuid, uuid, text) from public;
revoke execute on function public.allocate_trailer_request_line(uuid, uuid, text) from anon;
grant execute on function public.allocate_trailer_request_line(uuid, uuid, text) to authenticated;
grant execute on function public.allocate_trailer_request_line(uuid, uuid, text) to service_role;

create or replace function public.unassign_trailer_request_line(
  p_request_line_id uuid,
  p_performed_by text default null
)
returns table (
  request_line_id uuid,
  request_status text,
  cancelled_allocation_id uuid
)
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_line public.trailer_request_lines;
  v_allocation record;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']) then
    raise exception 'Trailer Request permission denied.';
  end if;

  select line.*
  into v_line
  from public.trailer_request_lines line
  where line.id = p_request_line_id
  for update;

  if not found then
    raise exception 'Trailer request line was not found.';
  end if;

  if v_line.status is distinct from 'allocated' or v_line.export_allocation_id is null then
    raise exception 'Only an allocated unprogressed Trailer Request can be unassigned.';
  end if;

  select allocation.*
  into v_allocation
  from public.export_allocations allocation
  where allocation.id = v_line.export_allocation_id
  for update;

  if not found then
    raise exception 'Linked Export allocation was not found.';
  end if;

  if v_allocation.status is distinct from 'allocated' then
    raise exception 'Trailer Request cannot be unassigned after Export has progressed.';
  end if;

  update public.export_allocations
  set
    status = 'cancelled',
    cancelled_at = v_now,
    request_line_id = null,
    updated_at = v_now
  where id = v_allocation.id;

  update public.trailer_request_lines
  set
    status = 'outstanding',
    export_allocation_id = null,
    updated_at = v_now
  where id = v_line.id;

  insert into public.trailer_events (
    trailer_id, trailer_number, event_type, event_description, old_value, new_value, created_by, created_at
  )
  values (
    v_allocation.trailer_id,
    coalesce(v_allocation.trailer_number, 'Unknown trailer'),
    'export_allocation_cancelled',
    format('Trailer request unassigned %s from %s.', coalesce(v_allocation.trailer_number, 'trailer'), v_line.customer),
    jsonb_build_object(
      'trailer_request_line_id', v_line.id,
      'export_allocation_id', v_allocation.id,
      'status', 'allocated'
    ),
    jsonb_build_object(
      'trailer_request_line_id', v_line.id,
      'status', 'outstanding',
      'unassigned', true
    ),
    p_performed_by,
    v_now
  );

  insert into public.trailer_activity_log (
    trailer_id, trailer_number, event_type, event_title, event_description,
    source_module, source_record_id, previous_status, new_status, metadata, performed_by, created_at
  )
  values (
    v_allocation.trailer_id,
    coalesce(v_allocation.trailer_number, 'Unknown trailer'),
    'export_cancelled',
    'Trailer request unassigned',
    format('Unprogressed Export allocation cancelled and request returned to outstanding for %s.', v_line.customer),
    'export',
    v_allocation.id,
    'allocated',
    'outstanding',
    jsonb_build_object(
      'trailer_request_line_id', v_line.id,
      'export_allocation_id', v_allocation.id,
      'unassigned', true
    ),
    p_performed_by,
    v_now
  );

  return query
  select v_line.id, 'outstanding'::text, v_allocation.id;
end;
$$;

revoke execute on function public.unassign_trailer_request_line(uuid, text) from public;
revoke execute on function public.unassign_trailer_request_line(uuid, text) from anon;
grant execute on function public.unassign_trailer_request_line(uuid, text) to authenticated;
grant execute on function public.unassign_trailer_request_line(uuid, text) to service_role;

create or replace function public.cancel_trailer_request_line(
  p_request_line_id uuid,
  p_performed_by text default null
)
returns table (
  request_line_id uuid,
  request_status text
)
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_line public.trailer_request_lines;
  v_allocation record;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']) then
    raise exception 'Trailer Request permission denied.';
  end if;

  select line.*
  into v_line
  from public.trailer_request_lines line
  where line.id = p_request_line_id
  for update;

  if not found then
    raise exception 'Trailer request line was not found.';
  end if;

  if v_line.status = 'cancelled' then
    return query select v_line.id, v_line.status;
    return;
  end if;

  if v_line.status = 'allocated' then
    if v_line.export_allocation_id is null then
      raise exception 'Allocated Trailer Request is missing its Export allocation.';
    end if;

    select allocation.*
    into v_allocation
    from public.export_allocations allocation
    where allocation.id = v_line.export_allocation_id
    for update;

    if not found then
      raise exception 'Linked Export allocation was not found.';
    end if;

    if v_allocation.status is distinct from 'allocated' then
      raise exception 'Progressed Export operations must be managed in Export Operations.';
    end if;

    perform public.unassign_trailer_request_line(v_line.id, p_performed_by);

    select line.*
    into v_line
    from public.trailer_request_lines line
    where line.id = p_request_line_id
    for update;
  end if;

  if v_line.status is distinct from 'outstanding' then
    raise exception 'Only outstanding Trailer Requests can be cancelled.';
  end if;

  update public.trailer_request_lines
  set
    status = 'cancelled',
    updated_at = v_now
  where id = v_line.id;

  insert into public.trailer_activity_log (
    trailer_id, trailer_number, event_type, event_title, event_description,
    source_module, source_record_id, previous_status, new_status, metadata, performed_by, created_at
  )
  values (
    null,
    v_line.customer,
    'note_added',
    'Trailer request cancelled',
    format('Trailer request for %s on %s was cancelled.', v_line.customer, v_line.collection_date),
    'export',
    v_line.id,
    'outstanding',
    'cancelled',
    jsonb_build_object('trailer_request_line_id', v_line.id, 'cancelled', true),
    p_performed_by,
    v_now
  );

  return query
  select v_line.id, 'cancelled'::text;
end;
$$;

revoke execute on function public.cancel_trailer_request_line(uuid, text) from public;
revoke execute on function public.cancel_trailer_request_line(uuid, text) from anon;
grant execute on function public.cancel_trailer_request_line(uuid, text) to authenticated;
grant execute on function public.cancel_trailer_request_line(uuid, text) to service_role;

commit;
