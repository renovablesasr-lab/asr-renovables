-- ASR Renovables · 15/dic/2026
-- 1) freno a envíos en masa   2) bitácora del panel   3) módulos con switch (crédito CFE, tienda en línea)
-- 4) forma de pago en contactos   5) estructura de la tienda en línea (catálogo y pedidos), aún sin cobro conectado.
-- Todo es aditivo: no borra ni cambia datos existentes.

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
