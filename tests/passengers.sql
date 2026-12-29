-- Three accounts in one ride, a stranger, and a suspended account.
begin;
set search_path=public,extensions;
insert into auth.users default values returning id as driver \gset
insert into auth.users default values returning id as first \gset
insert into auth.users default values returning id as second \gset
insert into auth.users default values returning id as outsider \gset
insert into private.portraits(person,jpeg) select id,decode('ffd8ff'||repeat('00',192)||'ffd9','hex') from profiles;
select min(id::text) as origin,max(id::text) as dest from locations \gset
set local role authenticated;
set local app.uid=:'driver';
insert into vehicles(make,model,colour,registration,seat_capacity) values('Kia','Rio','white','ZZZ 333',2) returning id as car \gset
select publish_ride(:'car',:'origin',:'dest',now()+interval '4 minutes',2,'Gate','Private',35.8997,14.5146) as ride \gset
set local app.uid=:'first';
insert into bookings(lift_id) values(:'ride') returning id as seat1 \gset
select 1/((my_rides()#>>'{riding,0,lift,vehicle}') is null)::int;
set local app.uid=:'second';
insert into bookings(lift_id) values(:'ride') returning id as seat2 \gset
set local app.uid=:'driver';
select ride_action(:'ride','accepted',:'seat1');
select ride_action(:'ride','accepted',:'seat2');
select 1/(jsonb_array_length(my_rides()#>'{driving,0,bookings}')=2)::int;
select 1/((my_rides()#>>'{driving,0,meeting_point,pickup_note}')='Private')::int;
select ride_gps(:'ride',35.8997,14.5146,5,clock_timestamp(),true);
set local app.uid=:'outsider';
do $$
begin
 if exists(select from profiles where id<>auth.uid()) or exists(select from vehicles)
 or exists(select from meeting_points) or exists(select from bookings) or exists(select from lifts)
 or has_any_column_privilege('authenticated','public.ratings','select') or exists(select from reports) or exists(select from notifications)
 or exists(select from chat_inbox()) or exists(select from search_rides())
 or my_rides()<>'{"driving":[],"riding":[]}'::jsonb then raise exception 'Stranger read private data'; end if;
 if has_table_privilege('authenticated','public.vehicle_locations','select')
   or has_table_privilege('authenticated','private.ride_presence','select')
   or has_table_privilege('authenticated','private.chat_devices','select')
   or has_table_privilege('anon','public.profiles','select') then raise exception 'Overbroad grant'; end if;
end $$;
set local app.uid=:'first';
select 1/(count(*)=1 and bool_and(passenger_id=auth.uid()))::int from bookings;
select 1/(count(*)=0)::int from vehicles;
select 1/(count(*)=0)::int from meeting_points;
select 1/(coalesce(my_rides()#>>'{riding,0,lift,meeting_point,pickup_note}','')='Private')::int;
select 1/(coalesce(my_rides()#>>'{riding,0,lift,vehicle,registration}','')='ZZZ 333')::int;
select ride_gps(:'ride',35.89971,14.5146,5,clock_timestamp(),true);
set local app.uid=:'driver';
select ride_gps(:'ride',35.8997,14.5146,5,clock_timestamp(),false);
select 1/(exists(select from lifts where status='published'))::int;
savepoint suspended;
reset role;
update profiles set status='suspended' where id=:'first';
select 1/(not exists(select from private.ride_presence where participant=:'first'))::int;
set local role authenticated;
set local app.uid=:'first';
select 1/(not account_access())::int;
select 1/(not exists(select from locations))::int;
select 1/(not exists(select from chat_inbox()))::int;
select 1/(not exists(select from chat_page(:'seat1')))::int;
select 1/(not has_function_privilege('authenticated','private.ride_action_internal(uuid,text,uuid)','execute'))::int;
select 1/(not has_function_privilege('anon','public.account_access()','execute'))::int;
set local app.test_ride=:'ride';
set local app.test_booking=:'seat1';
do $$
declare trip uuid:=current_setting('app.test_ride')::uuid; seat uuid:=current_setting('app.test_booking')::uuid;
begin
 begin
   perform stop_ride_gps(trip);
   raise exception 'Suspended GPS action';
 exception when insufficient_privilege then null; end;
 begin
   perform ride_action(trip,'cancelled',seat);
   raise exception 'Suspended ride action';
 exception when insufficient_privilege then null; end;
 begin
   perform chat_send(seat,'Here',gen_random_uuid());
   raise exception 'Suspended chat action';
 exception when insufficient_privilege then null; end;
 begin
   insert into vehicles(make,model,colour,registration,seat_capacity) values('Kia','Rio','white','ZZZ 777',2);
   raise exception 'Suspended vehicle insert';
 exception when insufficient_privilege then null; end;
end $$;
rollback to suspended;
-- Expiration without an arrival cancels everyone. Roll back to test reconnection.
savepoint missing;
reset role;
set local app.uid='';
update lifts set departure_at=now()-interval '16 minutes';
select private.expire_rides();
select 1/(count(*)=2 and bool_and(status='cancelled'))::int from bookings;
rollback to missing;
set local app.uid=:'second';
select ride_gps(:'ride',35.89972,14.5146,7,clock_timestamp(),true);
reset role;
update private.ride_presence set seen_at=now()-interval '11 seconds' where participant=:'first';
set local role authenticated;
set local app.uid=:'driver';
select ride_gps(:'ride',35.8997,14.5146,5,clock_timestamp(),false);
select 1/(exists(select from lifts where status='published'))::int;
set local app.uid=:'first';
select ride_gps(:'ride',35.89971,14.5146,5,clock_timestamp(),false);
set local app.uid=:'driver';
select 1/(coalesce(ride_gps(:'ride',35.8997,14.5146,5,clock_timestamp(),false)->>'started','')='true')::int;
set local app.uid=:'second';
select ride_action(:'ride','cancelled',:'seat2');
select 1/((my_rides()#>>'{riding,0,lift,meeting_point}') is null)::int;
set local app.uid=:'driver';
select 1/(exists(select from lifts where status='in_progress'))::int;
select ride_action(:'ride','completed');
set local app.uid=:'first';
select 1/((my_rides()#>>'{riding,0,lift,vehicle}') is null and (my_rides()#>>'{riding,0,lift,meeting_point}') is null)::int;
reset role;
update profiles set status='suspended' where id=:'first';
set local role authenticated;
set local app.test_ride=:'ride';
do $$
begin
 if exists(select from profiles) or exists(select from bookings) or exists(select from search_rides())
   or exists(select from chat_inbox()) or exists(select from review_cards(current_setting('app.test_ride')::uuid))
   or my_rides()<>'{"driving":[],"riding":[]}'::jsonb then raise exception 'Suspension failed'; end if;
 begin
   perform ride_gps(current_setting('app.test_ride')::uuid,35.9,14.4,8,clock_timestamp());
   raise exception 'Suspended location update';
 exception when insufficient_privilege then null; end;
end $$;
rollback;
