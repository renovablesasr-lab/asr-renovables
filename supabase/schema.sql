-- ASR Renovables: base de datos del sitio y del panel de administración.
-- El sitio (visitantes, sin sesión) solo puede INSERTAR contactos, reseñas, visitas y clics,
-- y LEER las reseñas aprobadas. Todo lo demás lo ve y lo cambia solo un admin (tabla admins).

create extension if not exists pgcrypto;

-- ---------- administradores ----------
create table if not exists public.admins (
  email text primary key,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where lower(email) = lower(auth.jwt() ->> 'email'));
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

create policy "admins se ven a sí mismos" on public.admins for select to authenticated using (public.is_admin());

-- ---------- contactos / posibles clientes ----------
create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  nombre text not null check (char_length(nombre) between 1 and 120),
  telefono text not null check (char_length(telefono) between 7 and 30),
  tipo text check (char_length(tipo) <= 40),
  servicio text check (char_length(servicio) <= 200),
  mensaje text check (char_length(mensaje) <= 2000),
  canal text not null default 'formulario' check (canal in ('formulario', 'whatsapp', 'manual')),
  origen text check (char_length(origen) <= 300),          -- de dónde llegó (google, facebook, directo…)
  vid text check (char_length(vid) <= 64),                 -- visitante anónimo
  estado text not null default 'nuevo' check (estado in ('nuevo', 'contactado', 'cotizado', 'ganado', 'perdido')),
  monto numeric(12, 2),                                    -- valor de la venta si se gana
  notas text check (char_length(notas) <= 4000),
  updated_at timestamptz not null default now()
);
create index if not exists leads_created_idx on public.leads (created_at desc);
alter table public.leads enable row level security;
create policy "sitio registra contactos" on public.leads for insert to anon, authenticated
  with check (estado = 'nuevo' and notas is null and monto is null and canal in ('formulario', 'whatsapp'));
create policy "admin ve contactos" on public.leads for select to authenticated using (public.is_admin());
create policy "admin cambia contactos" on public.leads for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin borra contactos" on public.leads for delete to authenticated using (public.is_admin());
create policy "admin agrega contactos" on public.leads for insert to authenticated with check (public.is_admin());

-- ---------- reseñas ----------
create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  nombre text not null check (char_length(nombre) between 1 and 80),
  estrellas smallint not null default 5 check (estrellas between 1 and 5),
  sistema text check (char_length(sistema) <= 80),
  texto text not null check (char_length(texto) between 10 and 600),
  autoriza boolean not null default false,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'aprobada', 'rechazada')),
  destacada boolean not null default false,
  aprobada_at timestamptz,
  vid text check (char_length(vid) <= 64)
);
create index if not exists reviews_estado_idx on public.reviews (estado, created_at desc);
alter table public.reviews enable row level security;
create policy "sitio envía reseñas" on public.reviews for insert to anon, authenticated
  with check (estado = 'pendiente' and autoriza = true and destacada = false and aprobada_at is null);
create policy "todos leen aprobadas" on public.reviews for select to anon, authenticated using (estado = 'aprobada' or public.is_admin());
create policy "admin modera reseñas" on public.reviews for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin borra reseñas" on public.reviews for delete to authenticated using (public.is_admin());
-- el público solo puede leer columnas sin datos internos
revoke select on public.reviews from anon;
grant select (id, nombre, estrellas, sistema, texto, destacada, aprobada_at) on public.reviews to anon;

-- ---------- visitas y clics ----------
create table if not exists public.visits (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  vid text not null check (char_length(vid) <= 64),
  path text check (char_length(path) <= 300),
  referrer text check (char_length(referrer) <= 500),
  fuente text check (char_length(fuente) <= 100),          -- google, facebook, whatsapp, directo…
  utm_campaign text check (char_length(utm_campaign) <= 100),
  dispositivo text check (dispositivo in ('movil', 'escritorio', 'tablet'))
);
create index if not exists visits_created_idx on public.visits (created_at desc);
alter table public.visits enable row level security;
create policy "sitio registra visitas" on public.visits for insert to anon, authenticated with check (true);
create policy "admin ve visitas" on public.visits for select to authenticated using (public.is_admin());

create table if not exists public.events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  vid text check (char_length(vid) <= 64),
  tipo text not null check (tipo in ('whatsapp', 'llamada', 'correo', 'cotizacion', 'resena', 'calculadora')),
  detalle text check (char_length(detalle) <= 200)
);
create index if not exists events_created_idx on public.events (created_at desc);
alter table public.events enable row level security;
create policy "sitio registra clics" on public.events for insert to anon, authenticated with check (true);
create policy "admin ve clics" on public.events for select to authenticated using (public.is_admin());

-- ---------- triggers ----------
create or replace function public.touch_updated() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger leads_touch before update on public.leads for each row execute function public.touch_updated();

create or replace function public.review_approved_at() returns trigger language plpgsql as $$
begin
  if new.estado = 'aprobada' and (tg_op = 'INSERT' or old.estado is distinct from 'aprobada') then new.aprobada_at = now(); end if;
  if new.estado <> 'aprobada' then new.aprobada_at = null; end if;
  return new;
end $$;
create trigger reviews_approved before insert or update on public.reviews for each row execute function public.review_approved_at();

-- ---------- resumen para el panel ----------
create or replace function public.admin_stats(dias int default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  desde timestamptz := date_trunc('day', now() at time zone 'America/Ciudad_Juarez') at time zone 'America/Ciudad_Juarez' - make_interval(days => greatest(dias, 1) - 1);
  r jsonb;
begin
  if not public.is_admin() then raise exception 'no autorizado'; end if;
  select jsonb_build_object(
    'visitas', (select count(*) from visits where created_at >= desde),
    'visitantes', (select count(distinct vid) from visits where created_at >= desde),
    'contactos', (select count(*) from leads where created_at >= desde),
    'whatsapp', (select count(*) from events where tipo = 'whatsapp' and created_at >= desde),
    'llamadas', (select count(*) from events where tipo = 'llamada' and created_at >= desde),
    'resenas_pendientes', (select count(*) from reviews where estado = 'pendiente'),
    'contactos_nuevos', (select count(*) from leads where estado = 'nuevo'),
    'ventas', (select coalesce(sum(monto), 0) from leads where estado = 'ganado' and updated_at >= desde),
    'por_dia', (
      select coalesce(jsonb_agg(jsonb_build_object('dia', (d at time zone 'America/Ciudad_Juarez')::date, 'visitas', coalesce(v.n, 0), 'contactos', coalesce(c.n, 0) + coalesce(e.n, 0)) order by d), '[]')
      from generate_series(desde, now(), interval '1 day') d
      left join (select date_trunc('day', created_at at time zone 'America/Ciudad_Juarez') dd, count(*) n from visits where created_at >= desde group by 1) v on v.dd = date_trunc('day', d at time zone 'America/Ciudad_Juarez')
      left join (select date_trunc('day', created_at at time zone 'America/Ciudad_Juarez') dd, count(*) n from leads where created_at >= desde group by 1) c on c.dd = date_trunc('day', d at time zone 'America/Ciudad_Juarez')
      left join (select date_trunc('day', created_at at time zone 'America/Ciudad_Juarez') dd, count(*) n from events where tipo in ('whatsapp', 'llamada') and created_at >= desde group by 1) e on e.dd = date_trunc('day', d at time zone 'America/Ciudad_Juarez')
    ),
    'fuentes', (
      select coalesce(jsonb_agg(jsonb_build_object('fuente', fuente, 'visitas', n) order by n desc), '[]')
      from (select coalesce(fuente, 'directo') fuente, count(*) n from visits where created_at >= desde group by 1 order by 2 desc limit 8) s
    ),
    'dispositivos', (
      select coalesce(jsonb_object_agg(coalesce(dispositivo, 'otro'), n), '{}')
      from (select dispositivo, count(*) n from visits where created_at >= desde group by 1) s
    )
  ) into r;
  return r;
end $$;
revoke all on function public.admin_stats(int) from public, anon;
grant execute on function public.admin_stats(int) to authenticated;

-- el admin puede capturar a mano reseñas que llegaron por WhatsApp
create policy "admin agrega reseñas" on public.reviews for insert to authenticated with check (public.is_admin());

-- =====================================================================
-- 15/dic/2026 · freno a envíos, bitácora, módulos con switch y tienda en línea
-- (mismo contenido que supabase/migrations/2026_12_15_seguridad_modulos_tienda.sql)
-- =====================================================================
-- ---------- 1) freno a envíos en masa ----------
-- La llave pública permite insertar; esto limita cuántas filas entran por visitante y en total por ventana de tiempo.
-- Argumentos del trigger: máximo por visitante, máximo total, ventana.
create or replace function public.freno() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  por_vid int := tg_argv[0]::int;
  total int := tg_argv[1]::int;
  ventana interval := tg_argv[2]::interval;
  v text := coalesce(new.vid, 'anon');
  n int;
begin
  -- solo frena al sitio público; el panel (admin) y el mantenimiento pasan libres
  if coalesce(auth.role(), '') not in ('anon', 'authenticated') or public.is_admin() then return new; end if;
  if v <> 'anon' then
    execute format('select count(*) from public.%I where created_at > now() - $1 and vid = $2', tg_table_name) into n using ventana, v;
    if n >= por_vid then raise exception 'Demasiados envíos seguidos. Intenta más tarde.' using errcode = 'P0001'; end if;
  end if;
  execute format('select count(*) from public.%I where created_at > now() - $1', tg_table_name) into n using ventana;
  if n >= total then raise exception 'Demasiados envíos. Intenta más tarde.' using errcode = 'P0001'; end if;
  return new;
end $$;
revoke all on function public.freno() from public, anon, authenticated;

drop trigger if exists leads_freno on public.leads;
create trigger leads_freno before insert on public.leads for each row execute function public.freno('5', '40', '1 hour');
drop trigger if exists reviews_freno on public.reviews;
create trigger reviews_freno before insert on public.reviews for each row execute function public.freno('3', '20', '1 day');
drop trigger if exists visits_freno on public.visits;
create trigger visits_freno before insert on public.visits for each row execute function public.freno('40', '2000', '1 hour');
drop trigger if exists events_freno on public.events;
create trigger events_freno before insert on public.events for each row execute function public.freno('80', '3000', '1 hour');

create index if not exists leads_vid_idx on public.leads (vid, created_at desc);
create index if not exists reviews_vid_idx on public.reviews (vid, created_at desc);
create index if not exists visits_vid_idx on public.visits (vid, created_at desc);
create index if not exists events_vid_idx on public.events (vid, created_at desc);

-- ---------- 4) forma de pago en contactos ----------
alter table public.leads add column if not exists forma_pago text check (forma_pago in ('contado', 'credito'));

-- ---------- 3) módulos con switch ----------
create table if not exists public.settings (
  clave text primary key check (char_length(clave) <= 60),
  activo boolean not null default false,
  publico boolean not null default true,        -- si el sitio (visitantes) puede leer si está prendido
  titulo text not null,
  descripcion text,
  integrado boolean not null default false,     -- false = preparado pero sin conectar con el proveedor
  datos jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.settings enable row level security;
drop policy if exists "sitio lee módulos públicos" on public.settings;
create policy "sitio lee módulos públicos" on public.settings for select to anon, authenticated using (publico or public.is_admin());
drop policy if exists "admin cambia módulos" on public.settings;
create policy "admin cambia módulos" on public.settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.settings from anon;
grant select (clave, activo, datos) on public.settings to anon;

create or replace function public.settings_touch() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  new.updated_by = coalesce(auth.jwt() ->> 'email', 'sistema');
  return new;
end $$;
drop trigger if exists settings_touch on public.settings;
create trigger settings_touch before update on public.settings for each row execute function public.settings_touch();

insert into public.settings (clave, titulo, descripcion, datos) values
  ('credito_cfe', 'Pago a crédito (financiamiento tipo CFE)',
   'Muestra en el sitio la opción de pagar a crédito y pregunta en el formulario si le interesa. Todavía no está conectado con ningún programa de financiamiento: solo registra el interés.',
   '{"etiqueta": "Pago a crédito"}'),
  ('tienda_online', 'Compras y contrataciones en línea',
   'Catálogo y pedidos listos en la base de datos. Falta conectar el cobro en línea antes de mostrarlo a los clientes.',
   '{}')
on conflict (clave) do nothing;

-- ---------- 5) tienda en línea: catálogo y pedidos (sin cobro conectado) ----------
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  sku text unique check (char_length(sku) <= 40),
  nombre text not null check (char_length(nombre) between 1 and 120),
  descripcion text check (char_length(descripcion) <= 2000),
  categoria text not null default 'paquete' check (categoria in ('paquete', 'equipo', 'servicio')),
  precio numeric(12, 2) not null check (precio >= 0),   -- sin IVA
  kwp numeric(6, 2),
  paneles smallint,
  incluye jsonb not null default '[]',
  activo boolean not null default false,
  orden smallint not null default 0
);
alter table public.products enable row level security;
create policy "todos ven catálogo activo" on public.products for select to anon, authenticated using (activo or public.is_admin());
create policy "admin administra catálogo" on public.products for all to authenticated using (public.is_admin()) with check (public.is_admin());

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  folio bigint generated always as identity,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  lead_id uuid references public.leads (id) on delete set null,
  nombre text not null check (char_length(nombre) between 1 and 120),
  telefono text not null check (char_length(telefono) between 7 and 30),
  direccion text check (char_length(direccion) <= 400),
  forma_pago text not null default 'contado' check (forma_pago in ('contado', 'credito', 'tarjeta', 'transferencia')),
  estado text not null default 'solicitado' check (estado in ('solicitado', 'confirmado', 'anticipo_pagado', 'programado', 'instalado', 'cancelado')),
  subtotal numeric(12, 2) not null default 0,
  iva numeric(12, 2) not null default 0,
  total numeric(12, 2) not null default 0,
  anticipo numeric(12, 2) not null default 0,
  pasarela text check (char_length(pasarela) <= 40),          -- proveedor de cobro, cuando se conecte
  pasarela_ref text check (char_length(pasarela_ref) <= 200), -- referencia del cobro
  visita_at timestamptz,
  instalacion_at timestamptz,
  notas text check (char_length(notas) <= 4000)
);
create index if not exists orders_created_idx on public.orders (created_at desc);
alter table public.orders enable row level security;
create policy "admin administra pedidos" on public.orders for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop trigger if exists orders_touch on public.orders;
create trigger orders_touch before update on public.orders for each row execute function public.touch_updated();

create table if not exists public.order_items (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  descripcion text not null check (char_length(descripcion) <= 200),
  cantidad numeric(10, 2) not null default 1 check (cantidad > 0),
  precio numeric(12, 2) not null check (precio >= 0)
);
create index if not exists order_items_order_idx on public.order_items (order_id);
alter table public.order_items enable row level security;
create policy "admin administra partidas" on public.order_items for all to authenticated using (public.is_admin()) with check (public.is_admin());

revoke all on public.orders, public.order_items from anon;
revoke insert, update, delete on public.products from anon;

-- ---------- 2) bitácora del panel: quién cambió qué ----------
create table if not exists public.admin_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  email text,
  tabla text not null,
  accion text not null,
  fila text,
  antes jsonb,
  despues jsonb
);
create index if not exists admin_log_created_idx on public.admin_log (created_at desc);
alter table public.admin_log enable row level security;
create policy "admin ve bitácora" on public.admin_log for select to authenticated using (public.is_admin());
revoke all on public.admin_log from anon;
revoke insert, update, delete on public.admin_log from authenticated;

create or replace function public.bitacora() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  a jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  d jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  -- las altas del sitio público (contactos, reseñas) no se anotan: ya están en su tabla
  if tg_op = 'INSERT' and not public.is_admin() then return new; end if;
  insert into public.admin_log (email, tabla, accion, fila, antes, despues)
  values (coalesce(auth.jwt() ->> 'email', 'sistema'), tg_table_name, lower(tg_op),
          coalesce(d ->> 'id', a ->> 'id', d ->> 'clave', a ->> 'clave', d ->> 'email', a ->> 'email'), a, d);
  return coalesce(new, old);
end $$;
revoke all on function public.bitacora() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['leads', 'reviews', 'settings', 'admins', 'products', 'orders'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_bitacora', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.bitacora()', t || '_bitacora', t);
  end loop;
end $$;
