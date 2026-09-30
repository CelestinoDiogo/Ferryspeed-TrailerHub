-- Ferryspeed TrailerHub - Migration 077
-- Store a pre-arrival Full Load for Customer intention on the vessel trailer.
-- Individual Confirm Reception reads this flag. Bulk Reception does not.

begin;

alter table public.vessel_operation_trailers
  add column if not exists full_load_for_customer boolean not null default false;

comment on column public.vessel_operation_trailers.full_load_for_customer is
  'Operator marked this vessel trailer as Full Load for Customer before arrival. Existing rows default to false. Individual Confirm Reception prefills from this flag. Bulk Reception ignores it.';

commit;
