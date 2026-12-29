-- Only for tests/postgis.sh. Real GPS, real phones and remote users are not involved.
begin;
set search_path=public,extensions;
insert into auth.users default values returning id as driver \gset
insert into auth.users default values returning id as rider \gset
insert into auth.users default values returning id as other \gset
insert into private.portraits(person,jpeg) select id,decode('ffd8ff'||repeat('00',192)||'ffd9','hex') from profiles;
select min(id::text) as origin,max(id::text) as dest from locations \gset
select gen_random_uuid() as ref \gset
select 1/(private.first_name('  Ġorġ Borg')='Ġorġ' and private.first_name('María Pérez')='María'
          and private.first_name('Daniel.Smith')='Daniel')::int;
update profiles set display_name='Rider FamilyName' where id=:'rider';
set local role authenticated;
set local app.uid=:'driver';
insert into vehicles(make,model,colour,registration,seat_capacity) values('Kia','Rio','white','ZZZ 222',2) returning id as car \gset
select publish_ride(:'car',:'origin',:'dest',now()+interval '5 minutes',2,'Gate',null,35.9,14.4) as ride \gset
select chat_device('https://fcm.googleapis.com/push/mock',repeat('A',87),repeat('B',22));
set local app.uid=:'rider';
select 1/(not exists(select from review_cards(p_lift=>:'ride')))::int;
insert into bookings(lift_id) values(:'ride') returning id as booking \gset
select chat_send(:'booking','I am by the café!',:'ref') as msg \gset
select 1/(chat_send(:'booking','I am by the café!',:'ref')=:'msg')::int;
select 1/(count(*)=1 and bool_and(mine and not unread))::int from chat_page(:'booking');
do $$
declare bad text; b uuid;
begin
 select booking_id into strict b from chat_inbox();
 foreach bad in array array['+356 9912 3456','9','９９１２３４５６','٩٩١٢٣٤٥٦','9️⃣','n i n e','one two three','onetwothree','siete ocho','otto nove','żero wieħed','https://example.com','Call me at wa.me','<img>','...','   '] loop
   begin
     perform chat_send(b,bad,gen_random_uuid());
     raise exception 'Allowed blocked text: %',bad;
   exception when invalid_parameter_value then null; end;
 end loop;
 if has_column_privilege('authenticated','public.messages','body','insert')
    or has_table_privilege('authenticated','public.messages','select')
    or has_function_privilege('anon','public.chat_inbox()','execute')
    or has_function_privilege('anon','public.review_cards(uuid,uuid,int)','execute')
    or has_function_privilege('authenticated','public.driver_reputation(uuid)','execute')
    or has_any_column_privilege('authenticated','public.ratings','select')
    or has_table_privilege('authenticated','private.portraits','select')
    or has_function_privilege('authenticated','public.claim_chat_push(uuid)','execute')
    then raise exception 'Unexpected client permission'; end if;
end $$;
reset role;
select id as job from public.chat_push_jobs where message_id=:'msg' \gset
set local role service_role;
select 1/(count(*)=1 and bool_and(endpoint='https://fcm.googleapis.com/push/mock'))::int from claim_chat_push(:'job');
select 1/(count(*)=0)::int from claim_chat_push(:'job');
set local role authenticated;
set local app.uid=:'other';
insert into bookings(lift_id) values(:'ride') returning id as second \gset
select 1/(count(*)=0)::int from chat_page(:'booking');
select 1/(count(*)=1 and bool_and(booking_id=:'second' and unread=0))::int from chat_inbox();
select chat_mark(:'booking',array[:'msg'::uuid]);
set local app.test_booking=:'booking';
do $$
begin
 begin
   perform chat_send(current_setting('app.test_booking')::uuid,'Hello',gen_random_uuid());
   raise exception 'A different passenger could send';
 exception when insufficient_privilege then null; end;
end $$;
set local app.uid=:'driver';
select 1/(count(*)=2 and sum(unread)=1)::int from chat_inbox();
select chat_mark(:'booking',array[:'msg'::uuid]);
select 1/(sum(unread)=0)::int from chat_inbox();
select chat_mark(:'booking',array[:'msg'::uuid],false);
select 1/(sum(unread)=1)::int from chat_inbox();
select chat_send(:'booking','On my way',gen_random_uuid());
select ride_action(:'ride','rejected',:'second');
select 1/(count(*)=1)::int from chat_inbox();
reset role;
update public.profiles set status='suspended' where id=:'rider';
set local role authenticated;
select 1/(count(*)=0)::int from chat_page(:'booking');
reset role;
update public.profiles set status='active' where id=:'rider';
set local role authenticated;
select ride_action(:'ride','accepted',:'booking');
select ride_gps(:'ride',35.9,14.4,8,clock_timestamp(),true);
set local app.uid=:'rider';
select 1/(count(*)=2 and count(*) filter(where unread)=1)::int from chat_page(:'booking');
select ride_gps(:'ride',35.9,14.4,8,clock_timestamp(),true);
select chat_send(:'booking','Thank you',gen_random_uuid());
set local app.uid=:'driver';
select ride_action(:'ride','completed');
select 1/(count(*)=3)::int from chat_page(:'booking');
select 1/(count(*)=1 and not bool_or(can_send))::int from chat_inbox();
do $$
begin
 begin
   perform chat_send(current_setting('app.test_booking')::uuid,'Hello',gen_random_uuid());
   raise exception 'Closed chat was writable';
 exception when insufficient_privilege then null; end;
end $$;
insert into ratings(booking_id,stars) values(:'booking',2);
set local app.uid=:'rider';
insert into ratings(booking_id,stars) values(:'booking',5);
select my_profile()->>'ref' rider_ref \gset
select 1/(count(*)=1 and bool_and(verdict='Excellent'))::int from review_cards(p_lift=>:'ride');
set local app.uid=:'driver';
select publish_ride(:'car',:'origin',:'dest',now()+interval '1 hour',2,'Gate',null,35.9,14.4) as next_ride \gset
set local app.uid=:'other';
select 1/(count(*)=1 and bool_and(verdict='Excellent' and author='Rider'))::int from review_cards(p_lift=>:'next_ride');
select 1/(count(*)=1 and bool_and(verdict='Fair'))::int from review_cards(p_ref=>:'rider_ref');
select 1/(count(*)=0)::int from chat_page(:'booking');
insert into bookings(lift_id) values(:'next_ride') returning id as last_booking \gset
select chat_send(:'last_booking','Waiting here',gen_random_uuid()) as last_message \gset
select ride_action(:'next_ride','cancelled',:'last_booking');
select 1/(count(*)=1)::int from chat_page(:'last_booking');
select 1/(count(*)=1 and not bool_or(can_send))::int from chat_inbox();
reset role;
select id as last_job from public.chat_push_jobs where message_id=:'last_message' \gset
set local role service_role;
select 1/(count(*)=0)::int from claim_chat_push(:'last_job');
rollback;
