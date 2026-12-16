// Guarda contactos, reseñas, visitas y clics en Supabase (REST, sin librerías).
import { SUPABASE_URL, SUPABASE_KEY, NOTIFY_TO, NOTIFY_CC } from './config.js';

export const dbOn = Boolean(SUPABASE_URL && SUPABASE_KEY);
const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' };

// visitante anónimo (sin cookies de terceros): un id aleatorio en este navegador
export const vid = (() => {
  try {
    let v = localStorage.getItem('asr_vid');
    if (!v) localStorage.setItem('asr_vid', (v = crypto.randomUUID?.() || String(Math.random()).slice(2)));
    return v;
  } catch {
    return 'anon';
  }
})();

export async function insert(tabla, fila, { keepalive = false } = {}) {
  if (!dbOn) throw new Error('sin base de datos');
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${tabla}`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'return=minimal' },
    body: JSON.stringify(fila),
    keepalive,
  });
  if (!res.ok) throw new Error(`${tabla}: ${res.status}`);
}

export async function resenasAprobadas() {
  if (!dbOn) return [];
  const q = 'select=nombre,estrellas,sistema,texto,destacada,aprobada_at&order=destacada.desc,aprobada_at.desc&limit=12';
  const res = await fetch(`${SUPABASE_URL}/rest/v1/reviews?${q}`, { headers });
  return res.ok ? res.json() : [];
}

// módulos que se prenden y apagan desde el panel (Ajustes): crédito CFE, tienda en línea…
// Si la base no responde, todo queda apagado.
let _modulos;
export function modulos() {
  if (!dbOn) return Promise.resolve({});
  return (_modulos ||= fetch(`${SUPABASE_URL}/rest/v1/settings?select=clave,activo,datos`, { headers })
    .then((r) => (r.ok ? r.json() : []))
    .then((filas) => Object.fromEntries(filas.map((f) => [f.clave, f])))
    .catch(() => ({})));
}

// copia por correo (no bloquea: si FormSubmit no está activado, el dato ya quedó guardado)
export async function avisarCorreo(payload) {
  if (!NOTIFY_TO) throw new Error('sin correo');
  const res = await fetch(`https://formsubmit.co/ajax/${NOTIFY_TO}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ ...payload, _template: 'table', ...(NOTIFY_CC ? { _cc: NOTIFY_CC } : {}) }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || String(json.success) !== 'true') throw new Error(json.message || res.status);
}

/* ---------- visitas y clics ---------- */
function fuente() {
  const p = new URLSearchParams(location.search);
  const utm = p.get('utm_source') || (p.get('gclid') && 'google-ads') || (p.get('fbclid') && 'facebook');
  if (utm) return utm.toLowerCase().slice(0, 100);
  if (!document.referrer) return 'directo';
  try {
    const h = new URL(document.referrer).hostname.replace(/^www\./, '');
    if (h === location.hostname.replace(/^www\./, '')) return 'interno';
    if (/google\./.test(h)) return 'google';
    if (/bing\./.test(h)) return 'bing';
    if (/facebook\.|fb\./.test(h)) return 'facebook';
    if (/instagram\./.test(h)) return 'instagram';
    if (/whatsapp|wa\.me/.test(h)) return 'whatsapp';
    if (/t\.co|twitter|x\.com/.test(h)) return 'x';
    if (/tiktok/.test(h)) return 'tiktok';
    return h.slice(0, 100);
  } catch {
    return 'otro';
  }
}

const dispositivo = () => (matchMedia('(max-width: 640px)').matches ? 'movil' : matchMedia('(max-width: 1024px)').matches ? 'tablet' : 'escritorio');
export const origenVisita = fuente();

export function evento(tipo, detalle = '') {
  insert('events', { vid, tipo, detalle: String(detalle).slice(0, 200) }, { keepalive: true }).catch(() => {});
}

export function iniciarMedicion() {
  if (!dbOn || navigator.webdriver) return;
  // una visita por pestaña y página (recargar no cuenta doble)
  const key = `asr_visit_${location.pathname}`;
  try {
    if (!sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, '1');
      insert('visits', {
        vid,
        path: location.pathname.slice(0, 300),
        referrer: document.referrer.slice(0, 500) || null,
        fuente: origenVisita,
        utm_campaign: new URLSearchParams(location.search).get('utm_campaign')?.slice(0, 100) || null,
        dispositivo: dispositivo(),
      }).catch(() => {});
    }
  } catch {}
  // clics a WhatsApp, llamadas y correo en cualquier parte de la página
  document.addEventListener(
    'click',
    (e) => {
      const a = e.target.closest?.('a[href]');
      if (!a) return;
      const href = a.getAttribute('href');
      const donde = (a.closest('section[id], footer, header, .fab, .menu')?.id || a.closest('footer, header, .fab, .menu')?.className || '').toString().split(' ')[0];
      if (href.startsWith('https://wa.me')) evento('whatsapp', donde);
      else if (href.startsWith('tel:')) evento('llamada', `${href.slice(4)} ${donde}`);
      else if (href.startsWith('mailto:')) evento('correo', donde);
    },
    { capture: true }
  );
}

/* ---------- la reseña propia, guardada en este navegador ----------
   Quien deja su reseña la ve de inmediato, primero y junto a las aprobadas.
   Para los demás visitantes solo aparece cuando ASR la aprueba en el panel. */
const MIAS = 'asr_mis_resenas';

export function guardarMiResena(r) {
  try {
    const prev = JSON.parse(localStorage.getItem(MIAS) || '[]');
    localStorage.setItem(MIAS, JSON.stringify([{ ...r, mia: true, fecha: Date.now() }, ...prev].slice(0, 3)));
  } catch {}
}

export function misResenas() {
  try {
    return JSON.parse(localStorage.getItem(MIAS) || '[]').filter((r) => r && r.texto);
  } catch {
    return [];
  }
}

// las propias primero; si ASR ya la aprobó, se muestra una sola vez (la aprobada)
export function combinarResenas(aprobadas) {
  const textos = new Set(aprobadas.map((r) => String(r.texto).trim()));
  const mias = misResenas().filter((r) => !textos.has(String(r.texto).trim()));
  return [...mias, ...aprobadas];
}
