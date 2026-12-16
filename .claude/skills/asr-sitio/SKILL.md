---
name: asr-sitio
description: Operar y modificar el sitio de ASR Renovables (renovablesasr.com) y su panel de administración (/admin.html) con base de datos en Supabase. Úsala para publicar cambios, aprobar o borrar reseñas, ver contactos y visitas, dar o quitar accesos al panel, restablecer contraseñas, o tocar formularios, medición y datos de contacto del sitio.
---

# Sitio y panel de ASR Renovables

## Qué es qué
- **Repositorio en vivo:** `renovablesasr-lab/asr-renovables`. Cada push a `main` corre `.github/workflows/publicar.yml`, que construye con Vite y publica en la rama `gh-pages` (GitHub Pages, dominio `renovablesasr.com`). Tarda ~2 min.
- `Erickddp/AEROCont` es una copia vieja/vista previa con otra historia: **no publica el sitio**. No trabajes ahí para cambios en vivo.
- Sitio estático: `index.html` + `src/main.js` (escena 3D en `src/scene.js`, estilos en `src/styles/main.css`).
- Página de reseñas: `resena.html` + `src/resena/resena.js` + `src/resena/resena.css`.
- Panel: `admin.html` + `src/admin/admin.js` + `src/admin/admin.css` (usa `@supabase/supabase-js`). `vite.config.js` construye ambas páginas.
- Conexión a datos: `src/config.js` (URL y llave *publishable* de Supabase, correos de aviso) y `src/datos.js` (insertar contactos/reseñas, medir visitas y clics, copia por FormSubmit).

## Datos de contacto (no cambiar sin que lo pida el usuario)
- Solo **dos** teléfonos: 656 103 1243 (principal, llamadas y WhatsApp `526561031243`) y 656 662 1834. No agregar otros.
- Correo del negocio: aerorenovables@gmail.com.

## Base de datos (Supabase)
- Proyecto `asr-renovables`, id `ganofjxrhjkefkfuojft`, URL `https://ganofjxrhjkefkfuojft.supabase.co`. Usa el MCP de Supabase con ese `project_id`.
- Esquema y reglas: `supabase/schema.sql`. Si cambias la base, aplica la migración **y** actualiza ese archivo.
- Tablas: `leads` (contactos: estado nuevo/contactado/cotizado/ganado/perdido, notas, monto), `reviews` (pendiente/aprobada/rechazada, destacada), `visits` (fuente, dispositivo), `events` (whatsapp, llamada, correo, cotizacion, resena), `admins` (correos con acceso).
- Reglas: visitantes anónimos solo insertan y leen reseñas **aprobadas** (columnas públicas). Todo lo demás exige `is_admin()` (correo del JWT en `admins`). `admin_stats(dias)` da el resumen del panel.

## Módulos con switch, ventas y tienda
- Tabla `settings`: módulos que se prenden y apagan en el panel (Ajustes → Módulos). Hoy: `credito_cfe` (opción "Me interesa pagar a crédito" en el formulario; guarda `leads.forma_pago`) y `tienda_online`. `integrado = false` significa preparado pero sin conectar con el proveedor. El sitio lee solo `clave, activo, datos` (`modulos()` en `src/datos.js`); si la base no responde, todo queda apagado.
- Pestaña **Ventas** del panel: ventas ganadas separadas en contado y crédito, e interesados en crédito.
- Tienda en línea: tablas `products`, `orders`, `order_items` listas y apagadas. Plan por fases en `docs/TIENDA_ONLINE.md`. Ninguna llave secreta va en el repositorio (es público).
- `admin_log`: bitácora de quién cambió qué (se ve en Ajustes). `freno()`: límite de envíos por visitante y por hora en `leads`, `reviews`, `visits`, `events`.
- Migraciones en `supabase/migrations/`; `supabase/schema.sql` es el estado completo.

## Antes de publicar
- `npm test`, `npm run probar` (punta a punta con la base simulada) y la skill `revision-movil` (`node scripts/revision-movil.mjs`). El workflow `revisar.yml` corre lo mismo en cada PR.
- Las páginas llevan Content-Security-Policy en un `<meta>`. Si agregas un servicio externo, agrégalo a `connect-src` en las 4 páginas; si cambias el script en línea del `<head>` de `index.html`, recalcula su hash `sha256`.

## Tareas comunes
**Publicar un cambio:** editar en `/home/user/asr-renovables`, `npm run build` para comprobar, commit y `git push origin main`. Para confirmar, esperar con un until-loop a que `https://renovablesasr.com/` sirva el nuevo bundle.

**Reseña propia:** quien deja una reseña la ve de inmediato, primero y con la etiqueta "Tu reseña", junto a las aprobadas (se guarda en `localStorage` de su navegador, `asr_mis_resenas`, ver `src/datos.js`). En el servidor queda **pendiente** y nadie más la ve hasta que se aprueba en el panel. Los textos no dicen que se revisa.

**Aprobar/borrar reseñas:** normalmente lo hace el usuario en el panel. Por SQL: `update reviews set estado='aprobada' where id=…;`. Las aprobadas aparecen solas en la página; si no hay ninguna aprobada, la sección queda oculta (no es falla).

**Enlace para pedir reseñas:** `https://renovablesasr.com/resena` (página `resena.html` + `src/resena/`, con su propia vista previa `img/og-resena.jpg` de 1200×630 para WhatsApp/Facebook, noindex). GitHub Pages sirve `/resena` sin `.html`. Los links viejos `/#resena` redirigen ahí (script en el `<head>` de `index.html`).

**Dar acceso al panel:** agregar el correo a `admins` y crear el usuario en Auth (dashboard de Supabase → Authentication → Users → Add user, con "Auto confirm"). Si no hay dashboard a mano, se puede insertar en `auth.users` + `auth.identities` por SQL con `extensions.crypt(pass, extensions.gen_salt('bf'))`, `email_confirmed_at = now()` y todas las columnas de token en `''` (si quedan en NULL, el login falla). Genera la contraseña al azar y pide al usuario cambiarla en *Ajustes*. Nunca la guardes en el repositorio.

**Restablecer contraseña:** `update auth.users set encrypted_password = extensions.crypt('<nueva>', extensions.gen_salt('bf')) where email = '…';`. El panel no tiene "olvidé mi contraseña" ni enlace mágico, porque la URL del sitio en Supabase Auth no está configurada.

**Quitar acceso:** borrar el correo de `admins` (el usuario ya no ve nada aunque inicie sesión).

**Avisos por correo:** FormSubmit a `NOTIFY_TO` con copia `NOTIFY_CC` (`src/config.js`). Se activa una sola vez con el correo "Activate Form" que llega a `NOTIFY_TO`. Si falla, los datos igual quedan en el panel; si fallan ambos, el sitio ofrece WhatsApp con el mensaje ya escrito.

## Probar
- La red del entorno debe permitir `ganofjxrhjkefkfuojft.supabase.co` (ya está en el entorno Default).
- Playwright: `navigator.webdriver` apaga la medición de visitas; para probarla usa `addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }))`. Simula FormSubmit con `route` para no mandar correos.
- Permisos de la base: prueba dentro de un bloque `do $$ … $$` con `set local role anon|authenticated` y `set_config('request.jwt.claims', …)`, junta resultados en un texto y termina con `raise exception` para que todo se deshaga.
- Marca los datos de prueba con nombre `PRUEBA…` o fuente `prueba-claude` y bórralos al final. Los `delete` por MCP pueden pedir confirmación al usuario.

## Pendientes conocidos
- Perfil de Negocio en Google sin verificar. Cuando lo esté, pegar el enlace de reseñas en `data-google` (pie de página de `index.html`).
