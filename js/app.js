import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';

const L = window.L, $ = (s, r = document) => r.querySelector(s), app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = d => new Date(d).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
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
const ewkt = p => `SRID=4326;POINT(${p.lng} ${p.lat})`;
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
const thumb = u => u ? `<img class="thumb" src="${esc(u)}" alt="Vehicle photo" loading="lazy">` : '';
const ymd = d => new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const shrink = file => new Promise((ok, no) => { /* resizes to max 800px JPEG before upload */
  const img = new Image();
  img.onload = () => { const k = Math.min(1, 800 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k;
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src); c.toBlob(b => b ? ok(b) : no(new Error('Could not read the photo')), 'image/jpeg', .82); };
  img.onerror = () => no(new Error('Unsupported image format')); img.src = URL.createObjectURL(file);
});
const STATUS = { pending: ['warn', 'Waiting for driver'], accepted: ['ok', 'Confirmed'], rejected: ['no', 'Declined'], cancelled: ['no', 'Cancelled'], completed: ['', 'Completed'], published: ['ok', 'Published'], in_progress: ['warn', 'In progress'] };
const tag = s => `<span class="tag ${STATUS[s][0]}">${STATUS[s][1]}</span>`;

/* ---------- 1. HOME: MAPA → BÚSQUEDA → VIAJES QUE SE OFRECEN ---------- */
const LIFT = 'id,driver_id,origin_id,destination_id,departure_at,seats,status,driver:profiles!lifts_driver_id_fkey(display_name)';
async function home(root) {
  root.innerHTML = `
    <div class="stage"><section class="hero"><div id="map"></div></section>
    <form id="sf" class="search">
      <label>From<select name="o">${opts('Anywhere')}</select></label>
      <label>To<select name="d">${opts('Anywhere')}</select></label>
      <label>Date<input type="date" name="day" min="${new Date().toISOString().slice(0, 10)}"></label>
      <label>Seats<select name="n"><option>1</option><option>2</option><option>3</option><option>4</option></select></label>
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

  async function load() {
    lines.clearLayers();
    if (!user) { lst.innerHTML = '<div class="card"><b>Log in to see available rides.</b><p class="mut">For safety, only registered members can see rides.</p><a class="btn" href="#/auth">Log in or sign up</a></div>'; return; }
    lst.innerHTML = '<p class="mut">Searching…</p>';
    const f = Object.fromEntries(new FormData(sf));
    let q = supabase.from('lifts').select(LIFT).eq('status', 'published').gt('departure_at', new Date().toISOString()).order('departure_at').limit(60);
    if (f.o) q = q.eq('origin_id', f.o);
    if (f.d) q = q.eq('destination_id', f.d);
    if (f.day) { const s = new Date(f.day + 'T00:00'); q = q.gte('departure_at', s.toISOString()).lt('departure_at', new Date(+s + 864e5).toISOString()); }
    const { data, error } = await q; if (error) return fail(error);
    const ids = data.map(l => l.id), left = {};
    if (ids.length) {
      const r = await supabase.rpc('lift_seats_left', { p_lift_ids: ids });
      if (r.error) fail(r.error); else r.data.forEach(x => left[x.lift_id] = x.seats_left);
    }
    const mine = {};
    if (ids.length) (await supabase.from('bookings').select('lift_id,status').in('lift_id', ids).eq('passenger_id', user.id).in('status', ['pending', 'accepted'])).data?.forEach(b => mine[b.lift_id] = b.status);
    const rows = data.map(l => ({ ...l, n: left[l.id] ?? l.seats })).filter(l => l.n >= +f.n || l.driver_id === user.id);
    const pts = [];
    rows.forEach(l => {
      const a = loc[l.origin_id]?.pos, b = loc[l.destination_id]?.pos; if (!a || !b) return;
      L.polyline([[a.lat, a.lng], [b.lat, b.lng]], { color: '#0b6e79', weight: 3, opacity: .6, dashArray: '6 6' }).addTo(lines); pts.push([a.lat, a.lng], [b.lat, b.lng]);
    });
    if (pts.length && (f.o || f.d)) map.fitBounds(pts, { padding: [40, 40] });
    lst.innerHTML = rows.length ? rows.map(l => `
      <article class="card lift">
        <div class="row"><span class="when">${fmt(l.departure_at)}</span><span class="tag ${l.n > 0 ? 'ok' : 'no'}">${l.n > 0 ? l.n + (l.n === 1 ? ' seat left' : ' seats left') : 'Full'}</span></div>
        <div class="route">${esc(name(l.origin_id))}<i>→</i>${esc(name(l.destination_id))}</div>
        <div class="row"><span class="mut">Driver: ${esc(l.driver?.display_name)}</span>
          ${l.driver_id === user.id ? '<span class="tag">Your ride</span>' : mine[l.id] ? tag(mine[l.id]) : l.n > 0 ? `<button class="btn sm" data-book="${l.id}">Request seat</button>` : ''}</div>
      </article>`).join('') : '<div class="card"><b>No rides match those filters.</b><p class="mut">Heading that way? Offer your ride and fill your empty seats.</p><a class="btn" href="#/offer">Offer a ride</a></div>';
  }
  sf.onsubmit = e => { e.preventDefault(); load(); };
  root.onclick = async e => {
    const b = e.target.closest('[data-book]'); if (!b) return; b.disabled = true;
    const { error } = await supabase.from('bookings').insert({ lift_id: b.dataset.book });
    if (error) fail(error); else toast('Request sent. The driver needs to accept it.');
    load();
  };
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
async function vehicles(root) {
  const draw = async () => {
    const { data, error } = await supabase.from('vehicles').select('*').eq('owner_id', user.id).order('make'); if (error) return fail(error);
    root.innerHTML = `<div class="page"><h1>My vehicles</h1>
      <form id="vf" class="card stack narrow" style="margin:0 0 1rem"><h3>Add a vehicle</h3>
        <div class="grid2"><label>Make<input name="make" required list="mk" autocomplete="off" placeholder="Pick or type"></label><label>Model<input name="model" required list="md" autocomplete="off" placeholder="Pick or type"></label>
        <datalist id="mk">${Object.values(CARS).map(c => `<option value="${esc(c.make)}">`).join('')}</datalist><datalist id="md"></datalist><datalist id="cl">${Object.keys(COLOURS).filter(k => k !== 'gray').map(k => `<option value="${k[0].toUpperCase() + k.slice(1)}">`).join('')}</datalist>
        <label>Colour<input name="colour" required list="cl" autocomplete="off" placeholder="Pick or type"></label><label>Plate<input name="registration" required placeholder="ABC 123" style="text-transform:uppercase"></label></div>
        <label>Passenger seats (not counting the driver)<input type="number" name="seat_capacity" min="1" max="8" value="3" required></label>
        <label>Photo of the vehicle (passengers will see it)<input type="file" name="photo" accept="image/*"></label>
        <button class="btn">Save vehicle</button></form>
      ${data.map(v => `<article class="card lift"><div class="row"><span class="car">${thumb(v.photo_url)}<b>${esc(v.make)} ${esc(v.model)}</b></span><span class="acts"><span class="plate">${esc(v.registration)}</span>${colourChip(v.colour)}</span></div>
        <div class="row"><span class="mut">${v.seat_capacity} seats · ${v.status === 'active' ? 'Active' : 'Inactive'}</span>
        <span class="acts"><button class="btn ghost sm" data-tog="${v.id}" data-st="${v.status}">${v.status === 'active' ? 'Deactivate' : 'Activate'}</button><button class="btn bad sm" data-del="${v.id}">Delete</button></span></div></article>`).join('') || '<p class="mut">You have not added a vehicle yet.</p>'}</div>`;
    const fill = () => { $('#md').innerHTML = (CARS[$('#vf').make.value.trim().toLowerCase()]?.models ?? []).map(m => `<option value="${esc(m)}">`).join(''); };
    $('#vf').make.oninput = fill;
    $('#vf').onsubmit = async e => {
      e.preventDefault(); const { photo, ...f } = Object.fromEntries(new FormData(e.target)), btn = e.target.querySelector('button'); btn.disabled = true;
      try {
        let photo_url = null;
        if (photo?.size) {
          const path = `${user.id}/${crypto.randomUUID()}.jpg`, bucket = supabase.storage.from('vehicle-photos');
          const up = await bucket.upload(path, await shrink(photo), { contentType: 'image/jpeg' }); if (up.error) throw up.error;
          photo_url = bucket.getPublicUrl(path).data.publicUrl;
        }
        const { error } = await supabase.from('vehicles').insert({ ...f, photo_url, registration: f.registration.trim().toUpperCase(), seat_capacity: +f.seat_capacity });
        if (error) throw error; toast('Vehicle saved'); draw();
      } catch (err) { fail(err); btn.disabled = false; }
    };
  };
  root.onclick = async e => {
    const t = e.target.closest('[data-tog]'), d = e.target.closest('[data-del]'); let r;
    if (t) r = await supabase.from('vehicles').update({ status: t.dataset.st === 'active' ? 'inactive' : 'active' }).eq('id', t.dataset.tog);
    else if (d && confirm('Delete this vehicle?')) r = await supabase.from('vehicles').delete().eq('id', d.dataset.del);
    else return;
    if (r.error) fail(r.error); draw();
  };
  draw();
}

/* ---------- 4. OFRECER VIAJE ---------- */
async function offer(root) {
  const { data: vs, error } = await supabase.from('vehicles').select('id,make,model,colour,seat_capacity').eq('owner_id', user.id).eq('status', 'active'); if (error) return fail(error);
  if (!vs.length) { root.innerHTML = '<div class="card narrow"><h2>Add a vehicle first</h2><p class="mut">Rides are offered with one of your vehicles.</p><a class="btn" href="#/vehicles">Add a vehicle</a></div>'; return; }
  const minDt = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4 + 36e5).toISOString().slice(0, 16);
  root.innerHTML = `<div class="page"><h1>Offer a ride</h1><form id="of" class="card stack narrow" style="margin:0">
    <label>Vehicle<select name="vehicle_id">${vs.map(v => `<option value="${v.id}" data-cap="${v.seat_capacity}">${esc(v.colour)} ${esc(v.make)} ${esc(v.model)}</option>`).join('')}</select></label>
    <div class="grid2"><label>From<select name="origin_id" required>${opts('Choose…')}</select></label><label>To<select name="destination_id" required>${opts('Choose…')}</select></label></div>
    <div class="grid2"><label>Date<input type="date" name="day" min="${ymd(new Date())}" required></label><label>Time<input type="time" name="time" step="300" required></label></div>
    <div class="acts"><button type="button" class="btn ghost sm" data-d="0">Today</button><button type="button" class="btn ghost sm" data-d="1">Tomorrow</button></div>
    <label>Seats you offer<input type="number" name="seats" min="1" value="1" required></label>
    <label>Meeting point (tap the map to place it)<div id="pm" class="mini"></div></label>
    <label>Meeting point name<input name="label" required maxlength="80" placeholder="e.g. In front of the bus stop"></label>
    <label>Notes for the passenger (optional)<textarea name="pickup_note" rows="2" maxlength="300"></textarea></label>
    <p class="mut">Only passengers with a confirmed booking can see the meeting point and your vehicle.</p>
    <button class="btn">Publish ride</button></form></div>`;
  const f = $('#of'), map = baseMap('pm'); let pin = null;
  const cap = () => { f.seats.max = f.vehicle_id.selectedOptions[0].dataset.cap; if (+f.seats.value > +f.seats.max) f.seats.value = f.seats.max; }; cap(); f.vehicle_id.onchange = cap;
  f.origin_id.onchange = () => { const p = loc[f.origin_id.value]?.pos; if (p) map.setView([p.lat, p.lng], 14); };
  map.on('click', e => { pin ? pin.setLatLng(e.latlng) : pin = L.marker(e.latlng).addTo(map); });
  f.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { f.day.value = ymd(new Date(Date.now() + b.dataset.d * 864e5)); });
  setTimeout(() => map.invalidateSize(), 50);
  f.onsubmit = async e => {
    e.preventDefault(); const v = Object.fromEntries(new FormData(f)), btn = f.querySelector('button'); 
    if (v.origin_id === v.destination_id) return toast('Origin and destination must be different.');
    if (!pin) return toast('Place the meeting point on the map.');
    const when = new Date(v.day + 'T' + v.time); if (!(when > new Date())) return toast('Pick a date and time in the future.');
    btn.disabled = true;
    const mp = await supabase.from('meeting_points').insert({ location_id: v.origin_id, label: v.label, pickup_note: v.pickup_note || null, coordinates: ewkt({ lat: pin.getLatLng().lat, lng: pin.getLatLng().lng }) }).select('id').single();
    if (mp.error) { btn.disabled = false; return fail(mp.error); }
    const r = await supabase.from('lifts').insert({ vehicle_id: v.vehicle_id, origin_id: v.origin_id, destination_id: v.destination_id, departure_at: when.toISOString(), seats: +v.seats, meeting_point_id: mp.data.id });
    btn.disabled = false;
    if (r.error) return fail(r.error);
    toast('Ride published'); location.hash = '#/trips';
  };
  return () => map.remove();
}

/* ---------- 5. MIS VIAJES (pasajero + conductor) ---------- */
async function trips(root) {
  const draw = async () => {
    const [b, l] = await Promise.all([
      supabase.from('bookings').select('id,status,lift:lifts(id,origin_id,destination_id,departure_at,status,driver:profiles!lifts_driver_id_fkey(display_name),vehicle:vehicles(make,model,colour,registration,photo_url),meeting_point:meeting_points(label,pickup_note,coordinates))').eq('passenger_id', user.id).order('requested_at', { ascending: false }),
      supabase.from('lifts').select('id,origin_id,destination_id,departure_at,seats,status,bookings(id,status,passenger:profiles!bookings_passenger_id_fkey(display_name))').eq('driver_id', user.id).order('departure_at', { ascending: false })]);
    if (b.error || l.error) return fail(b.error || l.error);
    root.innerHTML = `<div class="page"><h1>My rides</h1>
      <h2>Rides I offer</h2>${l.data.map(x => {
        const taken = x.bookings.filter(k => k.status === 'accepted' || k.status === 'completed').length;
        return `<article class="card lift"><div class="row"><span class="when">${fmt(x.departure_at)}</span>${tag(x.status)}</div>
        <div class="route">${esc(name(x.origin_id))}<i>→</i>${esc(name(x.destination_id))}</div><div class="mut">${taken} of ${x.seats} seats taken</div>
        ${x.bookings.filter(k => k.status !== 'cancelled').map(k => `<div class="row"><span>${esc(k.passenger?.display_name)} ${tag(k.status)}</span><span class="acts">
          ${k.status === 'pending' && x.status === 'published' ? `<button class="btn sm" data-bk="${k.id}" data-s="accepted">Accept</button><button class="btn bad sm" data-bk="${k.id}" data-s="rejected">Decline</button>` : ''}</span></div>`).join('')}
        ${x.status === 'published' ? `<div><button class="btn bad sm" data-cl="${x.id}">Cancel ride</button></div>` : ''}</article>`;
      }).join('') || '<p class="mut">You have not offered any rides yet. <a href="#/offer">Offer one</a></p>'}
      <h2 style="margin-top:1.5rem">Rides I booked</h2>${b.data.map(x => {
        const v = x.lift, p = parsePoint(v.meeting_point?.coordinates);
        return `<article class="card lift"><div class="row"><span class="when">${fmt(v.departure_at)}</span>${tag(x.status)}</div>
        <div class="route">${esc(name(v.origin_id))}<i>→</i>${esc(name(v.destination_id))}</div><div class="mut">Driver: ${esc(v.driver?.display_name)}</div>
        ${x.status === 'accepted' && v.vehicle ? `<div class="car">${thumb(v.vehicle.photo_url)}<span><b>${esc(v.vehicle.make)} ${esc(v.vehicle.model)}</b><br><span class="plate">${esc(v.vehicle.registration)}</span> ${colourChip(v.vehicle.colour)}</span></div>` : ''}
        ${x.status === 'accepted' && v.meeting_point ? `<div>📍 ${esc(v.meeting_point.label)}${v.meeting_point.pickup_note ? ' — ' + esc(v.meeting_point.pickup_note) : ''}${p ? ` · <a target="_blank" rel="noopener" href="https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=17/${p.lat}/${p.lng}">View on map</a>` : ''}</div>` : ''}
        ${['pending', 'accepted'].includes(x.status) && v.status === 'published' ? `<div><button class="btn bad sm" data-bk="${x.id}" data-s="cancelled">Cancel booking</button></div>` : ''}</article>`;
      }).join('') || '<p class="mut">You have no bookings. <a href="#/">Find a ride</a></p>'}</div>`;
  };
  root.onclick = async e => {
    const k = e.target.closest('[data-bk]'), c = e.target.closest('[data-cl]'); let r;
    if (k && (k.dataset.s === 'accepted' || k.dataset.s === 'rejected' || confirm('Cancel this booking?'))) r = await supabase.from('bookings').update({ status: k.dataset.s }).eq('id', k.dataset.bk);
    else if (c && confirm('Cancel this ride? Its bookings will be cancelled too.')) r = await supabase.from('lifts').update({ status: 'cancelled' }).eq('id', c.dataset.cl);
    else return;
    if (r.error) fail(r.error); else toast('Done');
    draw();
  };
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
async function route() {
  cleanup?.(); cleanup = null; app.onclick = null;
  const k = location.hash.replace(/^#\/?/, '');
  if (priv.has(k) && !user) { location.hash = '#/auth'; return; }
  nav(); app.innerHTML = '<p class="pad mut">Loading…</p>';
  try { cleanup = await (routes[k] ?? home)(app); } catch (e) { fail(e); }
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
