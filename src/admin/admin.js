import '@fontsource-variable/inter';
import '@fontsource-variable/sora';
import './admin.css';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY } from '../config.js';
import { aCsv } from '../lib/csv.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = new Intl.NumberFormat('es-MX');
const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 });
const fecha = (d) => new Date(d).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Ciudad_Juarez' });
const hace = (d) => {
  const m = Math.round((Date.now() - new Date(d)) / 60000);
  if (m < 1) return 'ahora';
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  const dd = Math.round(h / 24);
  return dd < 30 ? `hace ${dd} d` : fecha(d);
};

function toast(msg) {
  const t = $('[data-toast]');
  t.textContent = msg;
  t.classList.add('is-on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('is-on'), 2600);
}

function show(view) {
  $$('[data-view]').forEach((v) => (v.hidden = v.dataset.view !== view));
}

if (!SUPABASE_URL || !SUPABASE_KEY) {
  document.body.innerHTML = '<p style="padding:2rem;color:#f3eee4;font-family:system-ui">Falta configurar SUPABASE_URL y SUPABASE_KEY en src/config.js.</p>';
  throw new Error('sin configuración');
}

const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, detectSessionInUrl: true } });

/* ---------------- acceso ---------------- */
$('[data-login]').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const email = String(f.get('email')).trim();
  const password = String(f.get('password') || '');
  const msg = $('.login__msg');
  const btn = $('button', e.target);
  btn.disabled = true;
  msg.textContent = 'Un momento…';
  if (password) {
    const { error } = await sb.auth.signInWithPassword({ email, password });
    msg.textContent = error ? 'Correo o contraseña incorrectos.' : '';
  } else {
    const redirect = location.href.split('#')[0].split('?')[0];
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirect } });
    msg.textContent = error ? `No se pudo mandar el enlace: ${error.message}` : 'Listo: revisa tu correo y abre el enlace para entrar (revisa también spam).';
  }
  btn.disabled = false;
});

$$('[data-logout]').forEach((b) => b.addEventListener('click', () => sb.auth.signOut()));

$('[data-password]').addEventListener('submit', async (e) => {
  e.preventDefault();
  const p = String(new FormData(e.target).get('p'));
  const { error } = await sb.auth.updateUser({ password: p });
  $('[data-password-msg]').textContent = error ? `Error: ${error.message}` : 'Contraseña guardada. La próxima vez entra con correo y contraseña.';
  if (!error) e.target.reset();
});

let started = false;
sb.auth.onAuthStateChange(async (_evt, session) => {
  if (!session) {
    started = false;
    show('login');
    return;
  }
  $$('[data-me]').forEach((el) => (el.textContent = session.user.email));
  const { data: ok } = await sb.rpc('is_admin');
  if (!ok) return show('denied');
  show('panel');
  if (!started) {
    started = true;
    loadAll();
    setInterval(() => document.visibilityState === 'visible' && loadAll(true), 60000);
  }
});

/* ---------------- pestañas ---------------- */
function openTab(name) {
  $$('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  $$('[data-panel]').forEach((p) => (p.hidden = p.dataset.panel !== name));
  history.replaceState(null, '', `#${name}`);
}
$$('[data-tab]').forEach((b) => b.addEventListener('click', () => openTab(b.dataset.tab)));
if (location.hash && $(`[data-tab="${location.hash.slice(1)}"]`)) openTab(location.hash.slice(1));
$('[data-refresh]').addEventListener('click', () => loadAll().then(() => toast('Actualizado')));

function loadAll(silent) {
  return Promise.all([loadStats(), loadLeads(), loadReviews(), loadModulos(), loadLog()]).catch((err) => !silent && toast(`Error: ${err.message}`));
}

/* ---------------- resumen ---------------- */
$('[data-days]').addEventListener('change', loadStats);

async function loadStats() {
  const dias = Number($('[data-days]').value);
  const { data: s, error } = await sb.rpc('admin_stats', { dias });
  if (error) throw error;
  const contactos = s.contactos + s.whatsapp + s.llamadas;
  const conv = s.visitantes ? Math.min(100, (contactos / s.visitantes) * 100).toFixed(1) : '0';
  const kpis = [
    ['Visitantes', num.format(s.visitantes), `${num.format(s.visitas)} visitas`],
    ['Contactos', num.format(contactos), `${conv}% de los visitantes`],
    ['Clics a WhatsApp', num.format(s.whatsapp), ''],
    ['Llamadas', num.format(s.llamadas), ''],
    ['Formularios', num.format(s.contactos), `${num.format(s.contactos_nuevos)} sin atender`, 'contactos'],
    ['Reseñas por aprobar', num.format(s.resenas_pendientes), '', 'resenas'],
    ['Ventas ganadas', money.format(s.ventas), 'marcadas como “ganado”'],
  ];
  $('[data-kpis]').innerHTML = kpis
    .map(([t, v, sub, tab]) => `<${tab ? `button type="button" data-go="${tab}"` : 'div'} class="kpi"><span>${t}</span><b>${v}</b>${sub ? `<small>${sub}</small>` : ''}</${tab ? 'button' : 'div'}>`)
    .join('');
  $$('[data-go]').forEach((b) => b.addEventListener('click', () => openTab(b.dataset.go)));
  badge('contactos', s.contactos_nuevos);
  badge('resenas', s.resenas_pendientes);

  // gráfica por día
  const dias_ = s.por_dia || [];
  const max = Math.max(1, ...dias_.map((d) => d.visitas));
  const paso = dias_.length <= 10 ? 1 : dias_.length <= 31 ? 5 : 15;
  $('[data-chart]').innerHTML = dias_
    .map((d, i) => {
      const lbl = new Date(`${d.dia}T12:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
      return `<div class="bar" title="${lbl}: ${d.visitas} visitas, ${d.contactos} contactos">
        <i class="bar__v" style="height:${(d.visitas / max) * 100}%"></i>
        <i class="bar__c" style="height:${(d.contactos / max) * 100}%"></i>
        ${(dias_.length - 1 - i) % paso === 0 ? `<span>${lbl}</span>` : ''}
      </div>`;
    })
    .join('');

  const bars = (rows) => {
    const tot = rows.reduce((a, r) => a + r[1], 0) || 1;
    return rows.length
      ? rows.map(([k, n]) => `<div class="hbar"><span>${esc(k)}</span><i style="width:${(n / tot) * 100}%"></i><b>${num.format(n)}</b></div>`).join('')
      : '<p class="hint">Aún sin datos.</p>';
  };
  $('[data-sources]').innerHTML = bars((s.fuentes || []).map((f) => [f.fuente, f.visitas]));
  const nombres = { movil: 'Celular', escritorio: 'Computadora', tablet: 'Tablet', otro: 'Otro' };
  $('[data-devices]').innerHTML = bars(Object.entries(s.dispositivos || {}).map(([k, n]) => [nombres[k] || k, n]));
}

function badge(name, n) {
  const b = $(`[data-badge="${name}"]`);
  b.textContent = n;
  b.hidden = !n;
}

/* ---------------- contactos ---------------- */
let leads = [];
let leadFilter = '';
const ESTADOS = ['nuevo', 'contactado', 'cotizado', 'ganado', 'perdido'];

async function loadLeads() {
  const { data, error } = await sb.from('leads').select('*').order('created_at', { ascending: false }).limit(1000);
  if (error) throw error;
  leads = data;
  renderLeads();
  renderVentas();
}

$('[data-lead-filter]').addEventListener('click', (e) => {
  const b = e.target.closest('[data-f]');
  if (!b) return;
  leadFilter = b.dataset.f;
  $$('[data-f]', e.currentTarget).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  renderLeads();
});
$('[data-lead-search]').addEventListener('input', renderLeads);

function renderLeads() {
  const q = $('[data-lead-search]').value.trim().toLowerCase();
  const rows = leads.filter((l) => (!leadFilter || l.estado === leadFilter) && (!q || [l.nombre, l.telefono, l.mensaje, l.tipo].join(' ').toLowerCase().includes(q)));
  $('[data-leads]').innerHTML = rows.length
    ? rows.map(leadCard).join('')
    : '<p class="empty">No hay contactos aquí todavía. Cuando alguien llene el formulario o le dé “Enviar por WhatsApp”, aparece en esta lista.</p>';
}

function leadCard(l) {
  const tel = String(l.telefono).replace(/\D/g, '');
  const wa = tel.length === 10 ? `52${tel}` : tel;
  const saludo = encodeURIComponent(`Hola ${l.nombre.split(' ')[0]}, te escribimos de ASR Renovables por tu solicitud de cotización.`);
  return `<article class="item item--${l.estado}" data-id="${l.id}">
    <header>
      <div><b>${esc(l.nombre)}</b><small>${hace(l.created_at)} · ${esc(l.canal === 'whatsapp' ? 'por WhatsApp' : l.canal === 'manual' ? 'capturado a mano' : 'formulario')}${l.origen ? ` · llegó de ${esc(l.origen)}` : ''}</small></div>
      <select data-estado aria-label="Estado">${ESTADOS.map((e) => `<option ${e === l.estado ? 'selected' : ''} value="${e}">${e[0].toUpperCase() + e.slice(1)}</option>`).join('')}</select>
    </header>
    <p class="item__meta">${esc(l.tipo || '')}${l.servicio ? ` · ${esc(l.servicio)}` : ''}</p>
    ${l.mensaje ? `<p class="item__msg">${esc(l.mensaje)}</p>` : ''}
    <div class="item__actions">
      <a class="b b--sm b--wa" href="https://wa.me/${wa}?text=${saludo}" target="_blank" rel="noopener">WhatsApp</a>
      <a class="b b--sm" href="tel:${esc(l.telefono)}">Llamar ${esc(l.telefono)}</a>
      <select class="pago" data-pago aria-label="Forma de pago">${[['', 'Forma de pago…'], ['contado', 'De contado'], ['credito', 'A crédito']].map(([v, t]) => `<option value="${v}" ${(l.forma_pago || '') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <label class="monto" ${l.estado === 'ganado' ? '' : 'hidden'}>$<input type="number" min="0" step="100" placeholder="Monto de la venta" value="${l.monto ?? ''}" data-monto /></label>
    </div>
    <textarea rows="1" placeholder="Notas (se guardan solas)…" data-notas>${esc(l.notas || '')}</textarea>
    <button type="button" class="del" data-del-lead title="Borrar">Borrar</button>
  </article>`;
}

async function updateLead(id, patch) {
  const { error } = await sb.from('leads').update(patch).eq('id', id);
  if (error) return toast(`No se guardó: ${error.message}`);
  Object.assign(leads.find((l) => l.id === id) || {}, patch);
  toast('Guardado');
  renderVentas();
}

const leadsBox = $('[data-leads]');
leadsBox.addEventListener('change', async (e) => {
  const card = e.target.closest('[data-id]');
  if (!card) return;
  if (e.target.matches('[data-estado]')) {
    await updateLead(card.dataset.id, { estado: e.target.value });
    card.className = `item item--${e.target.value}`;
    $('.monto', card).hidden = e.target.value !== 'ganado';
    loadStats();
  } else if (e.target.matches('[data-monto]')) {
    await updateLead(card.dataset.id, { monto: e.target.value === '' ? null : Number(e.target.value) });
    loadStats();
  } else if (e.target.matches('[data-pago]')) {
    await updateLead(card.dataset.id, { forma_pago: e.target.value || null });
  } else if (e.target.matches('[data-notas]')) {
    await updateLead(card.dataset.id, { notas: e.target.value.trim() || null });
  }
});
leadsBox.addEventListener('click', async (e) => {
  if (!e.target.matches('[data-del-lead]')) return;
  const card = e.target.closest('[data-id]');
  if (!confirm('¿Borrar este contacto? No se puede deshacer.')) return;
  const { error } = await sb.from('leads').delete().eq('id', card.dataset.id);
  if (error) return toast(error.message);
  leads = leads.filter((l) => l.id !== card.dataset.id);
  renderLeads();
  toast('Borrado');
});

$('[data-csv]').addEventListener('click', () => {
  const cols = ['created_at', 'nombre', 'telefono', 'tipo', 'servicio', 'mensaje', 'canal', 'origen', 'estado', 'forma_pago', 'monto', 'notas'];
  const csv = aCsv(cols, leads, (l, c) => (c === 'created_at' ? fecha(l[c]) : l[c]));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `contactos-asr-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
});

/* ---------------- ventas ---------------- */
const PAGO = { contado: 'De contado', credito: 'A crédito' };

function renderVentas() {
  const ganadas = leads.filter((l) => l.estado === 'ganado');
  const suma = (rows) => rows.reduce((a, l) => a + Number(l.monto || 0), 0);
  const credito = ganadas.filter((l) => l.forma_pago === 'credito');
  const contado = ganadas.filter((l) => l.forma_pago !== 'credito');
  const interesados = leads.filter((l) => l.forma_pago === 'credito' && !['ganado', 'perdido'].includes(l.estado));
  const kpis = [
    ['Ventas ganadas', money.format(suma(ganadas)), `${num.format(ganadas.length)} en total`],
    ['De contado', money.format(suma(contado)), `${num.format(contado.length)} ${contado.length === 1 ? 'venta' : 'ventas'}`],
    ['A crédito', money.format(suma(credito)), `${num.format(credito.length)} ${credito.length === 1 ? 'venta' : 'ventas'}`],
    ['Interesados en crédito', num.format(interesados.length), 'contactos por atender'],
  ];
  $('[data-ventas-kpis]').innerHTML = kpis.map(([t, v, sub]) => `<div class="kpi"><span>${t}</span><b>${v}</b><small>${sub}</small></div>`).join('');
  $('[data-ventas]').innerHTML = ganadas.length
    ? ganadas
        .map((l) => `<div class="venta"><b>${esc(l.nombre)}</b><b>${l.monto == null ? 'Sin monto' : money.format(l.monto)}</b><small>${fecha(l.updated_at || l.created_at)} · ${esc(l.tipo || '')}</small><small>${PAGO[l.forma_pago] || 'Forma de pago sin marcar'}</small></div>`)
        .join('')
    : '<p class="empty">Aún no hay ventas. Marca un contacto como “Ganado” y pon el monto para verlo aquí.</p>';
}

/* ---------------- módulos (switches) y bitácora ---------------- */
let mods = [];

async function loadModulos() {
  const { data, error } = await sb.from('settings').select('*').order('clave');
  mods = error ? null : data;
  renderModulos();
}

function modCard(m, conSwitch) {
  const estado = m.activo ? '<span class="tag tag--on">Prendido</span>' : '<span class="tag">Apagado</span>';
  const integ = m.integrado ? '' : '<span class="tag tag--pend">No integrado todavía · listo para conectar</span>';
  return `<div class="mod ${m.activo ? 'is-on' : ''}">
    <div><b>${esc(m.titulo)}</b>${estado}${integ}</div>
    ${conSwitch ? `<label class="switch"><input type="checkbox" role="switch" data-mod="${esc(m.clave)}" ${m.activo ? 'checked' : ''} aria-label="${esc(m.titulo)}" /><i></i></label>` : '<a href="#ajustes" data-ir-ajustes>Cambiar</a>'}
    <p>${esc(m.descripcion || '')}</p>
  </div>`;
}

function renderModulos() {
  const falta = '<p class="hint">Falta aplicar la actualización de la base de datos para usar los módulos.</p>';
  $('[data-mods]').innerHTML = mods ? mods.map((m) => modCard(m, true)).join('') : falta;
  $('[data-ventas-mods]').innerHTML = mods ? mods.map((m) => modCard(m, false)).join('') : '';
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('[data-ir-ajustes]')) return;
  e.preventDefault();
  openTab('ajustes');
});

$('[data-mods]').addEventListener('change', async (e) => {
  const clave = e.target.dataset.mod;
  if (!clave) return;
  const activo = e.target.checked;
  e.target.disabled = true;
  const { error } = await sb.from('settings').update({ activo }).eq('clave', clave);
  if (error) {
    e.target.checked = !activo;
    e.target.disabled = false;
    return toast(`No se guardó: ${error.message}`);
  }
  mods.find((m) => m.clave === clave).activo = activo;
  renderModulos();
  loadLog();
  toast(activo ? 'Módulo prendido' : 'Módulo apagado');
});

const TABLAS = { leads: 'contacto', reviews: 'reseña', settings: 'módulo', admins: 'acceso', products: 'producto', orders: 'pedido' };
const ACCIONES = { insert: 'agregó', update: 'cambió', delete: 'borró' };

async function loadLog() {
  const { data, error } = await sb.from('admin_log').select('created_at,email,tabla,accion,despues,antes').order('created_at', { ascending: false }).limit(40);
  $('[data-log]').innerHTML = error
    ? '<p class="hint">La bitácora se activa al aplicar la actualización de la base de datos.</p>'
    : data.length
      ? data
          .map((r) => {
            const fila = r.despues || r.antes || {};
            return `<div><time>${fecha(r.created_at)}</time> · ${esc(r.email || 'sistema')} ${ACCIONES[r.accion] || esc(r.accion)} ${TABLAS[r.tabla] || esc(r.tabla)} <b>${esc(fila.nombre || fila.titulo || fila.email || '')}</b></div>`;
          })
          .join('')
      : '<p class="hint">Aún sin cambios registrados.</p>';
}

/* ---------------- reseñas ---------------- */
let reviews = [];
let reviewFilter = 'pendiente';

async function loadReviews() {
  const { data, error } = await sb.from('reviews').select('*').order('created_at', { ascending: false }).limit(500);
  if (error) throw error;
  reviews = data;
  renderReviews();
}

$('[data-review-filter]').addEventListener('click', (e) => {
  const b = e.target.closest('[data-f]');
  if (!b) return;
  reviewFilter = b.dataset.f;
  $$('[data-f]', e.currentTarget).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  renderReviews();
});

function renderReviews() {
  const rows = reviews.filter((r) => r.estado === reviewFilter);
  const vacio = { pendiente: 'No hay reseñas por revisar. 🎉', aprobada: 'Aún no hay reseñas publicadas.', rechazada: 'Sin reseñas rechazadas.' };
  $('[data-reviews]').innerHTML = rows.length ? rows.map(reviewCard).join('') : `<p class="empty">${vacio[reviewFilter]}</p>`;
}

function reviewCard(r) {
  const btns = {
    pendiente: `<button class="b b--sm b--gold" data-act="aprobada">Aprobar y publicar</button><button class="b b--sm" data-act="rechazada">Rechazar</button>`,
    aprobada: `<button class="b b--sm" data-act="destacar">${r.destacada ? '★ Quitar destacada' : '☆ Destacar'}</button><button class="b b--sm" data-act="pendiente">Quitar de la página</button>`,
    rechazada: `<button class="b b--sm b--gold" data-act="aprobada">Aprobar</button><button class="b b--sm" data-act="borrar">Borrar</button>`,
  }[r.estado];
  return `<article class="item" data-id="${r.id}">
    <header><div><b>${esc(r.nombre)}</b><small>${hace(r.created_at)}${r.sistema ? ` · ${esc(r.sistema)}` : ''}${r.destacada ? ' · destacada' : ''}</small></div>
    <span class="stars" aria-label="${r.estrellas} de 5">${'★'.repeat(r.estrellas)}<em>${'★'.repeat(5 - r.estrellas)}</em></span></header>
    <p class="item__msg">“${esc(r.texto)}”</p>
    <div class="item__actions">${btns}</div>
  </article>`;
}

$('[data-reviews]').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const id = b.closest('[data-id]').dataset.id;
  const r = reviews.find((x) => x.id === id);
  const act = b.dataset.act;
  b.disabled = true;
  let error;
  if (act === 'borrar') {
    if (!confirm('¿Borrar esta reseña?')) return (b.disabled = false);
    ({ error } = await sb.from('reviews').delete().eq('id', id));
    if (!error) reviews = reviews.filter((x) => x.id !== id);
  } else {
    const patch = act === 'destacar' ? { destacada: !r.destacada } : { estado: act, ...(act !== 'aprobada' ? { destacada: false } : {}) };
    ({ error } = await sb.from('reviews').update(patch).eq('id', id));
    if (!error) Object.assign(r, patch);
  }
  if (error) {
    b.disabled = false;
    return toast(`Error: ${error.message}`);
  }
  toast({ aprobada: 'Publicada en la página', rechazada: 'Rechazada', pendiente: 'Quitada de la página', destacar: 'Listo', borrar: 'Borrada' }[act]);
  renderReviews();
  loadStats();
});

/* ---------------- capturar a mano ---------------- */
const dlg = $('[data-dialog]');
const dlgForm = $('[data-dialog-form]');

function openForm(title, fields, onSave) {
  dlgForm.innerHTML = `<h3>${title}</h3>${fields}<div class="dlg__actions"><button class="b" value="cancel" formnovalidate>Cancelar</button><button class="b b--gold" value="ok">Guardar</button></div>`;
  dlg.showModal();
  dlgForm.onsubmit = async (e) => {
    if (e.submitter?.value !== 'ok') return;
    e.preventDefault();
    const ok = await onSave(Object.fromEntries(new FormData(dlgForm)));
    if (ok) dlg.close();
  };
}

$('[data-new-lead]').addEventListener('click', () =>
  openForm(
    'Agregar contacto',
    `<label>Nombre<input name="nombre" required maxlength="120" /></label>
     <label>Teléfono<input name="telefono" type="tel" required minlength="7" maxlength="30" /></label>
     <label>Tipo<select name="tipo"><option>Residencial</option><option>Comercial</option><option>Industrial</option></select></label>
     <label>Notas<textarea name="notas" rows="2"></textarea></label>`,
    async (f) => {
      const { error } = await sb.from('leads').insert({ ...f, notas: f.notas || null, canal: 'manual', estado: 'contactado', origen: 'manual' });
      if (error) return toast(error.message), false;
      toast('Contacto agregado');
      loadLeads();
      return true;
    }
  )
);

$('[data-new-review]').addEventListener('click', () =>
  openForm(
    'Capturar reseña',
    `<p class="hint">Para reseñas que te mandaron por WhatsApp. Solo publica las que el cliente autorizó.</p>
     <label>Nombre con el que aparece<input name="nombre" required maxlength="80" /></label>
     <label>Estrellas<select name="estrellas"><option>5</option><option>4</option><option>3</option><option>2</option><option>1</option></select></label>
     <label>Sistema<select name="sistema"><option>Sistema residencial</option><option>Sistema comercial</option><option>Sistema industrial</option><option>Servicio eléctrico o clima</option></select></label>
     <label>Reseña<textarea name="texto" rows="3" required minlength="10" maxlength="600"></textarea></label>`,
    async (f) => {
      const { error } = await sb.from('reviews').insert({ ...f, estrellas: Number(f.estrellas), autoriza: true, estado: 'aprobada' });
      if (error) return toast(error.message), false;
      toast('Reseña publicada');
      loadReviews();
      loadStats();
      return true;
    }
  )
);
