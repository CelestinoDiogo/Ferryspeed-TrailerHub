-- Ferryspeed TrailerHub - Migration 082
-- Insurance damage form foundation. One pending or signed report per
-- vessel trailer inspection. Marks and photo links are separate from
-- vessel_inspection_damages and vessel_inspection_photos.
-- This migration does not copy photo files, send email, or generate a PDF.
-- It is not applied by application code.

begin;

create table if not exists public.insurance_damage_reports (
  id uuid primary key default gen_random_uuid(),
  vessel_trailer_id uuid not null unique references public.vessel_operation_trailers(id) on delete restrict,
  vessel_operation_id uuid not null references public.vessel_operations(id) on delete restrict,
  status text not null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  created_by text,
  updated_by text,
  signed_at timestamptz,
  signed_by text,
  signature_storage_path text,
  pdf_storage_path text,
  constraint insurance_damage_reports_status_check
    check (status in ('pending_signature', 'signed'))
);

create index if not exists insurance_damage_reports_pending_idx
  on public.insurance_damage_reports (updated_at desc)
  where status = 'pending_signature';

create index if not exists insurance_damage_reports_operation_idx
  on public.insurance_damage_reports (vessel_operation_id, status);

create table if not exists public.insurance_damage_marks (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.insurance_damage_reports(id) on delete cascade,
  vessel_trailer_id uuid not null references public.vessel_operation_trailers(id) on delete restrict,
  diagram_view text not null,
  position_x numeric not null,
  position_y numeric not null,
  damage_type text,
  severity text not null,
  description text not null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint insurance_damage_marks_view_check
    check (diagram_view in ('left', 'right', 'front', 'rear', 'roof', 'undercarriage', 'interior')),
  constraint insurance_damage_marks_position_x_check
    check (position_x >= 0 and position_x <= 1),
  constraint insurance_damage_marks_position_y_check
    check (position_y >= 0 and position_y <= 1),
  constraint insurance_damage_marks_severity_check
    check (severity in ('minor', 'moderate', 'major', 'critical')),
  constraint insurance_damage_marks_description_check
    check (char_length(btrim(description)) between 1 and 2000)
);

create index if not exists insurance_damage_marks_report_idx
  on public.insurance_damage_marks (report_id);

create table if not exists public.insurance_damage_mark_photos (
  id uuid primary key default gen_random_uuid(),
  mark_id uuid not null references public.insurance_damage_marks(id) on delete cascade,
  photo_id uuid not null references public.vessel_inspection_photos(id) on delete cascade,
  created_at timestamptz not null default pg_catalog.now(),
  constraint insurance_damage_mark_photos_unique unique (mark_id, photo_id)
);

create index if not exists insurance_damage_mark_photos_photo_idx
  on public.insurance_damage_mark_photos (photo_id);

comment on table public.insurance_damage_reports is
  'One insurance damage form per vessel trailer inspection. Pending forms can be edited. Signed forms are immutable. This table is not the operational damage email log.';

comment on table public.insurance_damage_mark_photos is
  'Links an existing inspection photo to a damage mark. Photo files stay in vessel_inspection_photos.';

create or replace function public.prevent_signed_insurance_damage_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_status text;
begin
  if tg_op is null then
    raise exception 'Insurance damage protection can only run as a trigger.';
  end if;

  if tg_table_name = 'insurance_damage_reports' then
    if tg_op = 'DELETE' and old.status = 'signed' then
      raise exception 'This insurance report is signed and cannot be changed.';
    end if;

    if tg_op = 'UPDATE' and old.status = 'signed' then
      raise exception 'This insurance report is signed and cannot be changed.';
    end if;

    return coalesce(new, old);
  end if;

  if tg_table_name = 'insurance_damage_marks' then
    select report.status
      into v_status
    from public.insurance_damage_reports as report
    where report.id = coalesce(new.report_id, old.report_id);

    if v_status = 'signed' then
      raise exception 'This insurance report is signed and cannot be changed.';
    end if;

    return coalesce(new, old);
  end if;

  select report.status
    into v_status
  from public.insurance_damage_marks as mark
  join public.insurance_damage_reports as report
    on report.id = mark.report_id
  where mark.id = coalesce(new.mark_id, old.mark_id);

  if v_status = 'signed' then
    raise exception 'This insurance report is signed and cannot be changed.';
  end if;

  return coalesce(new, old);
end;
$$;

drop trigger if exists insurance_damage_reports_signed_guard on public.insurance_damage_reports;
create trigger insurance_damage_reports_signed_guard
before update or delete on public.insurance_damage_reports
for each row execute function public.prevent_signed_insurance_damage_change();

drop trigger if exists insurance_damage_marks_signed_guard on public.insurance_damage_marks;
create trigger insurance_damage_marks_signed_guard
before insert or update or delete on public.insurance_damage_marks
for each row execute function public.prevent_signed_insurance_damage_change();

drop trigger if exists insurance_damage_mark_photos_signed_guard on public.insurance_damage_mark_photos;
create trigger insurance_damage_mark_photos_signed_guard
before insert or update or delete on public.insurance_damage_mark_photos
for each row execute function public.prevent_signed_insurance_damage_change();

revoke all privileges on function public.prevent_signed_insurance_damage_change() from public;
revoke all privileges on function public.prevent_signed_insurance_damage_change() from anon;
grant execute on function public.prevent_signed_insurance_damage_change() to authenticated;
grant execute on function public.prevent_signed_insurance_damage_change() to service_role;

create or replace function public.save_pending_insurance_damage_report(
  p_vessel_trailer_id uuid,
  p_vessel_operation_id uuid,
  p_operator text,
  p_marks jsonb
) returns uuid
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_report_id uuid;
  v_status text;
  v_operator text;
  v_trailer_id uuid;
  v_trailer_number text;
  v_mark jsonb;
  v_mark_id uuid;
  v_view text;
  v_x numeric;
  v_y numeric;
  v_type text;
  v_severity text;
  v_description text;
  v_photo_text text;
  v_photo_id uuid;
begin
  if not public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']) then
    raise exception 'Insurance damage reports are limited to operational staff.';
  end if;

  if p_vessel_trailer_id is null or p_vessel_operation_id is null then
    raise exception 'Trailer inspection was not found for this vessel operation.';
  end if;

  if p_marks is not null and jsonb_typeof(p_marks) <> 'array' then
    raise exception 'Damage marks must be a list.';
  end if;

  select trailer.trailer_id, trailer.trailer_number
    into v_trailer_id, v_trailer_number
  from public.vessel_operation_trailers as trailer
  where trailer.id = p_vessel_trailer_id
    and trailer.vessel_operation_id = p_vessel_operation_id;

  if not found then
    raise exception 'Trailer inspection was not found for this vessel operation.';
  end if;

  v_operator := nullif(btrim(coalesce(p_operator, '')), '');

  select report.id, report.status
    into v_report_id, v_status
  from public.insurance_damage_reports as report
  where report.vessel_trailer_id = p_vessel_trailer_id
  for update;

  if v_status = 'signed' then
    raise exception 'This insurance report is signed and cannot be changed.';
  end if;

  if coalesce(jsonb_array_length(coalesce(p_marks, '[]'::jsonb)), 0) = 0 then
    if v_report_id is not null then
      delete from public.insurance_damage_reports
      where id = v_report_id
        and status = 'pending_signature';

      if not found then
        raise exception 'This insurance report is signed and cannot be changed.';
      end if;

      if nullif(btrim(coalesce(v_trailer_number, '')), '') is not null then
        insert into public.trailer_activity_log (
          trailer_id,
          trailer_number,
          event_type,
          event_title,
          event_description,
          source_module,
          source_record_id,
          new_status,
          performed_by
        ) values (
          v_trailer_id,
          v_trailer_number,
          'insurance_damage_saved',
          'Insurance damage form removed',
          'The pending insurance form was removed before signature. The inspection damage record was not changed.',
          'inspection',
          v_report_id,
          'removed',
          v_operator
        );
      end if;
    end if;

    return null;
  end if;

  if v_report_id is null then
    begin
      insert into public.insurance_damage_reports (
        vessel_trailer_id,
        vessel_operation_id,
        status,
        created_by,
        updated_by
      ) values (
        p_vessel_trailer_id,
        p_vessel_operation_id,
        'pending_signature',
        v_operator,
        v_operator
      )
      returning id into v_report_id;
    exception
      when unique_violation then
        select report.id, report.status
          into v_report_id, v_status
        from public.insurance_damage_reports as report
        where report.vessel_trailer_id = p_vessel_trailer_id
        for update;

        if v_status = 'signed' then
          raise exception 'This insurance report is signed and cannot be changed.';
        end if;
    end;
  end if;

  update public.insurance_damage_reports
  set updated_at = pg_catalog.now(),
      updated_by = v_operator,
      status = 'pending_signature'
  where id = v_report_id
    and status = 'pending_signature';

  delete from public.insurance_damage_marks
  where report_id = v_report_id;

  for v_mark in
    select value
    from jsonb_array_elements(p_marks)
  loop
    v_view := lower(btrim(coalesce(v_mark->>'diagram_view', '')));
    v_type := nullif(btrim(coalesce(v_mark->>'damage_type', '')), '');
    v_severity := lower(btrim(coalesce(v_mark->>'severity', '')));
    v_description := btrim(coalesce(v_mark->>'description', ''));

    begin
      v_x := (v_mark->>'position_x')::numeric;
      v_y := (v_mark->>'position_y')::numeric;
    exception
      when others then
        raise exception 'Each damage mark needs a position on the trailer diagram.';
    end;

    if v_view not in ('left', 'right', 'front', 'rear', 'roof', 'undercarriage', 'interior') then
      raise exception 'Each damage mark needs a diagram view.';
    end if;

    if v_x is null or v_y is null or v_x < 0 or v_x > 1 or v_y < 0 or v_y > 1 then
      raise exception 'Each damage mark needs a position on the trailer diagram.';
    end if;

    if v_severity not in ('minor', 'moderate', 'major', 'critical') then
      raise exception 'Each damage mark needs a severity.';
    end if;

    if char_length(v_description) < 1 or char_length(v_description) > 2000 then
      raise exception 'Each damage mark needs a description.';
    end if;

    if v_mark ? 'photo_ids' and jsonb_typeof(v_mark->'photo_ids') <> 'array' then
      raise exception 'Damage mark photos must be a list.';
    end if;

    v_mark_id := gen_random_uuid();

    insert into public.insurance_damage_marks (
      id,
      report_id,
      vessel_trailer_id,
      diagram_view,
      position_x,
      position_y,
      damage_type,
      severity,
      description
    ) values (
      v_mark_id,
      v_report_id,
      p_vessel_trailer_id,
      v_view,
      v_x,
      v_y,
      v_type,
      v_severity,
      v_description
    );

    for v_photo_text in
      select photo_ref
      from jsonb_array_elements_text(coalesce(v_mark->'photo_ids', '[]'::jsonb)) as photo_ref
    loop
      begin
        v_photo_id := v_photo_text::uuid;
      exception
        when others then
          raise exception 'Photo does not belong to this trailer.';
      end;

      if not exists (
        select 1
        from public.vessel_inspection_photos as photo
        where photo.id = v_photo_id
          and photo.vessel_trailer_id = p_vessel_trailer_id
      ) then
        raise exception 'Photo does not belong to this trailer.';
      end if;

      insert into public.insurance_damage_mark_photos (mark_id, photo_id)
      values (v_mark_id, v_photo_id)
      on conflict (mark_id, photo_id) do nothing;
    end loop;
  end loop;

  if nullif(btrim(coalesce(v_trailer_number, '')), '') is not null then
    insert into public.trailer_activity_log (
      trailer_id,
      trailer_number,
      event_type,
      event_title,
      event_description,
      source_module,
      source_record_id,
      new_status,
      performed_by
    ) values (
      v_trailer_id,
      v_trailer_number,
      'insurance_damage_saved',
      'Insurance damage form saved',
      'Pending signature. The inspection damage record was not changed.',
      'inspection',
      v_report_id,
      'pending_signature',
      v_operator
    );
  end if;

  return v_report_id;
end;
$$;

comment on function public.save_pending_insurance_damage_report(uuid, uuid, text, jsonb) is
  'Saves a pending insurance damage form. Does not modify inspection damage rows, copy photo files, generate a PDF, or send email.';

revoke all privileges on function public.save_pending_insurance_damage_report(uuid, uuid, text, jsonb) from public;
revoke all privileges on function public.save_pending_insurance_damage_report(uuid, uuid, text, jsonb) from anon;
revoke all privileges on function public.save_pending_insurance_damage_report(uuid, uuid, text, jsonb) from authenticated;
grant execute on function public.save_pending_insurance_damage_report(uuid, uuid, text, jsonb) to authenticated;
grant execute on function public.save_pending_insurance_damage_report(uuid, uuid, text, jsonb) to service_role;

alter table public.insurance_damage_reports enable row level security;
alter table public.insurance_damage_marks enable row level security;
alter table public.insurance_damage_mark_photos enable row level security;

drop policy if exists "Operational staff can read insurance damage reports" on public.insurance_damage_reports;
drop policy if exists "Operational staff can insert pending insurance damage reports" on public.insurance_damage_reports;
drop policy if exists "Operational staff can update pending insurance damage reports" on public.insurance_damage_reports;
drop policy if exists "Operational staff can delete pending insurance damage reports" on public.insurance_damage_reports;

create policy "Operational staff can read insurance damage reports"
  on public.insurance_damage_reports
  for select
  to authenticated
  using (public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']));

create policy "Operational staff can insert pending insurance damage reports"
  on public.insurance_damage_reports
  for insert
  to authenticated
  with check (
    status = 'pending_signature'
    and public.is_active_operational_staff(array['administrator', 'supervisor', 'operator'])
  );

create policy "Operational staff can update pending insurance damage reports"
  on public.insurance_damage_reports
  for update
  to authenticated
  using (
    status = 'pending_signature'
    and public.is_active_operational_staff(array['administrator', 'supervisor', 'operator'])
  )
  with check (
    status = 'pending_signature'
    and public.is_active_operational_staff(array['administrator', 'supervisor', 'operator'])
  );

create policy "Operational staff can delete pending insurance damage reports"
  on public.insurance_damage_reports
  for delete
  to authenticated
  using (
    status = 'pending_signature'
    and public.is_active_operational_staff(array['administrator', 'supervisor', 'operator'])
  );

drop policy if exists "Operational staff can read insurance damage marks" on public.insurance_damage_marks;
drop policy if exists "Operational staff can insert insurance damage marks" on public.insurance_damage_marks;
drop policy if exists "Operational staff can update insurance damage marks" on public.insurance_damage_marks;
drop policy if exists "Operational staff can delete insurance damage marks" on public.insurance_damage_marks;

create policy "Operational staff can read insurance damage marks"
  on public.insurance_damage_marks
  for select
  to authenticated
  using (public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']));

create policy "Operational staff can insert insurance damage marks"
  on public.insurance_damage_marks
  for insert
  to authenticated
  with check (
    public.is_active_operational_staff(array['administrator', 'supervisor', 'operator'])
    and exists (
      select 1
      from public.insurance_damage_reports as report
      where report.id = report_id
        and report.status = 'pending_signature'
        and report.vessel_trailer_id = vessel_trailer_id
    )
  );

create policy "Operational staff can update insurance damage marks"
  on public.insurance_damage_marks
  for update
  to authenticated
  using (
    public.is_active_operational_staff(array['administrator', 'supervisor', 'operator'])
    and exists (
      select 1
      from public.insurance_damage_reports as report
      where report.id = report_id
        and report.status = 'pending_signature'
    )
  )
  with check (
    public.is_active_operational_staff(array['administrator', 'supervisor', 'operator'])
    and exists (
      select 1
      from public.insurance_damage_reports as report
      where report.id = report_id
        and report.status = 'pending_signature'
        and report.vessel_trailer_id = vessel_trailer_id
    )
  );

create policy "Operational staff can delete insurance damage marks"
  on public.insurance_damage_marks
  for delete
  to authenticated
  using (
    public.is_active_operational_staff(array['administrator', 'supervisor', 'operator'])
    and exists (
      select 1
      from public.insurance_damage_reports as report
      where report.id = report_id
        and report.status = 'pending_signature'
    )
  );

drop policy if exists "Operational staff can read insurance damage mark photos" on public.insurance_damage_mark_photos;
drop policy if exists "Operational staff can insert insurance damage mark photos" on public.insurance_damage_mark_photos;
drop policy if exists "Operational staff can delete insurance damage mark photos" on public.insurance_damage_mark_photos;

create policy "Operational staff can read insurance damage mark photos"
  on public.insurance_damage_mark_photos
  for select
  to authenticated
  using (public.is_active_operational_staff(array['administrator', 'supervisor', 'operator']));

create policy "Operational staff can insert insurance damage mark photos"
  on public.insurance_damage_mark_photos
  for insert
  to authenticated
  with check (
    public.is_active_operational_staff(array['administrator', 'supervisor', 'operator'])
    and exists (
      select 1
      from public.insurance_damage_marks as mark
      join public.insurance_damage_reports as report
        on report.id = mark.report_id
      join public.vessel_inspection_photos as photo
        on photo.id = photo_id
       and photo.vessel_trailer_id = mark.vessel_trailer_id
      where mark.id = mark_id
        and report.status = 'pending_signature'
    )
  );

create policy "Operational staff can delete insurance damage mark photos"
  on public.insurance_damage_mark_photos
  for delete
  to authenticated
  using (
    public.is_active_operational_staff(array['administrator', 'supervisor', 'operator'])
    and exists (
      select 1
      from public.insurance_damage_marks as mark
      join public.insurance_damage_reports as report
        on report.id = mark.report_id
      where mark.id = mark_id
        and report.status = 'pending_signature'
    )
  );

revoke all privileges on table public.insurance_damage_reports from public;
revoke all privileges on table public.insurance_damage_reports from anon;
revoke all privileges on table public.insurance_damage_reports from authenticated;
grant select, insert, update, delete on table public.insurance_damage_reports to authenticated;
grant all privileges on table public.insurance_damage_reports to service_role;

revoke all privileges on table public.insurance_damage_marks from public;
revoke all privileges on table public.insurance_damage_marks from anon;
revoke all privileges on table public.insurance_damage_marks from authenticated;
grant select, insert, update, delete on table public.insurance_damage_marks to authenticated;
grant all privileges on table public.insurance_damage_marks to service_role;

revoke all privileges on table public.insurance_damage_mark_photos from public;
revoke all privileges on table public.insurance_damage_mark_photos from anon;
revoke all privileges on table public.insurance_damage_mark_photos from authenticated;
grant select, insert, delete on table public.insurance_damage_mark_photos to authenticated;
grant all privileges on table public.insurance_damage_mark_photos to service_role;

commit;
