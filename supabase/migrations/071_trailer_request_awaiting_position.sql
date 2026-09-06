-- Trailer Request board includes Stock Check 068 Group B awaiting-position presence.
-- Additive. Does not edit 063, 065, 067, 068, 069, or 070 in place.
--
-- Board eligibility:
--   is_stock_check_expected_trailer (Group A canonical P01-P50
--     OR Group B compound-eligible no-bay with current awaiting signal)
--   AND is_trailer_available_for_new_export_allocation
--
-- Group B current awaiting signal (owned by 068, reused here):
--   operational_status Awaiting Position / Waiting for Compound
--   OR active compound_waiting_list.status = waiting
-- Does not treat compound_position NULL alone as present.
-- Does not use arrival_date as current presence.
--
-- allocate_trailer_request_line keeps consuming this helper.
-- Assignment does not write compound_position or invent a bay.

begin;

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
      and public.is_stock_check_expected_trailer(t.id)
      and public.is_trailer_available_for_new_export_allocation(t.id)
  );
$$;

comment on function public.is_trailer_assignable_on_trailer_request_board(uuid) is
  'Trailer Request board eligibility = Stock Check 068 expected presence (positioned or current awaiting-position) AND new-Export availability. Does not assign a bay.';

revoke execute on function public.is_trailer_assignable_on_trailer_request_board(uuid) from public;
revoke execute on function public.is_trailer_assignable_on_trailer_request_board(uuid) from anon;
grant execute on function public.is_trailer_assignable_on_trailer_request_board(uuid) to authenticated;
grant execute on function public.is_trailer_assignable_on_trailer_request_board(uuid) to service_role;

commit;
