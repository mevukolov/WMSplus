alter table public.wms_mobile_separation_requests
    drop constraint wms_mobile_separation_requests_minimum_writeoff,
    add constraint wms_mobile_separation_requests_minimum_writeoff
    check (writeoff_amount >= 3000 and writeoff_amount <> 'NaN'::numeric) not valid;
