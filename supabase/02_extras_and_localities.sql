-- Run AFTER 01_schema.sql (SQL Editor → Run). Safe to run more than once.

-- 1) Seats left per ride. A passenger cannot read other people's bookings (RLS),
--    so the count is exposed in a controlled way: only published rides or your own.
create or replace function public.lift_seats_left(p_lift_ids uuid[])
returns table (lift_id uuid, seats_left int)
language sql stable security definer set search_path = '' as $$
  select l.id,
         greatest(l.seats - count(b.id) filter (where b.status in ('accepted', 'completed')), 0)::int
  from public.lifts l
  left join public.bookings b on b.lift_id = l.id
  where l.id = any (p_lift_ids)
    and (l.status = 'published' or l.driver_id = auth.uid() or private.has_booking(l.id))
  group by l.id, l.seats;
$$;
revoke all on function public.lift_seats_left(uuid[]) from public, anon;
grant execute on function public.lift_seats_left(uuid[]) to authenticated;

-- 2) Localities (APPROXIMATE centroids: adjust if needed). Idempotent: skips names that already exist.
insert into public.locations (locality_name, alternate_names, coordinates)
select v.n, v.alt, st_setsrid(st_makepoint(v.lng, v.lat), 4326)::geography
from (values
  ('Valletta', array['Il-Belt']::text[], 14.5146, 35.8989), ('Sliema', array[]::text[], 14.5039, 35.9117),
  ('St. Julian''s', array['San Ġiljan']::text[], 14.4892, 35.9189), ('Gżira', array['Gzira']::text[], 14.4953, 35.9058),
  ('Msida', array[]::text[], 14.4889, 35.8967), ('Birkirkara', array['B''Kara']::text[], 14.4611, 35.8972),
  ('Mosta', array[]::text[], 14.4256, 35.9097), ('Naxxar', array[]::text[], 14.4431, 35.9139),
  ('San Pawl il-Baħar', array['St. Paul''s Bay', 'Bugibba', 'Qawra']::text[], 14.3994, 35.9486),
  ('Mellieħa', array['Mellieha']::text[], 14.3622, 35.9567), ('Mġarr', array['Mgarr']::text[], 14.3669, 35.9189),
  ('Rabat', array[]::text[], 14.4000, 35.8811), ('Mdina', array[]::text[], 14.4031, 35.8869),
  ('Attard', array[]::text[], 14.4425, 35.8897), ('Balzan', array[]::text[], 14.4533, 35.8956),
  ('Ħamrun', array['Hamrun']::text[], 14.4872, 35.8858), ('Qormi', array[]::text[], 14.4694, 35.8761),
  ('Żebbuġ (Malta)', array['Zebbug']::text[], 14.4408, 35.8719), ('Siġġiewi', array['Siggiewi']::text[], 14.4367, 35.8561),
  ('Dingli', array[]::text[], 14.3817, 35.8636), ('Luqa', array[]::text[], 14.4894, 35.8589),
  ('Żurrieq', array['Zurrieq']::text[], 14.4742, 35.8333), ('Birżebbuġa', array['Birzebbuga']::text[], 14.5258, 35.8253),
  ('Marsaskala', array[]::text[], 14.5667, 35.8631), ('Marsaxlokk', array[]::text[], 14.5436, 35.8419),
  ('Żejtun', array['Zejtun']::text[], 14.5336, 35.8556), ('Żabbar', array['Zabbar']::text[], 14.5353, 35.8731),
  ('Paola', array['Raħal Ġdid']::text[], 14.5086, 35.8731), ('Fgura', array[]::text[], 14.5236, 35.8725),
  ('Birgu', array['Vittoriosa']::text[], 14.5222, 35.8872), ('Bormla', array['Cospicua']::text[], 14.5208, 35.8800),
  ('San Ġwann', array['San Gwann']::text[], 14.4772, 35.9044), ('Swieqi', array[]::text[], 14.4753, 35.9231),
  ('Floriana', array[]::text[], 14.5019, 35.8958), ('Marsa', array[]::text[], 14.4989, 35.8828),
  -- Key places
  ('Malta International Airport', array['MLA', 'Luqa Airport']::text[], 14.4775, 35.8575),
  ('Mater Dei Hospital', array['Mater Dei', 'Hospital']::text[], 14.4756, 35.9008),
  ('University of Malta', array['UoM', 'Uni']::text[], 14.4847, 35.9019),
  ('Ċirkewwa (Gozo ferry)', array['Cirkewwa']::text[], 14.3294, 35.9875),
  -- Gozo
  ('Victoria (Rabat, Gozo)', array['Rabat Gozo']::text[], 14.2397, 36.0444), ('Mġarr (Gozo harbour)', array['Mgarr Gozo']::text[], 14.2994, 36.0253),
  ('Għajnsielem', array[]::text[], 14.2819, 36.0267), ('Nadur', array[]::text[], 14.2939, 36.0386),
  ('Qala', array[]::text[], 14.3169, 36.0364), ('Xagħra', array['Xaghra']::text[], 14.2653, 36.0506),
  ('Xewkija', array[]::text[], 14.2597, 36.0272), ('Sannat', array[]::text[], 14.2442, 36.0233),
  ('Żebbuġ (Gozo)', array['Marsalforn']::text[], 14.2617, 36.0717), ('Għarb', array['Gharb']::text[], 14.2058, 36.0714),
  ('Munxar', array['Xlendi']::text[], 14.2306, 36.0269)
) as v(n, alt, lng, lat)
where not exists (select 1 from public.locations l where lower(l.locality_name) = lower(v.n));
