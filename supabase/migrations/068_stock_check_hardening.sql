-- Stock Check hardening V1.
-- Additive. Does not edit 050, 063, 065, 066, or 067 in place.
-- Expected population: canonical P01-P50 plus physically present Awaiting Position
-- (active formal waiting or current Awaiting Position / Waiting for Compound status).
-- Does not treat historical arrival_date as current presence.
-- Mark Missing RPC. Protected load-correction shared with 066, with a
-- same-check/same-item Stock Check exception only.
-- Does not assign Compound bays.

begin;

create or replace function public.is_stock_check_expected_trailer(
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
      and (
        public.is_canonical_compound_physical_presence(
          t.id,
          t.departure_date,
          t.is_local,
          t.compound_position
        )
        or (
          public.is_trailer_eligible_for_waiting_compound_assignment(t.id)
          and public.normalize_compound_position(t.compound_position) is null
          and (
            regexp_replace(
              lower(trim(replace(coalesce(t.operational_status, ''), '_', ' '))),
              '\s+',
              ' ',
              'g'
            ) in ('awaiting position', 'waiting for compound')
            or exists (
              select 1
              from public.compound_waiting_list waiting
              where waiting.status = 'waiting'
                and (
                  waiting.trailer_id = t.id
                  or (
                    waiting.trailer_id is null
                    and nullif(trim(t.trailer_number), '') is not null
                    and upper(trim(waiting.trailer_number)) = upper(trim(t.trailer_number))
                  )
                )
            )
          )
        )
      )
  );
$$;

revoke execute on function public.is_stock_check_expected_trailer(uuid) from public;
revoke execute on function public.is_stock_check_expected_trailer(uuid) from anon;
grant execute on function public.is_stock_check_expected_trailer(uuid) to authenticated;
grant execute on function public.is_stock_check_expected_trailer(uuid) to service_role;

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
  where public.is_stock_check_expected_trailer(t.id);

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

create or replace function public.mark_compound_stock_check_missing(
  p_stock_check_id uuid,
  p_trailer_number text,
  p_checked_by text
)
returns table (
  stock_check_id uuid,
  stock_check_item_id uuid,
  trailer_number text,
  result text,
  checked_total integer,
  present_total integer,
  missing_total integer,
  expected_total integer,
  remaining_total integer
)
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_trailer_number text := upper(trim(coalesce(p_trailer_number, '')));
  v_checked_by text := nullif(trim(coalesce(p_checked_by, '')), '');
  v_session public.compound_stock_checks%rowtype;
  v_item public.compound_stock_check_items%rowtype;
  v_result text;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not exists (
      select 1
      from public.app_user_roles actor_role
      where actor_role.user_id = auth.uid()
        and actor_role.is_active = true
        and actor_role.role_key in ('administrator', 'supervisor', 'operator')
    ) then
    raise exception 'Stock check permission denied.';
  end if;

  if p_stock_check_id is null then
    raise exception 'Stock check not found.';
  end if;

  if v_trailer_number = '' then
    raise exception 'Trailer number is required.';
  end if;

  select *
  into v_session
  from public.compound_stock_checks
  where id = p_stock_check_id
  for update;

  if not found then
    raise exception 'Stock check not found.';
  end if;

  if v_session.status = 'cancelled' then
    raise exception 'Stock check is cancelled and cannot be changed.';
  end if;

  if v_session.status = 'completed' then
    raise exception 'This stock check is already completed.';
  end if;

  if v_session.status is distinct from 'in_progress' then
    raise exception 'This stock check is no longer in progress.';
  end if;

  select *
  into v_item
  from public.compound_stock_check_items
  where stock_check_id = p_stock_check_id
    and upper(trim(trailer_number)) = v_trailer_number
    and expected_in_compound is true
  order by created_at asc
  limit 1
  for update;

  if not found then
    raise exception 'This trailer is not an expected Stock Check item.';
  end if;

  if v_item.physically_present is false then
    v_result := 'already_missing';
  else
    update public.compound_stock_check_items
    set
      physically_present = false,
      checked_at = v_now,
      checked_by = coalesce(nullif(trim(checked_by), ''), v_checked_by),
      discrepancy_type = 'missing',
      updated_at = v_now
    where id = v_item.id
    returning * into v_item;

    v_result := 'marked_missing';
  end if;

  update public.compound_stock_checks
  set
    checked_total = (
      select count(*)::integer
      from public.compound_stock_check_items
      where stock_check_id = p_stock_check_id
        and (physically_present is not null or checked_at is not null)
    ),
    present_total = (
      select count(*)::integer
      from public.compound_stock_check_items
      where stock_check_id = p_stock_check_id
        and physically_present is true
    ),
    missing_total = (
      select count(*)::integer
      from public.compound_stock_check_items
      where stock_check_id = p_stock_check_id
        and expected_in_compound is true
        and physically_present is false
    ),
    unexpected_total = (
      select count(*)::integer
      from public.compound_stock_check_items
      where stock_check_id = p_stock_check_id
        and expected_in_compound is false
        and physically_present is true
    ),
    wrong_position_total = (
      select count(*)::integer
      from public.compound_stock_check_items
      where stock_check_id = p_stock_check_id
        and physically_present is not null
        and nullif(trim(expected_position), '') is not null
        and nullif(trim(actual_position), '') is not null
        and upper(trim(expected_position)) is distinct from upper(trim(actual_position))
    ),
    wrong_status_total = (
      select count(*)::integer
      from public.compound_stock_check_items
      where stock_check_id = p_stock_check_id
        and physically_present is not null
        and discrepancy_type in ('wrong_status', 'wrong_load_status')
    ),
    updated_at = v_now
  where id = p_stock_check_id
  returning * into v_session;

  return query
  select
    v_session.id,
    v_item.id,
    coalesce(v_item.trailer_number, v_trailer_number),
    v_result,
    v_session.checked_total,
    v_session.present_total,
    v_session.missing_total,
    v_session.expected_total,
    (
      select count(*)::integer
      from public.compound_stock_check_items
      where stock_check_id = p_stock_check_id
        and expected_in_compound is true
        and physically_present is null
    );
end;
$$;

revoke all on function public.mark_compound_stock_check_missing(uuid, text, text) from public;
revoke all on function public.mark_compound_stock_check_missing(uuid, text, text) from anon;
grant execute on function public.mark_compound_stock_check_missing(uuid, text, text) to authenticated;
grant execute on function public.mark_compound_stock_check_missing(uuid, text, text) to service_role;

create or replace function public.apply_trailer_load_status_correction(
  p_trailer_id uuid,
  p_expected_current text,
  p_new_load_status text,
  p_reason text,
  p_performed_by text,
  p_source_module text,
  p_stock_check_id uuid,
  p_stock_check_item_id uuid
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
  v_source_module text := coalesce(nullif(trim(p_source_module), ''), 'operations');
  v_blocking_export_id uuid;
  v_blocking_delivery_id uuid;
  v_blocking_stock_check_id uuid;
  v_blocking_item_id uuid;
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

  if v_source_module not in ('operations', 'stock_check') then
    raise exception 'Load status correction source is not permitted.';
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

  select c.id, i.id
  into v_blocking_stock_check_id, v_blocking_item_id
  from public.compound_stock_check_items i
  join public.compound_stock_checks c on c.id = i.stock_check_id
  where i.trailer_id = v_trailer.id
    and c.status = 'in_progress'
  order by i.created_at asc
  limit 1
  for update of i;

  if v_blocking_stock_check_id is not null then
    if p_stock_check_id is null
      or p_stock_check_item_id is null
      or v_blocking_stock_check_id is distinct from p_stock_check_id
      or v_blocking_item_id is distinct from p_stock_check_item_id then
      raise exception 'Complete the active Stock Check before correcting load status.';
    end if;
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
      'source_module', v_source_module,
      'stock_check_id', p_stock_check_id,
      'stock_check_item_id', p_stock_check_item_id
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
    v_source_module,
    coalesce(p_stock_check_item_id, v_trailer.id),
    v_trailer.load_status,
    v_new_load_status,
    v_trailer.compound_position,
    v_trailer.compound_position,
    jsonb_build_object(
      'previous_load_status', v_trailer.load_status,
      'new_load_status', v_new_load_status,
      'reason', v_reason,
      'stock_check_id', p_stock_check_id,
      'stock_check_item_id', p_stock_check_item_id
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

revoke all on function public.apply_trailer_load_status_correction(uuid, text, text, text, text, text, uuid, uuid) from public;
revoke all on function public.apply_trailer_load_status_correction(uuid, text, text, text, text, text, uuid, uuid) from anon;
revoke all on function public.apply_trailer_load_status_correction(uuid, text, text, text, text, text, uuid, uuid) from authenticated;
grant execute on function public.apply_trailer_load_status_correction(uuid, text, text, text, text, text, uuid, uuid) to service_role;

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
begin
  return query
  select *
  from public.apply_trailer_load_status_correction(
    p_trailer_id,
    p_expected_current,
    p_new_load_status,
    p_reason,
    p_performed_by,
    'operations',
    null,
    null
  );
end;
$$;

revoke execute on function public.correct_trailer_load_status(uuid, text, text, text, text) from public;
revoke execute on function public.correct_trailer_load_status(uuid, text, text, text, text) from anon;
grant execute on function public.correct_trailer_load_status(uuid, text, text, text, text) to authenticated;
grant execute on function public.correct_trailer_load_status(uuid, text, text, text, text) to service_role;

create or replace function public.correct_stock_check_trailer_load_status(
  p_stock_check_id uuid,
  p_stock_check_item_id uuid,
  p_expected_current text,
  p_new_load_status text,
  p_reason text default null,
  p_performed_by text default null
)
returns table (
  stock_check_item_id uuid,
  trailer_id uuid,
  trailer_number text,
  previous_load_status text,
  new_load_status text,
  discrepancy_type text,
  resolution_status text,
  already_applied boolean
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_session public.compound_stock_checks%rowtype;
  v_item public.compound_stock_check_items%rowtype;
  v_correction record;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']) then
    raise exception 'Stock check permission denied.';
  end if;

  if p_stock_check_id is null then
    raise exception 'Stock check not found.';
  end if;

  select *
  into v_session
  from public.compound_stock_checks
  where id = p_stock_check_id
  for update;

  if not found then
    raise exception 'Stock check not found.';
  end if;

  if v_session.status is distinct from 'in_progress' then
    raise exception 'This stock check is no longer in progress.';
  end if;

  select *
  into v_item
  from public.compound_stock_check_items
  where id = p_stock_check_item_id
    and stock_check_id = p_stock_check_id
  for update;

  if not found or v_item.trailer_id is null then
    raise exception 'Open stock check item with linked trailer not found.';
  end if;

  if v_item.expected_in_compound is not true then
    raise exception 'Load status can only be corrected for an expected Stock Check item.';
  end if;

  select *
  into v_correction
  from public.apply_trailer_load_status_correction(
    v_item.trailer_id,
    p_expected_current,
    p_new_load_status,
    coalesce(nullif(trim(p_reason), ''), 'Stock Check physical observation'),
    p_performed_by,
    'stock_check',
    p_stock_check_id,
    p_stock_check_item_id
  );

  update public.compound_stock_check_items
  set
    system_load_status = v_correction.new_load_status,
    discrepancy_type = case
      when discrepancy_type in ('wrong_status', 'wrong_load_status') then 'matched'
      else discrepancy_type
    end,
    updated_at = v_now
  where id = v_item.id
  returning * into v_item;

  update public.compound_stock_checks
  set
    wrong_status_total = (
      select count(*)::integer
      from public.compound_stock_check_items
      where stock_check_id = p_stock_check_id
        and physically_present is not null
        and discrepancy_type in ('wrong_status', 'wrong_load_status')
    ),
    updated_at = v_now
  where id = p_stock_check_id;

  return query
  select
    v_item.id,
    v_correction.trailer_id,
    coalesce(v_correction.trailer_number, v_item.trailer_number),
    v_correction.previous_load_status,
    v_correction.new_load_status,
    v_item.discrepancy_type,
    v_item.resolution_status,
    v_correction.already_applied;
end;
$$;

revoke execute on function public.correct_stock_check_trailer_load_status(uuid, uuid, text, text, text, text) from public;
revoke execute on function public.correct_stock_check_trailer_load_status(uuid, uuid, text, text, text, text) from anon;
grant execute on function public.correct_stock_check_trailer_load_status(uuid, uuid, text, text, text, text) to authenticated;
grant execute on function public.correct_stock_check_trailer_load_status(uuid, uuid, text, text, text, text) to service_role;

revoke execute on function public.change_stock_check_trailer_load_status(uuid, uuid, text, text) from public;
revoke execute on function public.change_stock_check_trailer_load_status(uuid, uuid, text, text) from anon;
revoke execute on function public.change_stock_check_trailer_load_status(uuid, uuid, text, text) from authenticated;

commit;
