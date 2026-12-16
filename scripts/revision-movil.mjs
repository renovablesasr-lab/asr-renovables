#!/usr/bin/env node
// Auto revisión del sitio en celular. Construye, abre cada página en varios teléfonos,
// mide lo que se puede medir (desbordes, botones chicos, letra chica, errores) y toma capturas
// para la revisión visual. No escribe nada en la base de datos: todas las llamadas se simulan.
//
//   node scripts/revision-movil.mjs                 revisa el build local (dist/)
//   node scripts/revision-movil.mjs --credito       con el módulo de pago a crédito prendido
//   node scripts/revision-movil.mjs --url https://renovablesasr.com   revisa el sitio en vivo (solo lectura)
//
// Sale con código 1 si hay errores. El reporte queda en revision-movil/reporte.md
import { createRequire } from 'node:module';
import { spawn, execSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Falta Playwright. Instálalo con: npm i -D playwright && npx playwright install chromium');
  process.exit(2);
}

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : null);
const raiz = resolve(import.meta.dirname, '..');
const salida = resolve(raiz, 'revision-movil');
const PUERTO = 4319;
const externo = opt('url');
const base = (externo || `http://localhost:${PUERTO}`).replace(/\/$/, '');

const TELEFONOS = [
  { nombre: 'chico-320', width: 320, height: 568 },
  { nombre: 'iphone-se-375', width: 375, height: 667 },
  { nombre: 'iphone-390', width: 390, height: 844 },
  { nombre: 'android-412', width: 412, height: 915 },
];
const PAGINAS = [
  { nombre: 'inicio', ruta: '/' },
  { nombre: 'resena', ruta: '/resena.html' },
  { nombre: 'panel', ruta: '/admin.html' },
  { nombre: 'privacidad', ruta: '/aviso-privacidad.html' },
];

// límites: lo que es error (rompe) y lo que es aviso (revisar a ojo)
const TOQUE_MIN = 24; // menos de esto no se puede tocar bien (WCAG 2.2)
const TOQUE_IDEAL = 44; // tamaño cómodo para el dedo
const LETRA_MIN = 11;

let servidor;
if (!externo) {
  if (!flag('sin-build') || !existsSync(resolve(raiz, 'dist'))) execSync('npm run build', { cwd: raiz, stdio: 'ignore' });
  servidor = spawn('npx', ['vite', 'preview', '--port', String(PUERTO), '--strictPort'], { cwd: raiz, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(base)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
}

mkdirSync(salida, { recursive: true });
const navegador = await chromium.launch();
const hallazgos = [];
const anota = (nivel, tel, pag, texto) => hallazgos.push({ nivel, tel, pag, texto });

try {
  for (const tel of TELEFONOS) {
    const ctx = await navegador.newContext({
      viewport: { width: tel.width, height: tel.height },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      reducedMotion: 'reduce',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    });
    // nada llega a la base ni al correo: todo se simula
    await ctx.route(/supabase\.co|formsubmit\.co/, (route) => {
      const url = route.request().url();
      if (externo && route.request().method() === 'GET') return route.continue();
      if (url.includes('/rest/v1/settings')) {
        return route.fulfill({ json: [{ clave: 'credito_cfe', activo: flag('credito'), datos: {} }, { clave: 'tienda_online', activo: false, datos: {} }] });
      }
      if (url.includes('/rest/v1/reviews') && route.request().method() === 'GET') {
        return route.fulfill({ json: [{ nombre: 'Familia Rodríguez', estrellas: 5, sistema: 'Sistema residencial', texto: 'Nuestro recibo bajó muchísimo desde el primer bimestre. Muy recomendados.', destacada: true }] });
      }
      return route.fulfill({ status: 200, json: {} });
    });

    for (const pag of PAGINAS) {
      const page = await ctx.newPage();
      const consola = [];
      page.on('console', (m) => m.type() === 'error' && consola.push(m.text()));
      page.on('pageerror', (e) => consola.push(String(e)));
      const resp = await page.goto(base + pag.ruta, { waitUntil: 'load' }).catch((e) => ({ error: e }));
      if (!resp || resp.error || !resp.ok()) {
        anota('error', tel.nombre, pag.nombre, `La página no abrió (${resp?.error?.message || resp?.status()})`);
        await page.close();
        continue;
      }
      await page.waitForTimeout(900);
      // recorre la página para disparar lo que aparece al bajar
      await page.evaluate(async () => {
        for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight) {
          scrollTo(0, y);
          await new Promise((r) => setTimeout(r, 60));
        }
        scrollTo(0, 0);
      });
      await page.waitForTimeout(300);

      const m = await page.evaluate(
        ({ TOQUE_MIN, TOQUE_IDEAL, LETRA_MIN }) => {
          const vw = document.documentElement.clientWidth;
          const visible = (el) => {
            const cs = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0 || r.width === 0 || r.height === 0) return false;
            if (el.closest('[hidden], [aria-hidden="true"], dialog:not([open]), .hp, .sr')) return false;
            return true;
          };
          const quien = (el) => {
            const t = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
            return `<${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''}> “${t}”`;
          };
          const out = { desborde: document.documentElement.scrollWidth - vw, fuera: [], toqueMal: [], toqueChico: [], letra: [], zoomIos: [], rotas: [], sinAlt: 0 };

          // un ancestro que recorta o desliza en horizontal hace que salirse del ancho sea intencional
          const recortado = (el) => {
            for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
              if (['hidden', 'clip', 'auto', 'scroll'].includes(getComputedStyle(p).overflowX)) return true;
            }
            return false;
          };
          for (const el of document.querySelectorAll('body *')) {
            if (!visible(el)) continue;
            const r = el.getBoundingClientRect();
            if ((r.right > vw + 2 || r.left < -2) && r.width <= vw * 3 && !recortado(el) && getComputedStyle(el).position !== 'fixed') {
              if (out.fuera.length < 8) out.fuera.push(`${quien(el)} se sale ${Math.round(Math.max(r.right - vw, -r.left))}px`);
            }
          }

          for (const el of document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button], summary')) {
            if (!visible(el)) continue;
            let r = el.getBoundingClientRect();
            // radios y casillas: cuenta el área de su etiqueta
            if (el.matches('input[type=radio], input[type=checkbox]') && el.closest('label')) r = el.closest('label').getBoundingClientRect();
            // enlaces dentro de un párrafo: basta la altura de línea
            const enTexto = el.matches('a') && el.parentElement && /^(P|SPAN|LI|SMALL|B)$/.test(el.parentElement.tagName) && el.parentElement.textContent.trim().length > el.textContent.trim().length + 12;
            const menor = Math.min(r.width, r.height);
            if (menor < TOQUE_MIN && !enTexto) out.toqueMal.push(`${quien(el)} ${Math.round(r.width)}×${Math.round(r.height)}`);
            else if (menor < TOQUE_IDEAL && !enTexto) out.toqueChico.push(`${quien(el)} ${Math.round(r.width)}×${Math.round(r.height)}`);
            if (el.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]), select, textarea') && parseFloat(getComputedStyle(el).fontSize) < 16) {
              out.zoomIos.push(`${quien(el)} ${getComputedStyle(el).fontSize}`);
            }
          }

          const vistos = new Set();
          const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          while (w.nextNode()) {
            const el = w.currentNode.parentElement;
            if (!el || vistos.has(el) || !w.currentNode.textContent.trim() || !visible(el)) continue;
            vistos.add(el);
            const px = parseFloat(getComputedStyle(el).fontSize);
            if (px < LETRA_MIN && out.letra.length < 8) out.letra.push(`${quien(el)} ${px}px`);
          }

          for (const img of document.images) {
            if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) out.rotas.push(img.getAttribute('src'));
            if (!img.hasAttribute('alt')) out.sinAlt++;
          }
          out.viewport = document.querySelector('meta[name=viewport]')?.content || '';
          return out;
        },
        { TOQUE_MIN, TOQUE_IDEAL, LETRA_MIN }
      );

      const A = (nivel, texto) => anota(nivel, tel.nombre, pag.nombre, texto);
      if (m.desborde > 1) A('error', `La página se desliza de lado ${m.desborde}px (desborde horizontal)`);
      m.fuera.forEach((t) => A(m.desborde > 1 ? 'error' : 'aviso', `Se sale de la pantalla: ${t}`));
      m.toqueMal.forEach((t) => A('error', `Botón demasiado chico para tocar: ${t}`));
      m.toqueChico.slice(0, 6).forEach((t) => A('aviso', `Botón menor a ${TOQUE_IDEAL}px: ${t}`));
      m.letra.forEach((t) => A('aviso', `Letra menor a ${LETRA_MIN}px: ${t}`));
      [...new Set(m.zoomIos)].forEach((t) => A('aviso', `Campo con letra menor a 16px (iPhone hace zoom al escribir): ${t}`));
      m.rotas.forEach((t) => A('error', `Imagen rota: ${t}`));
      if (m.sinAlt) A('aviso', `${m.sinAlt} imágenes sin texto alternativo`);
      if (!/width=device-width/.test(m.viewport)) A('error', 'Falta la etiqueta viewport para celular');
      [...new Set(consola)].slice(0, 5).forEach((t) => A('error', `Error en consola: ${t.slice(0, 220)}`));

      await page.screenshot({ path: resolve(salida, `${pag.nombre}-${tel.nombre}-arriba.png`) });
      if (tel.nombre === 'iphone-390') await page.screenshot({ path: resolve(salida, `${pag.nombre}-${tel.nombre}-completa.jpg`), fullPage: true, type: 'jpeg', quality: 70 });
      await page.close();
    }
    await ctx.close();
  }
} finally {
  await navegador.close();
  servidor?.kill();
}

const errores = hallazgos.filter((h) => h.nivel === 'error');
const avisos = hallazgos.filter((h) => h.nivel === 'aviso');
const agrupa = (lista) => {
  const g = new Map();
  for (const h of lista) {
    const k = `${h.pag}: ${h.texto}`;
    g.set(k, [...(g.get(k) || []), h.tel]);
  }
  return [...g].map(([k, tels]) => `- ${k} _(${tels.length === TELEFONOS.length ? 'todos' : tels.join(', ')})_`).join('\n') || '- Ninguno';
};
const reporte = `# Revisión móvil · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}

Sitio: ${base}${flag('credito') ? ' · con pago a crédito prendido' : ''}
Teléfonos: ${TELEFONOS.map((t) => `${t.width}px`).join(', ')} · Páginas: ${PAGINAS.map((p) => p.nombre).join(', ')}

## Errores (${errores.length})
${agrupa(errores)}

## Avisos (${avisos.length})
${agrupa(avisos)}

Capturas en \`revision-movil/\`. Falta la revisión visual a ojo: ver la skill \`revision-movil\`.
`;
writeFileSync(resolve(salida, 'reporte.md'), reporte);
writeFileSync(resolve(salida, 'reporte.json'), JSON.stringify(hallazgos, null, 2));
console.log(reporte);
process.exit(errores.length ? 1 : 0);
