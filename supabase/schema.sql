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
