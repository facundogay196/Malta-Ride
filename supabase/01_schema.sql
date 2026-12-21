-- =====================================================================
--  Esquema de la app de lifts para Supabase (pegar en SQL Editor y Run)
--  Pensado para un proyecto SIN estas tablas. Todo va en una transacción:
--  si algo falla, no se aplica nada.
-- =====================================================================
begin;

create extension if not exists postgis with schema extensions;

-- Funciones internas (no expuestas por la API)
create schema if not exists private;

-- ---------------------------------------------------------------------
-- 1. Tipos
-- ---------------------------------------------------------------------
create type public.profile_status  as enum ('active', 'suspended', 'deleted');
create type public.vehicle_status  as enum ('active', 'inactive');
create type public.lift_status     as enum ('published', 'in_progress', 'completed', 'cancelled');
create type public.booking_status  as enum ('pending', 'accepted', 'rejected', 'cancelled', 'completed');
create type public.trip_event_type as enum ('trip_started', 'driver_arrived', 'passenger_picked_up',
                                            'passenger_dropped_off', 'no_show', 'trip_completed', 'trip_cancelled');
create type public.rating_role     as enum ('driver', 'passenger');  -- rol de la persona calificada
create type public.report_status   as enum ('open', 'in_review', 'resolved', 'dismissed');

-- ---------------------------------------------------------------------
-- 2. Tablas
-- ---------------------------------------------------------------------
create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  display_name  text not null check (char_length(display_name) between 1 and 80),
  photo_url     text,
  introduction  text check (char_length(introduction) <= 500),
  status        public.profile_status not null default 'active',
  created_at    timestamptz not null default now()
);

create table public.vehicles (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  make           text not null,
  model          text not null,
  colour         text not null,
  registration   text not null,
  seat_capacity  smallint not null check (seat_capacity between 1 and 8),  -- asientos para pasajeros
  status         public.vehicle_status not null default 'active',
  unique (id, owner_id)
);

create table public.locations (
  id               uuid primary key default gen_random_uuid(),
  locality_name    text not null,
  alternate_names  text[] not null default '{}',
  postal_code      text,
  coordinates      geography(Point, 4326) not null
);

create table public.meeting_points (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id),
  label        text not null,
  coordinates  geography(Point, 4326) not null,
  pickup_note  text,
  created_by   uuid not null default auth.uid() references public.profiles (id),  -- agregado para RLS
  unique (id, created_by)
);

create table public.lifts (
  id                uuid primary key default gen_random_uuid(),
  driver_id         uuid not null default auth.uid() references public.profiles (id),
  vehicle_id        uuid not null,
  origin_id         uuid not null references public.locations (id),
  destination_id    uuid not null references public.locations (id),
  departure_at      timestamptz not null,
  seats             smallint not null check (seats > 0),
  status            public.lift_status not null default 'published',
  meeting_point_id  uuid not null,
  check (origin_id <> destination_id),
  -- el vehículo y el punto de encuentro tienen que ser del conductor
  foreign key (vehicle_id, driver_id)       references public.vehicles (id, owner_id),
  foreign key (meeting_point_id, driver_id) references public.meeting_points (id, created_by)
);

create table public.bookings (
  id            uuid primary key default gen_random_uuid(),
  lift_id       uuid not null references public.lifts (id),
  passenger_id  uuid not null default auth.uid() references public.profiles (id),
  status        public.booking_status not null default 'pending',
  requested_at  timestamptz not null default now(),
  accepted_at   timestamptz,
  cancelled_at  timestamptz,
  unique (id, lift_id)
);

create table public.trip_events (
  id          bigint generated always as identity primary key,  -- garantiza el orden
  lift_id     uuid not null references public.lifts (id),
  booking_id  uuid,
  actor_id    uuid not null default auth.uid() references public.profiles (id),
  event_type  public.trip_event_type not null,
  event_at    timestamptz not null default now(),
  foreign key (booking_id, lift_id) references public.bookings (id, lift_id)
);

create table public.vehicle_locations (
  id           bigint generated always as identity primary key,
  lift_id      uuid not null references public.lifts (id) on delete cascade,
  coordinates  geography(Point, 4326) not null,
  recorded_at  timestamptz not null default now()
);

create table public.ratings (
  id                uuid primary key default gen_random_uuid(),
  booking_id        uuid not null references public.bookings (id),
  reviewer_id       uuid not null default auth.uid() references public.profiles (id),
  reviewed_user_id  uuid not null references public.profiles (id),
  role              public.rating_role not null,
  stars             smallint not null check (stars between 1 and 5),
  comment           text check (char_length(comment) <= 1000),
  unique (booking_id, reviewer_id),
  check (reviewer_id <> reviewed_user_id)
);

create table public.messages (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid not null references public.bookings (id) on delete cascade,
  sender_id   uuid not null default auth.uid() references public.profiles (id),
  body        text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at  timestamptz not null default now()
);

create table public.notifications (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (id) on delete cascade,
  type          text not null,
  reference_id  uuid,
  read_at       timestamptz,
  created_at    timestamptz not null default now()  -- agregado para ordenar
);

create table public.reports (
  id           uuid primary key default gen_random_uuid(),
  reporter_id  uuid not null default auth.uid() references public.profiles (id),
  booking_id   uuid not null references public.bookings (id),
  type         text not null,
  description  text not null check (char_length(description) <= 4000),
  status       public.report_status not null default 'open'
);

create table public.audit_logs (
  id           bigint generated always as identity primary key,
  actor_id     uuid,          -- sin FK: el log sobrevive al usuario
  action       text not null,
  resource_id  text,
  "timestamp"  timestamptz not null default now(),
  metadata     jsonb not null default '{}'
);

-- ---------------------------------------------------------------------
-- 3. Índices
-- ---------------------------------------------------------------------
create unique index vehicles_registration_uidx on public.vehicles (upper(replace(registration, ' ', '')));
create index vehicles_owner_idx            on public.vehicles (owner_id);

create index locations_coordinates_gix     on public.locations using gist (coordinates);
create index locations_name_idx            on public.locations (lower(locality_name));
create index locations_alt_names_gin       on public.locations using gin (alternate_names);
create index locations_postal_code_idx     on public.locations (postal_code);

create index meeting_points_location_idx   on public.meeting_points (location_id);
create index meeting_points_creator_idx    on public.meeting_points (created_by);
create index meeting_points_coords_gix     on public.meeting_points using gist (coordinates);

create index lifts_departure_idx           on public.lifts (departure_at);
create index lifts_search_idx              on public.lifts (origin_id, destination_id, departure_at)
  where status = 'published';
create index lifts_destination_idx         on public.lifts (destination_id);
create index lifts_driver_idx              on public.lifts (driver_id);
create index lifts_vehicle_idx             on public.lifts (vehicle_id);
create index lifts_meeting_point_idx       on public.lifts (meeting_point_id);

-- una sola reserva activa por pasajero y viaje (puede volver a pedir si canceló)
create unique index bookings_one_active_uidx on public.bookings (lift_id, passenger_id)
  where status in ('pending', 'accepted', 'completed');
create index bookings_lift_status_idx      on public.bookings (lift_id, status);
create index bookings_passenger_idx        on public.bookings (passenger_id);
create index bookings_status_idx           on public.bookings (status);

create index trip_events_lift_idx          on public.trip_events (lift_id, event_at, id);
create index trip_events_booking_idx       on public.trip_events (booking_id);
create index vehicle_locations_lift_idx    on public.vehicle_locations (lift_id, recorded_at desc);
create index vehicle_locations_gix         on public.vehicle_locations using gist (coordinates);
create index ratings_reviewed_idx          on public.ratings (reviewed_user_id);
create index messages_booking_idx          on public.messages (booking_id, created_at);
create index notifications_user_idx        on public.notifications (user_id, created_at desc);
create index reports_reporter_idx          on public.reports (reporter_id);
create index reports_booking_idx           on public.reports (booking_id);
create index audit_logs_resource_idx       on public.audit_logs (resource_id, "timestamp");

-- ---------------------------------------------------------------------
-- 4. Triggers (reglas de negocio)
-- ---------------------------------------------------------------------

-- Crea el perfil cuando alguien se registra
create function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id,
          left(coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''),
                        nullif(new.raw_user_meta_data ->> 'full_name', ''),
                        'Usuario'), 80));
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Perfiles para usuarios que ya existían
insert into public.profiles (id, display_name)
select id, left(coalesce(nullif(raw_user_meta_data ->> 'display_name', ''),
                         nullif(raw_user_meta_data ->> 'full_name', ''), 'Usuario'), 80)
from auth.users
on conflict (id) do nothing;

-- Lifts: capacidad y cambios de estado
create function private.validate_lift()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_capacity smallint;
  v_vehicle_status public.vehicle_status;
  v_taken int;
begin
  select seat_capacity, status into v_capacity, v_vehicle_status
  from public.vehicles where id = new.vehicle_id for share;

  if new.seats > v_capacity then
    raise exception 'El viaje ofrece más asientos que la capacidad del vehículo (%)', v_capacity;
  end if;

  if tg_op = 'INSERT' then
    if auth.uid() is not null then
      if new.status <> 'published' then raise exception 'Un viaje nuevo debe estar publicado'; end if;
      if new.departure_at <= now() then raise exception 'La salida debe ser futura'; end if;
      if v_vehicle_status <> 'active' then raise exception 'El vehículo está inactivo'; end if;
    end if;
    return new;
  end if;

  select count(*) into v_taken from public.bookings
  where lift_id = new.id and status in ('accepted', 'completed');
  if new.seats < v_taken then
    raise exception 'Ya hay % reservas aceptadas', v_taken;
  end if;

  if auth.uid() is not null then
    if old.status in ('completed', 'cancelled') then
      raise exception 'El viaje ya está cerrado';
    end if;
    if new.status <> old.status and not (
         (old.status = 'published'   and new.status in ('in_progress', 'cancelled')) or
         (old.status = 'in_progress' and new.status in ('completed', 'cancelled'))) then
      raise exception 'Cambio de estado no permitido: % -> %', old.status, new.status;
    end if;
    if new.departure_at <> old.departure_at and new.departure_at <= now() then
      raise exception 'La salida debe ser futura';
    end if;
    if new.vehicle_id <> old.vehicle_id and v_vehicle_status <> 'active' then
      raise exception 'El vehículo está inactivo';
    end if;
  end if;
  return new;
end $$;

create trigger lifts_validate
  before insert or update on public.lifts
  for each row execute function private.validate_lift();

-- No permitir bajar la capacidad por debajo de viajes abiertos
create function private.validate_vehicle_capacity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.lifts
             where vehicle_id = new.id and status in ('published', 'in_progress')
               and seats > new.seat_capacity) then
    raise exception 'Hay viajes abiertos que ofrecen más asientos';
  end if;
  return new;
end $$;

create trigger vehicles_validate_capacity
  before update of seat_capacity on public.vehicles
  for each row execute function private.validate_vehicle_capacity();

-- Bookings: quién puede cambiar qué, y control de asientos
create function private.validate_booking()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_lift public.lifts%rowtype;
  v_uid uuid := auth.uid();
  v_taken int;
begin
  -- bloquea el viaje para evitar sobreventa con aceptaciones simultáneas
  select * into v_lift from public.lifts where id = new.lift_id for update;

  if new.passenger_id = v_lift.driver_id then
    raise exception 'El conductor no puede reservar su propio viaje';
  end if;

  if tg_op = 'INSERT' then
    if v_uid is not null then
      if v_lift.status <> 'published' or v_lift.departure_at <= now() then
        raise exception 'El viaje no admite reservas';
      end if;
      new.status := 'pending';
      new.requested_at := now();
      new.accepted_at := null;
      new.cancelled_at := null;
    end if;
  else
    if new.status = old.status then return new; end if;

    -- depth > 1 = cambio automático disparado por el estado del viaje
    if v_uid is not null and pg_trigger_depth() = 1 then
      if not coalesce(
           (v_uid = v_lift.driver_id and (
              (old.status = 'pending'  and new.status in ('accepted', 'rejected') and v_lift.status = 'published') or
              (old.status = 'accepted' and new.status = 'cancelled') or
              (old.status = 'accepted' and new.status = 'completed' and v_lift.status in ('in_progress', 'completed'))
           ))
           or
           (v_uid = old.passenger_id and old.status in ('pending', 'accepted') and new.status = 'cancelled'),
         false) then
        raise exception 'Cambio de estado no permitido: % -> %', old.status, new.status;
      end if;
    end if;
  end if;

  if new.status in ('accepted', 'completed') then
    select count(*) into v_taken from public.bookings
    where lift_id = new.lift_id and id <> new.id and status in ('accepted', 'completed');
    if v_taken >= v_lift.seats then
      raise exception 'No quedan asientos disponibles';
    end if;
  end if;

  if new.status = 'accepted'  then new.accepted_at  := now(); end if;
  if new.status = 'cancelled' then new.cancelled_at := now(); end if;
  return new;
end $$;

create trigger bookings_validate
  before insert or update on public.bookings
  for each row execute function private.validate_booking();

-- Al cerrar o cancelar un viaje, actualiza sus reservas
create function private.sync_bookings_with_lift()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'cancelled' then
    update public.bookings set status = 'cancelled'
    where lift_id = new.id and status in ('pending', 'accepted');
  elsif new.status = 'completed' then
    update public.bookings set status = 'completed' where lift_id = new.id and status = 'accepted';
    update public.bookings set status = 'rejected'  where lift_id = new.id and status = 'pending';
  end if;
  return null;
end $$;

create trigger lifts_sync_bookings
  after update of status on public.lifts
  for each row when (old.status is distinct from new.status)
  execute function private.sync_bookings_with_lift();

-- Ratings: solo viajes completados; calificado y rol se calculan solos
create function private.validate_rating()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_status public.booking_status;
  v_passenger uuid;
  v_driver uuid;
begin
  select b.status, b.passenger_id, l.driver_id into v_status, v_passenger, v_driver
  from public.bookings b join public.lifts l on l.id = b.lift_id
  where b.id = new.booking_id;

  if v_status is distinct from 'completed' then
    raise exception 'Solo se puede calificar una reserva completada';
  end if;

  if new.reviewer_id = v_passenger then
    new.reviewed_user_id := v_driver;
    new.role := 'driver';
  elsif new.reviewer_id = v_driver then
    new.reviewed_user_id := v_passenger;
    new.role := 'passenger';
  else
    raise exception 'No participaste en esta reserva';
  end if;
  return new;
end $$;

create trigger ratings_validate
  before insert or update on public.ratings
  for each row execute function private.validate_rating();

-- ---------------------------------------------------------------------
-- 5. Funciones auxiliares para RLS (evitan recursión entre políticas)
-- ---------------------------------------------------------------------
create function private.is_active_user()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'active');
$$;

create function private.is_lift_driver(p_lift uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lifts where id = p_lift and driver_id = auth.uid());
$$;

create function private.has_booking(p_lift uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.bookings where lift_id = p_lift and passenger_id = auth.uid());
$$;

create function private.is_confirmed_passenger(p_lift uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.bookings
                 where lift_id = p_lift and passenger_id = auth.uid()
                   and status in ('accepted', 'completed'));
$$;

create function private.is_booking_participant(p_booking uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.bookings b join public.lifts l on l.id = b.lift_id
                 where b.id = p_booking and auth.uid() in (b.passenger_id, l.driver_id));
$$;

create function private.lift_in_progress(p_lift uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lifts where id = p_lift and status = 'in_progress');
$$;

create function private.can_see_meeting_point(p_point uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lifts l join public.bookings b on b.lift_id = l.id
                 where l.meeting_point_id = p_point and b.passenger_id = auth.uid()
                   and b.status in ('accepted', 'completed'));
$$;

create function private.can_see_vehicle(p_vehicle uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lifts l join public.bookings b on b.lift_id = l.id
                 where l.vehicle_id = p_vehicle and b.passenger_id = auth.uid()
                   and b.status in ('accepted', 'completed'));
$$;

revoke all on all functions in schema private from public;
grant usage on schema private to authenticated, service_role;
grant execute on all functions in schema private to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6. Row Level Security
-- ---------------------------------------------------------------------
alter table public.profiles          enable row level security;
alter table public.vehicles          enable row level security;
alter table public.locations         enable row level security;
alter table public.meeting_points    enable row level security;
alter table public.lifts             enable row level security;
alter table public.bookings          enable row level security;
alter table public.trip_events       enable row level security;
alter table public.vehicle_locations enable row level security;
alter table public.ratings           enable row level security;
alter table public.messages          enable row level security;
alter table public.notifications     enable row level security;
alter table public.reports           enable row level security;
alter table public.audit_logs        enable row level security;  -- sin políticas: solo backend

-- profiles
create policy "profiles_select" on public.profiles for select to authenticated using (true);
create policy "profiles_update" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- vehicles
create policy "vehicles_select" on public.vehicles for select to authenticated
  using (owner_id = (select auth.uid()) or private.can_see_vehicle(id));
create policy "vehicles_insert" on public.vehicles for insert to authenticated
  with check (owner_id = (select auth.uid()) and private.is_active_user());
create policy "vehicles_update" on public.vehicles for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "vehicles_delete" on public.vehicles for delete to authenticated
  using (owner_id = (select auth.uid()));

-- locations (catálogo público de solo lectura)
create policy "locations_select" on public.locations for select to anon, authenticated using (true);

-- meeting_points (privados)
create policy "meeting_points_select" on public.meeting_points for select to authenticated
  using (created_by = (select auth.uid()) or private.can_see_meeting_point(id));
create policy "meeting_points_insert" on public.meeting_points for insert to authenticated
  with check (created_by = (select auth.uid()) and private.is_active_user());
create policy "meeting_points_update" on public.meeting_points for update to authenticated
  using (created_by = (select auth.uid())) with check (created_by = (select auth.uid()));
create policy "meeting_points_delete" on public.meeting_points for delete to authenticated
  using (created_by = (select auth.uid()));

-- lifts
create policy "lifts_select" on public.lifts for select to authenticated
  using (status = 'published' or driver_id = (select auth.uid()) or private.has_booking(id));
create policy "lifts_insert" on public.lifts for insert to authenticated
  with check (driver_id = (select auth.uid()) and private.is_active_user());
create policy "lifts_update" on public.lifts for update to authenticated
  using (driver_id = (select auth.uid())) with check (driver_id = (select auth.uid()));

-- bookings
create policy "bookings_select" on public.bookings for select to authenticated
  using (passenger_id = (select auth.uid()) or private.is_lift_driver(lift_id));
create policy "bookings_insert" on public.bookings for insert to authenticated
  with check (passenger_id = (select auth.uid()) and private.is_active_user());
create policy "bookings_update" on public.bookings for update to authenticated
  using (passenger_id = (select auth.uid()) or private.is_lift_driver(lift_id))
  with check (passenger_id = (select auth.uid()) or private.is_lift_driver(lift_id));

-- trip_events (historial: no se edita ni se borra)
create policy "trip_events_select" on public.trip_events for select to authenticated
  using (private.is_lift_driver(lift_id)
         or (private.is_confirmed_passenger(lift_id)
             and (booking_id is null or private.is_booking_participant(booking_id))));
create policy "trip_events_insert" on public.trip_events for insert to authenticated
  with check (actor_id = (select auth.uid())
              and (private.is_lift_driver(lift_id)
                   or (private.is_confirmed_passenger(lift_id)
                       and booking_id is not null and private.is_booking_participant(booking_id))));

-- vehicle_locations (solo participantes de un viaje en curso)
create policy "vehicle_locations_select" on public.vehicle_locations for select to authenticated
  using (private.lift_in_progress(lift_id)
         and (private.is_lift_driver(lift_id) or private.is_confirmed_passenger(lift_id)));
create policy "vehicle_locations_insert" on public.vehicle_locations for insert to authenticated
  with check (private.lift_in_progress(lift_id) and private.is_lift_driver(lift_id));

-- ratings
create policy "ratings_select" on public.ratings for select to authenticated using (true);
create policy "ratings_insert" on public.ratings for insert to authenticated
  with check (reviewer_id = (select auth.uid()));

-- messages
create policy "messages_select" on public.messages for select to authenticated
  using (private.is_booking_participant(booking_id));
create policy "messages_insert" on public.messages for insert to authenticated
  with check (sender_id = (select auth.uid())
              and private.is_booking_participant(booking_id)
              and exists (select 1 from public.bookings b
                          where b.id = booking_id and b.status in ('pending', 'accepted', 'completed')));

-- notifications (las crea el backend)
create policy "notifications_select" on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy "notifications_update" on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- reports
create policy "reports_select" on public.reports for select to authenticated
  using (reporter_id = (select auth.uid()));
create policy "reports_insert" on public.reports for insert to authenticated
  with check (reporter_id = (select auth.uid()) and private.is_booking_participant(booking_id));

-- ---------------------------------------------------------------------
-- 7. Permisos para la Data API (supabase-js). RLS filtra las filas;
--    los GRANT por columna limitan qué campos puede escribir el cliente.
-- ---------------------------------------------------------------------
revoke all on
  public.profiles, public.vehicles, public.locations, public.meeting_points, public.lifts,
  public.bookings, public.trip_events, public.vehicle_locations, public.ratings,
  public.messages, public.notifications, public.reports, public.audit_logs
from anon, authenticated;

grant select on public.locations to anon, authenticated;

grant select on
  public.profiles, public.vehicles, public.meeting_points, public.lifts, public.bookings,
  public.trip_events, public.vehicle_locations, public.ratings, public.messages,
  public.notifications, public.reports
to authenticated;

grant update (display_name, photo_url, introduction) on public.profiles to authenticated;

grant insert (owner_id, make, model, colour, registration, seat_capacity, status),
      update (make, model, colour, registration, seat_capacity, status),
      delete
  on public.vehicles to authenticated;

grant insert (location_id, label, coordinates, pickup_note, created_by),
      update (location_id, label, coordinates, pickup_note),
      delete
  on public.meeting_points to authenticated;

grant insert (driver_id, vehicle_id, origin_id, destination_id, departure_at, seats, meeting_point_id),
      update (vehicle_id, departure_at, seats, status, meeting_point_id)
  on public.lifts to authenticated;

grant insert (lift_id, passenger_id), update (status) on public.bookings to authenticated;
grant insert (lift_id, booking_id, actor_id, event_type) on public.trip_events to authenticated;
grant insert (lift_id, coordinates) on public.vehicle_locations to authenticated;
grant insert (booking_id, reviewer_id, stars, comment) on public.ratings to authenticated;
grant insert (booking_id, sender_id, body) on public.messages to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant insert (reporter_id, booking_id, type, description) on public.reports to authenticated;

grant all on
  public.profiles, public.vehicles, public.locations, public.meeting_points, public.lifts,
  public.bookings, public.trip_events, public.vehicle_locations, public.ratings,
  public.messages, public.notifications, public.reports
to service_role;

revoke all on public.audit_logs from service_role;
grant select, insert on public.audit_logs to service_role;

commit;

-- Ejemplo para cargar una localidad (ojo: st_makepoint es LONGITUD, LATITUD)
-- insert into public.locations (locality_name, postal_code, coordinates)
-- values ('Valletta', 'VLT', st_setsrid(st_makepoint(14.5146, 35.8989), 4326));
