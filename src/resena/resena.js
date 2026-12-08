import '@fontsource-variable/sora';
import '@fontsource-variable/inter';
import './resena.css';
import { vid, insert, avisarCorreo, evento, iniciarMedicion, guardarMiResena, combinarResenas, resenasAprobadas } from '../datos.js';

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const star = '<svg aria-hidden="true"><use href="#i-star" /></svg>';
function card(r) {
  const n = Math.max(1, Math.min(5, Number(r.estrellas) || 5));
  return `<figure class="rs-review${r.mia ? ' rs-review--mia' : ''}">${r.mia ? '<span class="rs-review__tag">Tu reseña</span>' : ''}
    <div class="rs-review__stars" aria-label="${n} de 5 estrellas">${star.repeat(n)}</div>
    <blockquote>“${esc(r.texto)}”</blockquote>
    <figcaption><b>${esc(r.nombre)}</b>${r.sistema ? ` · ${esc(r.sistema)}` : ''}</figcaption>
  </figure>`;
}
// las aprobadas se piden desde que abre la página para que la de gracias salga al instante
const aprobadasP = resenasAprobadas().catch(() => []);

const $ = (s, el = document) => el.querySelector(s);
const form = $('[data-form]');
const note = $('[data-note]');
const done = $('[data-done]');

iniciarMedicion();

const etiquetas = { 1: 'Mala', 2: 'Regular', 3: 'Buena', 4: 'Muy buena', 5: '¡Excelente!' };
form.addEventListener('change', (e) => {
  if (e.target.name === 'estrellas') $('[data-star-label]').textContent = etiquetas[e.target.value];
});

const waTexto = (t) => `https://wa.me/526561031243?text=${encodeURIComponent(t)}`;

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if ($('.hp', form).value) return; // bot
  const data = new FormData(form);
  const nombre = String(data.get('nombre') || '').trim();
  const resena = String(data.get('resena') || '').trim();
  const autorizo = data.get('autorizo');
  const estrellas = Number(data.get('estrellas') || 5);
  const sistema = String(data.get('sistema') || '');

  $('#r-name').classList.toggle('is-invalid', !nombre);
  $('#r-msg').classList.toggle('is-invalid', resena.length < 10);
  $('.rs-consent').classList.toggle('is-invalid', !autorizo);
  if (!nombre || resena.length < 10) {
    note.textContent = !nombre ? 'Escribe el nombre con el que quieres aparecer.' : 'Cuéntanos un poco más (mínimo 10 letras).';
    (!nombre ? $('#r-name') : $('#r-msg')).focus();
    return;
  }
  if (!autorizo) {
    note.textContent = 'Marca la casilla para autorizar que publiquemos tu reseña.';
    return;
  }

  const btn = $('button[type="submit"]', form);
  btn.disabled = true;
  note.textContent = 'Enviando…';
  const [guardado, correo] = await Promise.allSettled([
    insert('reviews', { nombre, estrellas, sistema, texto: resena, autoriza: true, vid }),
    avisarCorreo({ _subject: `Nueva reseña ${'★'.repeat(estrellas)} · ${nombre}`, nombre, estrellas, sistema, resena, autoriza_publicar: 'Sí' }),
  ]);
  btn.disabled = false;

  if (guardado.status === 'fulfilled' || correo.status === 'fulfilled') {
    evento('resena', `pagina ${estrellas}`);
    guardarMiResena({ nombre, estrellas, sistema, texto: resena });
    $('[data-reviews]').innerHTML = combinarResenas(await aprobadasP).slice(0, 6).map(card).join('');
    $('[data-done-name]').textContent = nombre.split(' ')[0];
    // sin número: WhatsApp deja elegir a quién mandarlo
    $('[data-share]').href = `https://wa.me/?text=${encodeURIComponent('Yo ya pago menos luz con ASR Renovables ☀️ Instalan paneles solares en Juárez para casas y negocios. Cotiza aquí: https://renovablesasr.com')}`;
    form.hidden = true;
    done.hidden = false;
    document.body.classList.add('is-done');
    scrollTo({ top: 0 });
    done.focus({ preventScroll: true });
  } else {
    // ni servidor ni correo: se ofrece WhatsApp con la reseña ya escrita
    const txt = ['Hola, quiero dejar mi reseña para ASR Renovables.', `Nombre: ${nombre}`, `Calificación: ${'★'.repeat(estrellas)} (${estrellas}/5)`, `Sistema: ${sistema}`, `Reseña: ${resena}`, 'Autorizo publicarla en su sitio.'].join('\n');
    note.textContent = '';
    const a = Object.assign(document.createElement('a'), { href: waTexto(txt), target: '_blank', rel: 'noopener', textContent: 'Enviar por WhatsApp' });
    note.append('No se pudo enviar. Tu reseña ya está lista: ', a, '.');
  }
});
