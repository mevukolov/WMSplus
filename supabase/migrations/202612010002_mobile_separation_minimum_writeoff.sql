-- Enforce the threshold for new writes without rewriting existing requests.
alter table public.wms_mobile_separation_requests
    add constraint wms_mobile_separation_requests_minimum_writeoff
    check (writeoff_amount > 3000 and writeoff_amount <> 'NaN'::numeric) not valid;
