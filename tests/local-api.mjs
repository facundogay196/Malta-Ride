// Fixed loopback addresses, synthetic accounts only. No cloud configuration or user tokens.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {localConfig} from '../js/environment.mjs';

const origin='http://127.0.0.1:5173';
const config=await fetch(origin+'/dev-config.json',{redirect:'error'}).then(r=>r.json());
assert.deepEqual(Object.keys(config).sort(),['ANON_KEY','API_URL']);
const {url,key}=localConfig(config);
assert.equal(key,'local-anonymous');
assert.equal((await fetch(origin+'/supabase/01_schema.sql')).status,404);
async function api(path,token,body,expectedError=false) {
  const response=await fetch(url+path,{method:body?'POST':'GET',redirect:'error',
    headers:{origin,apikey:key,authorization:'Bearer '+(token||key),'content-type':'application/json',
      prefer:path==='/rest/v1/ratings'?'return=minimal':'return=representation'},body:JSON.stringify(body)});
  if(expectedError) return assert.ok([401,403].includes(response.status),path);
  const data=await response.text();
  if(!response.ok) throw new Error(path+' '+response.status+' '+JSON.parse(data).message);
  return data?JSON.parse(data):null;
}
async function register(name) {
  const signup=await api('/auth/v1/signup',null,{email:randomUUID()+'@example.com',
    password:randomUUID(),data:{display_name:name}});
  assert.ok(signup.access_token);
  const rest=(path,body,denied)=>api('/rest/v1/'+path,signup.access_token,body,denied);
  return {rest,rpc:(name,params={})=>rest('rpc/'+name,params),id:signup.user.id};
}
const towns=await api('/rest/v1/locations');
assert.equal(towns.length,50);
await api('/rest/v1/profiles',null,undefined,true);
const driver=await register('Driver'),a=await register('First'),b=await register('Second'),guest=await register('Outsider');
for(const account of [driver,a,b,guest]){
  assert.equal(await account.rpc('account_access'),true);
  assert.deepEqual((await account.rest('profiles')).map(x=>x.id),[account.id]);
}
const [car]=await driver.rest('vehicles',{make:'Kia',model:'Rio',colour:'White',
  registration:'ZZZ '+Math.floor(100+Math.random()*900),seat_capacity:2});
const ride=await driver.rpc('publish_ride',{p_vehicle:car.id,
  p_origin:towns.find(t=>t.locality_name==='Valletta').id,
  p_destination:towns.find(t=>t.locality_name==='Sliema').id,p_departure:new Date(Date.now()+300000),
  p_seats:2,p_label:'Gate',p_note:'Test only',p_lat:35.8997,p_lng:14.5146});
const request=async user=>(await user.rest('bookings',{lift_id:ride}))[0].id;
const first=await request(a),second=await request(b);
await a.rpc('chat_send',{p_booking:first,p_text:'At the gate',p_ref:randomUUID()});
assert.equal((await driver.rpc('chat_page',{p_booking:first})).length,1);
assert.deepEqual(await b.rpc('chat_page',{p_booking:first}),[]);
const accept=p_booking=>driver.rpc('ride_action',{p_lift:ride,p_action:'accepted',p_booking});
await accept(first);
const result=(await guest.rpc('search_rides')).find(x=>x.id===ride);
assert.equal(result.remaining,1);
assert.equal(result.driver_name,'Driver');
assert.ok(!('vehicle_id' in result || 'driver_id' in result || 'meeting_point_id' in result));
assert.equal((await b.rpc('my_rides')).riding[0].lift.vehicle,null);
await accept(second);
assert.equal((await a.rpc('my_rides')).riding[0].lift.vehicle.registration,car.registration);
for(const resource of ['bookings','meeting_points','vehicles','lifts','ratings?select=booking_id,role,stars','notifications','reports']){
  assert.deepEqual(await guest.rest(resource),[]);
}
for(const resource of ['messages','vehicle_locations','trip_events','ratings?select=reviewer_id','audit_logs']){
  await guest.rest(resource,undefined,true);
}
assert.deepEqual(await guest.rpc('my_rides'),{driving:[],riding:[]});
const gps=(user,lat,confirm=true)=>user.rpc('ride_gps',{p_lift:ride,p_lat:lat,p_lng:14.5146,
  p_accuracy:5,p_time:new Date(),p_confirm:confirm});
await gps(driver,35.8997);
await gps(a,35.89971);
await gps(b,35.9001);
assert.equal((await gps(driver,35.8997,false)).ready,1);
await gps(b,35.89972,false);
assert.ok((await gps(driver,35.8997,false)).started);
await driver.rpc('ride_action',{p_lift:ride,p_action:'completed'});
assert.equal((await b.rpc('my_rides')).riding[0].lift.meeting_point,null);
assert.deepEqual(await driver.rpc('chat_page',{p_booking:first}),[]);
assert.deepEqual(await a.rpc('chat_page',{p_booking:first}),[]);
await a.rest('rpc/chat_send',{p_booking:first,p_text:'Are you there?',p_ref:randomUUID()},true);
const scores='ratings?select=booking_id,role,stars';
// Match the app's .insert() without requesting a representation of hidden fields.
await a.rest('ratings',{booking_id:first,stars:5});
await driver.rest('ratings',{booking_id:first,stars:3});
await b.rest('ratings',{booking_id:second,stars:4});
assert.equal((await driver.rest(scores)).length,3);
assert.deepEqual((await a.rest(scores)).map(r=>r.stars).sort(),[3,5]);
assert.deepEqual((await b.rest(scores)).map(r=>r.stars),[4]);
assert.deepEqual(await guest.rest(scores),[]);
const nextRide=await driver.rpc('publish_ride',{p_vehicle:car.id,
  p_origin:result.origin_id,p_destination:result.destination_id,p_departure:new Date(Date.now()+3600000),
  p_seats:2,p_label:'Test',p_note:null,p_lat:35.8997,p_lng:14.5146});
assert.deepEqual(await guest.rpc('driver_reputation',{p_lift:nextRide}),
  [{average_stars:4.5,rating_count:2,stars_5_to_1:[1,1,0,0,0]}]);
console.log('Supabase Auth + REST OK: Valletta–Sliema, driver, two passengers, unrelated account and anonymous user.');
