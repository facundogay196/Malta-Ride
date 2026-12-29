set app.uid='10000000-0000-0000-0000-000000000004';
set role authenticated;
do $$
declare last_row record; n int;
begin
 select * into strict last_row from search_rides() offset 19 limit 1;
 if last_row.remaining<>1 or last_row.departure_at<now()+interval '24 hours' then raise exception 'Availability filtering failed'; end if;
 select count(*) into n from search_rides(p_after=>last_row.departure_at,p_after_id=>last_row.id)
 where (departure_at,id)>(last_row.departure_at,last_row.id);
 if n<>21 then raise exception 'Pagination failed'; end if;
 if exists(select from search_rides() r where to_jsonb(r) ?| array['meeting_point_id','driver_id','registration','vehicle_id']) then raise exception 'Search projection'; end if;
end $$;
reset role;
create temporary table timings(op text,ms float);
set app.uid='10000000-0000-0000-0000-000000000001';
do $$
declare start_at timestamptz; ride uuid;
begin
 select id into strict ride from lifts where departure_at>now() and departure_at<now()+interval '1 hour';
 for i in 1..100 loop
   perform set_config('app.uid','10000000-0000-0000-0000-000000000004',true);
   start_at=clock_timestamp();
   perform * from search_rides();
   insert into timings values('search',extract(epoch from clock_timestamp()-start_at)*1000);
   perform set_config('app.uid','10000000-0000-0000-0000-000000000001',true);
   start_at=clock_timestamp();
   perform ride_gps(ride,35.9,14.4,5,clock_timestamp(),false);
   insert into timings values('gps',extract(epoch from clock_timestamp()-start_at)*1000);
 end loop;
 for i in 1..20 loop
   start_at=clock_timestamp();
   perform my_rides();
   insert into timings values('my_rides',extract(epoch from clock_timestamp()-start_at)*1000);
 end loop;
end $$;
select op,count(*),round(avg(ms)::numeric,3),round(percentile_cont(.95) within group(order by ms)::numeric,3) from timings group by op;
