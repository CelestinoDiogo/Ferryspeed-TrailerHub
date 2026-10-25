-- Ferryspeed TrailerHub - Migration 081
-- Service-role claim for one scheduled damage-report occurrence.
-- Automatic mode inserts only, and only when this trailer has no
-- successful damage_report row in operational_email_send_history.
-- The lease uses the database clock. The application must not start
-- Gmail unless the 60 second abort still finishes before that lease.

begin;

create or replace function public.claim_damage_report_send(
  p_vessel_trailer_id uuid,
  p_mode text,
  p_resend boolean,
  p_acknowledge_uncertain boolean
) returns uuid
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_occurrence text;
  v_id uuid;
  v_status text;
  v_provider text;
  v_claimed_at timestamptz;
  v_lease interval := interval '180 seconds';
begin
  if p_vessel_trailer_id is null or p_mode not in ('automatic', 'manual') then
    return null;
  end if;

  v_occurrence := 'vessel_trailer:' || lower(p_vessel_trailer_id::text);

  select send_log.id, send_log.status, send_log.provider_message_id, send_log.claimed_at
    into v_id, v_status, v_provider, v_claimed_at
  from public.automatic_report_send_log as send_log
  where send_log.report_key = 'damage_report'
    and send_log.occurrence_key = v_occurrence
    and send_log.send_kind = 'scheduled'
  for update;

  -- automatic claims are insert-only
  if p_mode = 'automatic' then
    if v_id is not null then
      return null;
    end if;

    if exists (
      select 1
      from public.operational_email_send_history as history
      where history.email_kind = 'damage_report'
        and history.vessel_trailer_id = p_vessel_trailer_id
        and history.delivery_status = 'sent'
    ) then
      return null;
    end if;

    begin
      insert into public.automatic_report_send_log (
        report_key,
        occurrence_key,
        send_kind,
        status,
        claimed_at
      ) values (
        'damage_report',
        v_occurrence,
        'scheduled',
        'claimed',
        pg_catalog.now()
      )
      returning id into v_id;

      return v_id;
    exception
      when unique_violation then
        return null;
    end;
  end if;
  -- manual claims start here

  if exists (
    select 1
    from public.operational_email_send_history as history
    where history.email_kind = 'damage_report'
      and history.vessel_trailer_id = p_vessel_trailer_id
      and history.delivery_status = 'sent'
  ) and coalesce(p_resend, false) is not true then
    return null;
  end if;

  if v_id is null then
    begin
      insert into public.automatic_report_send_log (
        report_key,
        occurrence_key,
        send_kind,
        status,
        claimed_at
      ) values (
        'damage_report',
        v_occurrence,
        'scheduled',
        'claimed',
        pg_catalog.now()
      )
      returning id into v_id;

      return v_id;
    exception
      when unique_violation then
        return null;
    end;
  end if;

  if v_status = 'failed' and v_provider is null then
    update public.automatic_report_send_log
      set status = 'claimed',
          claimed_at = pg_catalog.now()
    where id = v_id
      and report_key = 'damage_report'
      and send_kind = 'scheduled'
      and status = 'failed'
      and provider_message_id is null
    returning id into v_id;

    return v_id;
  end if;

  if v_status = 'failed' and v_provider is not null then
    if coalesce(p_acknowledge_uncertain, false) is not true then
      return null;
    end if;

    update public.automatic_report_send_log
      set status = 'claimed',
          claimed_at = pg_catalog.now()
    where id = v_id
      and report_key = 'damage_report'
      and send_kind = 'scheduled'
      and status = 'failed'
      and provider_message_id is not null
    returning id into v_id;

    return v_id;
  end if;

  if v_status = 'sent' then
    if coalesce(p_resend, false) is not true then
      return null;
    end if;

    update public.automatic_report_send_log
      set status = 'claimed',
          claimed_at = pg_catalog.now()
    where id = v_id
      and report_key = 'damage_report'
      and send_kind = 'scheduled'
      and status = 'sent'
    returning id into v_id;

    return v_id;
  end if;

  if v_status = 'claimed'
     and v_claimed_at is not null
     and v_claimed_at >= pg_catalog.now() - v_lease then
    return null;
  end if;

  if v_status = 'claimed' then
    if coalesce(p_acknowledge_uncertain, false) is not true then
      return null;
    end if;

    update public.automatic_report_send_log
      set claimed_at = pg_catalog.now()
    where id = v_id
      and report_key = 'damage_report'
      and send_kind = 'scheduled'
      and status = 'claimed'
      and (claimed_at is null or claimed_at < pg_catalog.now() - v_lease)
    returning id into v_id;

    return v_id;
  end if;

  return null;
end;
$$;

comment on function public.claim_damage_report_send(uuid, text, boolean, boolean) is
  'Service-role claim for one damage report. Automatic mode inserts a scheduled row and never updates failed, sent, or claimed rows. Manual mode claims a failed row, a sent row only when p_resend is true, or a stale claimed row only when p_acknowledge_uncertain is true. A claim younger than 180 seconds stays in progress. The lease uses the database clock. Execute is granted to service_role only.';

revoke all privileges on function public.claim_damage_report_send(uuid, text, boolean, boolean) from public;
revoke all privileges on function public.claim_damage_report_send(uuid, text, boolean, boolean) from anon;
revoke all privileges on function public.claim_damage_report_send(uuid, text, boolean, boolean) from authenticated;
grant execute on function public.claim_damage_report_send(uuid, text, boolean, boolean) to service_role;

commit;
