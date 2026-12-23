import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';

const L = window.L, $ = (s, r = document) => r.querySelector(s), app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
import { fmt, day, nextDay, instants } from './malta.mjs';
const availability = n => n===1 ? 'Only 1 seat left' : n>0 ? n+' seats left' : 'Full';
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 3800); };
const DB_MSG = [ /* Maps the Spanish trigger messages from the schema to English */
  [/capacidad del veh/i, 'The ride offers more seats than the vehicle can carry.'], [/viaje nuevo debe estar publicado/i, 'A new ride must be published.'],
  [/salida debe ser futura/i, 'Departure must be in the future.'], [/veh[ií]culo est[aá] inactivo/i, 'That vehicle is inactive.'],
  [/Ya hay (\d+) reservas aceptadas/i, 'There are already $1 accepted bookings.'], [/viaje ya est[aá] cerrado/i, 'This ride is already closed.'],
  [/Cambio de estado no permitido/i, 'That status change is not allowed.'], [/viajes abiertos que ofrecen m[aá]s asientos/i, 'Open rides offer more seats than that.'],
  [/no puede reservar su propio viaje/i, 'Drivers cannot book their own ride.'], [/no admite reservas/i, 'This ride is not accepting bookings.'], [/No quedan asientos/i, 'No seats left.']];
const tr = m => { for (const [re, t] of DB_MSG) { const x = re.exec(m); if (x) return t.replace('$1', x[1] ?? ''); } return m; };
const fail = e => { console.error(e); toast(e.code === '23505' ? 'That record already exists (duplicate plate, or you already requested this ride).' : e.code === '23503' ? 'Cannot delete: it has rides linked to it. Deactivate it instead.' : e.code === '42501' ? 'You do not have permission to do that.' : tr(e.message || 'Unexpected error')); };

if (SUPABASE_URL.includes('TU-PROYECTO')) {
  app.innerHTML = '<div class="card narrow"><h2>Supabase is not configured</h2><p>Edit <code>js/config.js</code> with your project URL and anon key.</p></div>';
  throw new Error('Supabase not configured');
}
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

/* ---------- Geo: Supabase devuelve geography como EWKB hex; se envía como EWKT ---------- */
function parsePoint(v) {
  if (!v) return null;
  if (typeof v === 'object' && v.type === 'Point') return { lng: v.coordinates[0], lat: v.coordinates[1] };
  const w = /POINT\s*\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)/i.exec(v);
  if (w) return { lng: +w[1], lat: +w[2] };
  if (!/^[0-9a-f]{42,}$/i.test(v)) return null;
  const b = new Uint8Array(v.match(/../g).map(h => parseInt(h, 16))), dv = new DataView(b.buffer), le = b[0] === 1;
  const o = dv.getUint32(1, le) & 0x20000000 ? 9 : 5;
  return { lng: dv.getFloat64(o, le), lat: dv.getFloat64(o + 8, le) };
}
const baseMap = (el, c = [35.92, 14.43], z = 10) => {
  const m = L.map(el).setView(c, z);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
  return m;
};

/* ---------- Estado ---------- */
let user = null, locs = [], loc = {}, cleanup;
const name = id => loc[id]?.locality_name ?? '—';
const opts = (ph, sel) => `<option value="">${ph}</option>` + ['Malta', 'Gozo and Comino'].map(g =>
  `<optgroup label="${g}">${locs.filter(l => (l.pos.lat >= 36 ? 'Gozo and Comino' : 'Malta') === g).map(l => `<option value="${l.id}"${l.id === sel ? ' selected' : ''}>${esc(l.locality_name)}</option>`).join('')}</optgroup>`).join('');
/* Popular models seen in Malta (curated list, not official statistics). Users can still type anything else. */
const CARS = Object.fromEntries('Toyota:Yaris,Aygo,Corolla;Nissan:Note,Micra,Qashqai;Kia:Picanto,Rio,Ceed,Sportage;Hyundai:i10,i20,Tucson;Volkswagen:Polo,Golf,Passat,Tiguan;Ford:Fiesta,Focus,Kuga;Peugeot:208,308,2008;Renault:Clio,Captur,Megane;Citroën:C1,C3;Opel:Corsa,Astra;Suzuki:Swift,Vitara,Ignis;Honda:Jazz,Civic;Mazda:2,3;Skoda:Fabia;SEAT:Ibiza;Fiat:500;BMW:1 Series,3 Series;Mercedes-Benz:A-Class,C-Class;Audi:A3;Mitsubishi:ASX;Dacia:Duster,Sandero;MINI:Cooper;Tesla:Model 3'
  .split(';').map(x => { const [m, md] = x.split(':'); return [m.toLowerCase(), { make: m, models: md.split(',') }]; }));
const COLOURS = { white: '#ffffff', black: '#111111', silver: '#c0c0c0', grey: '#808080', gray: '#808080', red: '#d32f2f', blue: '#1e5bd8', navy: '#14213d', green: '#2e7d32', yellow: '#f2c200', orange: '#f57c00', brown: '#6d4c41', beige: '#d9c8a5', gold: '#c9a227', purple: '#7b1fa2', pink: '#ec6fa0', burgundy: '#6d1a2a', turquoise: '#1aa6a6' };
const colourChip = c => {
  const k = Object.keys(COLOURS).find(k => String(c).toLowerCase().includes(k)), bg = COLOURS[k] ?? '#d9dedd';
  const [r, g, b] = [1, 3, 5].map(i => parseInt(bg.slice(i, i + 2), 16));
  return `<span class="chip" style="background:${bg};color:${(r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#111' : '#fff'}">${esc(c)}</span>`;
};
function carIcon(v) {
  const make=CARS[v.make.trim().toLowerCase()];
  const model=make?.models.find(m=>m.toLowerCase()===v.model.trim().toLowerCase())?.toLowerCase() || '';
  const suv = /^(qashqai|sportage|tucson|tiguan|kuga|2008|captur|vitara|asx|duster)$/.test(model);
  const sedan = /^(passat|3 series|c-class|model 3|corolla|civic)$/.test(model);
  const roof = suv ? 'M9 29L15 9Q16 6 22 6H57L77 25' : sedan ? 'M7 30L23 25L37 10H61L81 26' : 'M10 30L17 11H54L76 26';
  const fill = COLOURS[Object.keys(COLOURS).find(k=>v.colour.toLowerCase().includes(k))] || '#adb9c4';
  return `<svg width="98" height="52" viewBox="0 0 106 54" aria-hidden="true">
    <ellipse cx="52" cy="47" rx="50" ry="4" fill="#80909a" opacity=".3"/>
    <path d="${roof} L96 29Q102 31 101 42H5V34Z" fill="${fill}" stroke="#43515e" stroke-width="1.5"/>
    <path d="${sedan?'M30 25L39 13H59L74 25Z':'M19 25L22 14H52L68 25Z'}" fill="#7698a9" stroke="#243842"/>
    <path d="M44 12V26M12 30H83" stroke="#354658"/><path d="M91 32H99" stroke="#ffedaa" stroke-width="4"/>
    ${[25,80].map(x=>`<circle cx="${x}" cy="41" r="10" fill="#263139"/><circle cx="${x}" cy="41" r="5" fill="#cad4da"/>`).join('')}</svg>`;
}
const STATUS = { archived: ['', 'Completed'], pending: ['warn', 'Waiting for driver'], accepted: ['ok', 'Confirmed'], rejected: ['no', 'Declined'], cancelled: ['no', 'Cancelled'], completed: ['', 'Completed'], published: ['ok', 'Published'], in_progress: ['warn', 'In progress'] };
const tag = s => `<span class="tag ${STATUS[s][0]}">${STATUS[s][1]}</span>`;

/* ---------- 1. HOME: MAPA → BÚSQUEDA → VIAJES QUE SE OFRECEN ---------- */
const LIFT = 'id,driver_id,origin_id,destination_id,departure_at,seats,status,driver:profiles!lifts_driver_id_fkey(display_name)';
async function home(root, signal) {
  root.innerHTML = `
    <div class="stage"><section class="hero"><div id="map"></div></section>
    <form id="sf" class="search">
      <label>From<select name="o">${opts('Anywhere')}</select></label>
      <label>To<select name="d">${opts('Anywhere')}</select></label>
      <label>Date<input type="date" name="day" min="${day()}"></label>
      <span class="mut">1 seat per person · Malta time</span>
      <button class="btn alt">Find a ride</button>
    </form></div>
    <section class="list"><h2>Rides on offer</h2><div id="lst"></div></section>`;
  const sf = $('#sf'), lst = $('#lst'), map = baseMap('map'), lines = L.layerGroup().addTo(map);
  map.fitBounds([[35.80, 14.18], [36.08, 14.58]]);
  locs.forEach(l => {
    const box = document.createElement('div');
    box.innerHTML = `<b>${esc(l.locality_name)}</b><br>`;
    [['o', 'Leave from here'], ['d', 'Go to here']].forEach(([k, t]) => {
      const b = document.createElement('button'); b.className = 'btn sm'; b.textContent = t; b.style.margin = '.3rem .3rem 0 0';
      b.onclick = () => { sf.elements[k].value = l.id; map.closePopup(); load(); }; box.append(b);
    });
    L.circleMarker([l.pos.lat, l.pos.lng], { radius: 6, color: '#0b6e79', weight: 2, fillColor: '#f2b705', fillOpacity: .95 }).addTo(map).bindPopup(box);
  });

  let search;
  signal.addEventListener('abort',()=>search?.abort(),{once:true});
  async function load() {
    if (signal.aborted) return;
    search?.abort();
    search=new AbortController();
    const current=search.signal;
    lines.clearLayers();
    if (!user) { lst.innerHTML = '<div class="card"><b>Log in to see available rides.</b><p class="mut">For safety, only registered members can see rides.</p><a class="btn" href="#/auth">Log in or sign up</a></div>'; return; }
    lst.innerHTML = '<p class="mut">Searching…</p>';
    const f = Object.fromEntries(new FormData(sf));
    let q = supabase.from('lifts').select(LIFT).eq('status', 'published').gt('departure_at', new Date().toISOString()).order('departure_at').limit(60);
    if (f.o) q = q.eq('origin_id', f.o);
    if (f.d) q = q.eq('destination_id', f.d);
    if (f.day) q=q.gte('departure_at',instants(f.day)[0].toISOString()).lt('departure_at',instants(nextDay(f.day))[0].toISOString());
    const {data,error}=await q.abortSignal(current);
    if(current.aborted) return;
    const unavailable=e=>{ lst.textContent='Availability unavailable. Please search again.'; fail(e); };
    if(error) return unavailable(error);
    const ids=data.map(l=>l.id), left={}, mine={};
    if(ids.length){
      const [counts,bookings]=await Promise.all([
        supabase.rpc('lift_seats_left',{p_lift_ids:ids}).abortSignal(current),
        supabase.from('bookings').select('lift_id,status').in('lift_id',ids).eq('passenger_id',user.id).in('status',['pending','accepted']).abortSignal(current)
      ]);
      if(current.aborted) return;
      if(counts.error||bookings.error) return unavailable(counts.error||bookings.error);
      counts.data.forEach(x=>left[x.lift_id]=x.seats_left);
      bookings.data.forEach(x=>mine[x.lift_id]=x.status);
    }
    const rows=data.map(l=>({...l,n:left[l.id]})).filter(l=>l.n>0||mine[l.id]||l.driver_id===user.id);
    const pts = [];
    rows.forEach(l => {
      const a = loc[l.origin_id]?.pos, b = loc[l.destination_id]?.pos; if (!a || !b) return;
      L.polyline([[a.lat, a.lng], [b.lat, b.lng]], { color: '#0b6e79', weight: 3, opacity: .6, dashArray: '6 6' }).addTo(lines); pts.push([a.lat, a.lng], [b.lat, b.lng]);
    });
    if (pts.length && (f.o || f.d)) map.fitBounds(pts, { padding: [40, 40] });
    lst.innerHTML = rows.length ? rows.map(l => `
      <article class="card lift">
        <div class="row"><span class="when">${fmt(l.departure_at)}</span><span class="tag ${l.n > 0 ? 'ok' : 'no'}">${l.n==null?'Availability unknown':availability(l.n)}</span></div>
        <div class="route">${esc(name(l.origin_id))}<i>→</i>${esc(name(l.destination_id))}</div>
        <div class="row"><span class="mut">Driver: ${esc(l.driver?.display_name)}</span>
          ${l.driver_id === user.id ? '<span class="tag">Your ride</span>' : mine[l.id] ? tag(mine[l.id]) : l.n > 0 ? `<button class="btn sm" data-book="${l.id}">Request seat</button>` : ''}</div>
      </article>`).join('') : '<div class="card"><b>No rides match those filters.</b><p class="mut">Heading that way? Offer your ride and fill your empty seats.</p><a class="btn" href="#/offer">Offer a ride</a></div>';
  }
  sf.onsubmit = e => { e.preventDefault(); load(); };
  root.onclick = async e => {
    const b = e.target.closest('[data-book]'); if (!b) return; b.disabled = true;
    const { error } = await supabase.from('bookings').insert({ lift_id: b.dataset.book });
    if(signal.aborted) return;
    if (error) fail(error); else toast('Request sent. The driver needs to accept it.');
    load();
  };
  const refresh=setInterval(()=>{if(user&&!document.hidden&&!root.querySelector('[data-book]:disabled')) load();},30000);
  signal.addEventListener('abort',()=>clearInterval(refresh),{once:true});
  load(); setTimeout(() => map.invalidateSize(), 50);
  return () => map.remove();
}

/* ---------- 2. AUTH ---------- */
function authView(root) {
  let mode = 'login';
  const draw = () => {
    const s = mode === 'signup';
    root.innerHTML = `<form class="card narrow stack" id="af"><h2>${s ? 'Sign up' : 'Log in'}</h2>
      <button type="button" class="btn ghost" id="gg">Continue with <span class="goog"><i>G</i><i>o</i><i>o</i><i>g</i><i>l</i><i>e</i></span></button><p class="mut" style="margin:0;text-align:center">or use your email</p>
      ${s ? '<label>Name<input name="name" required maxlength="80" autocomplete="name"></label>' : ''}
      <label>Email<input name="email" type="email" required autocomplete="email"></label>
      <label>Password<input name="password" type="password" minlength="6" required autocomplete="${s ? 'new' : 'current'}-password"></label>
      <button class="btn">${s ? 'Sign up' : 'Log in'}</button>
      <a href="#" id="sw">${s ? 'I already have an account' : 'New here? Create an account'}</a></form>`;
    $('#sw').onclick = e => { e.preventDefault(); mode = s ? 'login' : 'signup'; draw(); };
    $('#gg').onclick = async () => { const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } }); if (error) fail(error); };
    $('#af').onsubmit = async e => {
      e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
      const r = s ? await supabase.auth.signUp({ email: f.email, password: f.password, options: { data: { display_name: f.name } } })
                  : await supabase.auth.signInWithPassword({ email: f.email, password: f.password });
      if (r.error) return fail(r.error);
      if (s && !r.data.session) toast('Account created. Confirm your email, then log in.');
      else location.hash = '#/';
    };
  };
  draw();
}

/* ---------- 3. VEHÍCULOS ---------- */
async function vehicles(root, signal) {
  const draw = async () => {
    const { data, error } = await supabase.from('vehicles').select('*').eq('owner_id', user.id).order('make').abortSignal(signal); if(signal.aborted) return; if (error) return fail(error);
    root.innerHTML = `<div class="page"><h1>My vehicles</h1>
      <form id="vf" class="card stack narrow" style="margin:0 0 1rem"><h3>Add a vehicle</h3>
        <div class="grid2"><label>Make<input name="make" required list="mk" autocomplete="off" placeholder="Pick or type"></label><label>Model<input name="model" required list="md" autocomplete="off" placeholder="Pick or type"></label>
        <datalist id="mk">${Object.values(CARS).map(c => `<option value="${esc(c.make)}">`).join('')}</datalist><datalist id="md"></datalist><datalist id="cl">${Object.keys(COLOURS).filter(k => k !== 'gray').map(k => `<option value="${k[0].toUpperCase() + k.slice(1)}">`).join('')}</datalist>
        <label>Colour<input name="colour" required list="cl" autocomplete="off" placeholder="Pick or type"></label><label>Plate<input name="registration" required placeholder="ABC 123" style="text-transform:uppercase"></label></div>
        <label>Passenger seats (not counting the driver)<input type="number" name="seat_capacity" min="1" max="8" value="3" required></label>
        <button class="btn">Save vehicle</button></form>
      ${data.map(v => `<article class="card lift"><div class="row"><span class="car">${carIcon(v)}<b>${esc(v.make)} ${esc(v.model)}</b></span><span class="acts"><span class="plate">${esc(v.registration)}</span>${colourChip(v.colour)}</span></div>
        <div class="row"><span class="mut">${v.seat_capacity} seats · ${v.status === 'active' ? 'Active' : 'Inactive'}</span>
        <span class="acts"><button class="btn ghost sm" data-tog="${v.id}" data-st="${v.status}">${v.status === 'active' ? 'Deactivate' : 'Activate'}</button><button class="btn bad sm" data-del="${v.id}">Delete</button></span></div></article>`).join('') || '<p class="mut">You have not added a vehicle yet.</p>'}</div>`;
    const fill = () => { $('#md').innerHTML = (CARS[$('#vf').make.value.trim().toLowerCase()]?.models ?? []).map(m => `<option value="${esc(m)}">`).join(''); };
    $('#vf').make.oninput = fill;
    $('#vf').onsubmit = async e => {
      e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)), btn = e.target.querySelector('button'); btn.disabled = true;
      try {
        const { error } = await supabase.from('vehicles').insert({ ...f, registration: f.registration.trim().toUpperCase(), seat_capacity: +f.seat_capacity });
        if(signal.aborted) return;
        if (error) throw error; toast('Vehicle saved'); draw();
      } catch (err) { fail(err); btn.disabled = false; }
    };
  };
  root.onclick = async e => {
    const t = e.target.closest('[data-tog]'), d = e.target.closest('[data-del]'); let r;
    if (t) r = await supabase.from('vehicles').update({ status: t.dataset.st === 'active' ? 'inactive' : 'active' }).eq('id', t.dataset.tog);
    else if (d && confirm('Delete this vehicle?')) r = await supabase.from('vehicles').delete().eq('id', d.dataset.del);
    else return;
    if(signal.aborted) return;
    if (r.error) fail(r.error); draw();
  };
  draw();
}

/* ---------- 4. OFRECER VIAJE ---------- */
async function offer(root, signal) {
  const { data: vs, error } = await supabase.from('vehicles').select('id,make,model,colour,seat_capacity').eq('owner_id', user.id).eq('status', 'active').abortSignal(signal); if(signal.aborted) return; if (error) return fail(error);
  if (!vs.length) { root.innerHTML = '<div class="card narrow"><h2>Add a vehicle first</h2><p class="mut">Rides are offered with one of your vehicles.</p><a class="btn" href="#/vehicles">Add a vehicle</a></div>'; return; }
  root.innerHTML = `<div class="page"><h1>Offer a ride</h1><form id="of" class="card stack narrow" style="margin:0">
    <label>Vehicle<select name="vehicle_id">${vs.map(v => `<option value="${v.id}" data-cap="${v.seat_capacity}">${esc(v.colour)} ${esc(v.make)} ${esc(v.model)}</option>`).join('')}</select></label>
    <div class="grid2"><label>From<select name="origin_id" required>${opts('Choose…')}</select></label><label>To<select name="destination_id" required>${opts('Choose…')}</select></label></div>
    <div class="grid2"><label>Date<input type="date" name="day" min="${day()}" required></label><label>Malta time<input type="time" name="time" step="300" required></label></div>
    <div class="acts"><button type="button" class="btn ghost sm" data-d="0">Today</button><button type="button" class="btn ghost sm" data-d="1">Tomorrow</button></div>
    <label>Seats you offer<input type="number" name="seats" min="1" value="1" required></label>
    <label>Meeting point (tap the map to place it)<div id="pm" class="mini"></div></label>
    <label>Meeting point name<input name="label" required maxlength="80" placeholder="e.g. In front of the bus stop"></label>
    <label>Notes for the passenger (optional)<textarea name="pickup_note" rows="2" maxlength="300"></textarea></label>
    <p class="mut">Only passengers with a confirmed booking can see the meeting point and your vehicle.</p>
    <button type="submit" class="btn">Publish ride</button></form></div>`;
  const f = $('#of'), map = baseMap('pm'); let pin = null;
  const cap = () => { f.seats.max = f.vehicle_id.selectedOptions[0].dataset.cap; if (+f.seats.value > +f.seats.max) f.seats.value = f.seats.max; }; cap(); f.vehicle_id.onchange = cap;
  f.origin_id.onchange = () => { const p = loc[f.origin_id.value]?.pos; if (p) map.setView([p.lat, p.lng], 14); };
  map.on('click', e => { pin ? pin.setLatLng(e.latlng) : pin = L.marker(e.latlng).addTo(map); });
  f.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { f.day.value = b.dataset.d==='1'?nextDay(day()):day(); });
  setTimeout(() => map.invalidateSize(), 50);
  f.onsubmit = async e => {
    e.preventDefault(); const v = Object.fromEntries(new FormData(f)), btn = e.submitter || f.querySelector('[type="submit"]');
    if (v.origin_id === v.destination_id) return toast('Origin and destination must be different.');
    if (!pin) return toast('Place the meeting point on the map.');
    const choices=instants(v.day,v.time.slice(0,5));
    if(!choices.length) return toast('This Malta time does not exist due to daylight saving.');
    const when=choices.length===2 && !confirm('This hour occurs twice. OK for summer time (UTC+2), Cancel for winter time (UTC+1).')?choices[1]:choices[0];
    if(when<=new Date()) return toast('Pick a future Malta time.');
    if(btn.disabled) return;
    btn.disabled=true;
    const {lat,lng}=pin.getLatLng();
    const r=await supabase.rpc('publish_ride',{p_vehicle:v.vehicle_id,p_origin:v.origin_id,p_destination:v.destination_id,
      p_departure:when.toISOString(),p_seats:+v.seats,p_label:v.label,p_note:v.pickup_note||null,p_lat:lat,p_lng:lng});
    if(signal.aborted) return;
    btn.disabled = false;
    if (r.error) return fail(r.error);
    toast('Ride published'); location.hash = '#/trips';
  };
  return () => map.remove();
}

/* ---------- 5. MIS VIAJES (pasajero + conductor) ---------- */
function trips(root,signal) {
  let read, tracking, busy=false;
  const messages=new Map();
  function stop(clear=true){
    if(!tracking) return;
    clearInterval(tracking.timer);
    tracking.controller.abort();
    messages.delete(tracking.id);
    if(clear) supabase.rpc('stop_ride_gps',{p_lift:tracking.id}).then(({error})=>{if(error&&!signal.aborted) fail(error);});
    tracking=null;
  }
  function track(id,confirmStart){
    if(!navigator.geolocation) return toast('GPS requires HTTPS and location permission.');
    stop(tracking?.id!==id);
    const session={id,controller:new AbortController()};
    tracking=session;
    const show=text=>{
      if(tracking!==session) return;
      messages.set(id,text);
      const el=root.querySelector(`[data-location="${id}"]`);
      if(el) el.textContent=text;
    };
    const sample=()=>{
      if(session.pending||tracking!==session) return;
      session.pending=true;
      navigator.geolocation.getCurrentPosition(async fix=>{
        if(tracking!==session) return;
        const {latitude,longitude,accuracy}=fix.coords;
        const {data,error}=await supabase.rpc('ride_gps',{p_lift:id,p_lat:latitude,p_lng:longitude,
          p_accuracy:accuracy,p_time:new Date(fix.timestamp).toISOString(),p_confirm:confirmStart})
          .abortSignal(session.controller.signal);
        if(tracking!==session) return;
        session.pending=false;
        if(error) return show(error.message);
        confirmStart=false;
        show(`${data.near}/${data.total} nearby (25 m) · ${new Date().toLocaleTimeString('en-GB',{timeZone:'Europe/Malta'})} Malta`);
        if(data.started) {toast('Ride started'); draw();}
      },err=>{
        session.pending=false;
        if(tracking!==session) return;
        show(err.message);
        if(err.code===1){stop();toast('Location permission denied');draw();}
      },{enableHighAccuracy:true,maximumAge:0,timeout:12000});
    };
    session.timer=setInterval(sample,3000);
    show('Getting GPS position…'); sample(); draw();
  }
  async function draw(){
    if(signal.aborted) return;
    read?.abort();
    read=new AbortController();
    const current=read.signal;
    const fields='id,origin_id,destination_id,departure_at,status,ended_at';
    const [passenger,driver,ratings]=await Promise.all([
      supabase.from('bookings').select(`id,status,lift:lifts(${fields},driver:profiles!lifts_driver_id_fkey(display_name),vehicle:vehicles(make,model,colour,registration),meeting_point:meeting_points(label,pickup_note,coordinates))`).eq('passenger_id',user.id).order('requested_at',{ascending:false}),
      supabase.from('lifts').select(`${fields},seats,bookings(id,status,passenger:profiles!bookings_passenger_id_fkey(display_name))`).eq('driver_id',user.id).order('departure_at',{ascending:false}),
      supabase.from('ratings').select('booking_id').eq('reviewer_id',user.id)
    ].map(q=>q.abortSignal(current)));
    if(current.aborted) return;
    const error=passenger.error||driver.error||ratings.error;
    if(error){fail(error);return;}
    const rated=new Set(ratings.data.map(r=>r.booking_id));
    const sections={Driving:[],Riding:[],History:[]};
    const active=new Set();
    function card(l,b){
      const driving=!b, running=l.status==='in_progress', delta=Date.parse(l.departure_at)-Date.now();
      const published=l.status==='published', future=published&&delta>0;
      const confirmed=driving?l.bookings.filter(k=>k.status==='accepted').length:b.status==='accepted';
      const history=(!published&&!running)||(b&&['cancelled','rejected','completed','archived'].includes(b.status))||
        (published&&!future&&(!confirmed||delta<=-900000));
      const button=(action,label,booking='',disabled=false)=>`<button class="btn sm ${action==='cancelled'?'bad':''}" data-action="${action}" data-booking="${booking}" ${disabled?'disabled':''}>${label}</button>`;
      const rating=k=>{
        if(k.status!=='completed'||!l.ended_at||rated.has(k.id)||Date.now()>=Date.parse(l.ended_at)+72*3600000) return '';
        return button('rate','Rate',k.id);
      };
      let details='';
      if(driving){
        if(!history) details+=`<span>${availability(l.seats-confirmed)} · ${l.seats} offered</span>`;
        for(const k of l.bookings){
          if(!future&&k.status==='pending') continue;
          details+=`<div class="row"><span>${esc(k.passenger?.display_name)} ${history?'':tag(k.status)}</span>
            <span class="acts">${future&&k.status==='pending'?button('accepted','Accept',k.id,confirmed>=l.seats)+button('rejected','Decline',k.id):rating(k)}</span></div>`;
        }
      } else {
        details+=`<div>Driver · ${esc(l.driver?.display_name)} ${rating(b)}</div>`;
        if(confirmed&&!history){
          const v=l.vehicle,m=l.meeting_point,p=parsePoint(m?.coordinates);
          if(v) details+=`<div class="car">${carIcon(v)} ${esc(v.make)} ${esc(v.model)} ${colourChip(v.colour)} <span class="plate">${esc(v.registration)}</span></div>`;
          if(m) details+=`<div>📍 ${esc(m.label)} ${esc(m.pickup_note)} ${p?`<a target="_blank" rel="noopener" href="https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}">Map</a>`:''}</div>`;
        }
      }
      if(!history&&confirmed&&(running||delta<=900000)){
        active.add(l.id);
        const sharing=tracking?.id===l.id;
        details+=`<small>Keep this page open. GPS updates every 3 seconds. Accuracy must be 10 m or better and positions at most 10 seconds old. Only the latest position is retained. Everyone must confirm within 5 minutes and be within 25 m of the driver to start.</small>
          <div data-location="${l.id}" role="status">${esc(messages.get(l.id))}</div><div class="acts">
          ${running?(sharing?'':button('gps','Share GPS')):button('start','Confirm start & share GPS')}
          ${sharing?button('stop','Stop GPS'):''}</div>`;
      }
      if(!history) details+=`<div class="acts">
        ${running&&driving?button('completed','Finish ride'):''}
        ${future||running||!driving?button('cancelled',driving?(running?'Interrupt ride':'Cancel ride'):(running?'Leave ride':'Cancel booking'),b?.id):''}</div>`;
      const state=history&&published&&delta<=0?'Past':tag(b&&(!running||history)&&l.status!=='cancelled'?b.status:l.status);
      sections[history?'History':driving?'Driving':'Riding'].push(`<article data-lift="${l.id}" class="card lift ${history?'history':''}">
        <div class="row"><span>${driving?'Driving':'Riding'} · ${fmt(l.departure_at)}</span>${state}</div>
        <div class="route">${esc(name(l.origin_id))} → ${esc(name(l.destination_id))}</div>${details}</article>`);
    }
    driver.data.forEach(l=>card(l));
    passenger.data.forEach(b=>{if(b.lift) card(b.lift,b);});
    if(tracking&&!active.has(tracking.id)) stop();
    root.innerHTML='<div class="page"><h1>My rides</h1>'+Object.entries(sections).map(([title,items])=>
      `<h2>${title}</h2>${items.join('')||'<p class="mut">No rides yet.</p>'}`).join('')+'</div>';
  }
  root.onclick=async e=>{
    const btn=e.target.closest('[data-action]');
    if(!btn||busy) return;
    const {action,booking}=btn.dataset,id=btn.closest('[data-lift]').dataset.lift;
    if(action==='stop'){stop();return draw();}
    if(action==='gps'||action==='start') return track(id,action==='start');
    if(['completed','cancelled'].includes(action)&&!confirm(btn.textContent+'?')) return;
    let request;
    if(action==='rate'){
      const stars=prompt('Rate this ride from 1 to 5');
      if(!stars) return;
      if(!/^[1-5]$/.test(stars)) return toast('Choose 1 to 5 stars');
      request=supabase.from('ratings').insert({booking_id:booking,stars:+stars});
    } else request=supabase.rpc('ride_action',{p_lift:id,p_action:action,p_booking:booking||null});
    busy=true;btn.disabled=true;
    const {error}=await request;
    busy=false;
    if(signal.aborted) return;
    if(error) fail(error); else toast('Done');
    draw();
  };
  const timer=setInterval(()=>{if(!busy && !document.hidden) draw();},15000);
  signal.addEventListener('abort',()=>{clearInterval(timer);read?.abort();stop();},{once:true});
  draw();
}

/* ---------- Router, navegación y arranque ---------- */
const routes = { '': home, auth: authView, offer, trips, vehicles }, priv = new Set(['offer', 'trips', 'vehicles']);
function nav() {
  const k = location.hash.replace(/^#\/?/, '');
  const a = (h, t) => `<a href="#/${h}" class="${k === h ? 'on' : ''}">${t}</a>`;
  $('#nav').innerHTML = a('', 'Search') + (user ? a('offer', 'Offer a ride') + a('trips', 'My rides') + a('vehicles', 'Vehicles') + '<a href="#" id="out">Log out</a>' : a('auth', 'Log in'));
  $('#out')?.addEventListener('click', async e => { e.preventDefault(); await supabase.auth.signOut(); });
}
let view;
async function route() {
  view?.abort();
  view=new AbortController();
  const {signal}=view;
  cleanup?.(); cleanup = null; app.onclick = null;
  const k = location.hash.replace(/^#\/?/, '');
  if (priv.has(k) && !user) { location.hash = '#/auth'; return; }
  nav(); app.innerHTML = '<p class="pad mut">Loading…</p>';
  try { const dispose=await (routes[k] ?? home)(app,signal); if(signal.aborted) dispose?.(); else cleanup=dispose; } catch (e) { if(!signal.aborted) fail(e); }
}
(async () => {
  user = (await supabase.auth.getSession()).data.session?.user ?? null;
  const r = await supabase.from('locations').select('id,locality_name,coordinates').order('locality_name');
  if (r.error) fail(r.error);
  locs = (r.data ?? []).map(l => ({ ...l, pos: parsePoint(l.coordinates) })).filter(l => l.pos).sort((a, b) => a.locality_name.localeCompare(b.locality_name, 'mt'));
  locs.forEach(l => loc[l.id] = l);
  supabase.auth.onAuthStateChange((_e, s) => { const u = s?.user ?? null; if (u?.id !== user?.id) { user = u; setTimeout(route, 0); } });
  addEventListener('hashchange', route); route();
})();
