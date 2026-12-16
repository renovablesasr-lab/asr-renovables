#!/usr/bin/env node
// Prueba de punta a punta en celular, con la base simulada (no toca datos reales):
//  1) con el módulo de crédito apagado, el formulario no pregunta ni manda forma de pago
//  2) prendido, aparece la opción y el contacto llega marcado "credito"
//  3) el panel: entrar, ver Ventas, prender un módulo en Ajustes y descargar el CSV sin fórmulas
// Uso: npm run build && node pruebas/flujo.mjs
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const raiz = resolve(import.meta.dirname, '..');
const salida = resolve(raiz, 'revision-movil');
mkdirSync(salida, { recursive: true });
const PUERTO = 4320;
const base = `http://localhost:${PUERTO}`;
const servidor = spawn('npx', ['vite', 'preview', '--port', String(PUERTO), '--strictPort'], { cwd: raiz, stdio: 'ignore' });
for (let i = 0; i < 50; i++) {
  try {
    if ((await fetch(base)).ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 200));
}

const navegador = await chromium.launch();
const pasos = [];
const ok = (t) => (pasos.push(t), console.log('✓', t));

async function sitio({ credito }) {
  const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  const enviados = [];
  const errores = [];
  await ctx.route(/supabase\.co|formsubmit\.co/, (route) => {
    const req = route.request();
    const url = req.url();
    if (url.includes('/rest/v1/settings')) return route.fulfill({ json: [{ clave: 'credito_cfe', activo: credito, datos: {} }] });
    if (url.includes('/rest/v1/leads') && req.method() === 'POST') enviados.push(req.postDataJSON());
    if (req.method() === 'GET') return route.fulfill({ json: [] });
    return route.fulfill({ status: 201, json: { success: 'true' } });
  });
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && errores.push(m.text()));
  page.on('pageerror', (e) => errores.push(String(e)));
  await page.goto(base + '/', { waitUntil: 'load' });
  await page.waitForTimeout(800);
  const casilla = page.locator('[data-credito]');
  await page.locator('.quote').scrollIntoViewIfNeeded();
  await page.fill('#q-name', 'PRUEBA Cliente');
  await page.fill('#q-phone', '6560000000');
  if (credito) {
    assert.equal(await casilla.isVisible(), true, 'la opción de crédito debe verse');
    await page.locator('[data-credito] input').check();
    await page.locator('.quote').screenshot({ path: resolve(salida, 'formulario-credito.png') });
  } else {
    assert.equal(await casilla.isVisible(), false, 'la opción de crédito no debe verse');
  }
  await page.click('.quote button[type=submit]');
  await page.waitForFunction(() => document.querySelector('.quote').classList.contains('is-sent'));
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].forma_pago, credito ? 'credito' : undefined);
  assert.deepEqual(errores, [], 'sin errores en consola (incluye bloqueos de CSP)');
  await ctx.close();
}

async function panel() {
  const ctx = await navegador.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true });
  const errores = [];
  const cambios = [];
  const ahora = new Date().toISOString();
  const user = { id: '00000000-0000-0000-0000-000000000001', aud: 'authenticated', role: 'authenticated', email: 'prueba@example.com', app_metadata: {}, user_metadata: {}, created_at: ahora };
  const mods = [
    { clave: 'credito_cfe', activo: false, integrado: false, titulo: 'Pago a crédito (financiamiento tipo CFE)', descripcion: 'Muestra en el sitio la opción de pagar a crédito.' },
    { clave: 'tienda_online', activo: false, integrado: false, titulo: 'Compras y contrataciones en línea', descripcion: 'Catálogo y pedidos listos. Falta conectar el cobro.' },
  ];
  const leads = [
    { id: 'a1', created_at: ahora, updated_at: ahora, nombre: '=HYPERLINK("http://malo","clic")', telefono: '+526560000001', tipo: 'Residencial', canal: 'formulario', estado: 'nuevo', forma_pago: 'credito', mensaje: '<img src=x onerror=alert(1)>' },
    { id: 'a2', created_at: ahora, updated_at: ahora, nombre: 'Familia Rodríguez', telefono: '6560000002', tipo: 'Residencial', canal: 'whatsapp', estado: 'ganado', monto: 185000, forma_pago: 'contado' },
    { id: 'a3', created_at: ahora, updated_at: ahora, nombre: 'Taller Juárez', telefono: '6560000003', tipo: 'Comercial', canal: 'manual', estado: 'ganado', monto: 420000, forma_pago: 'credito' },
  ];
  await ctx.route(/supabase\.co/, (route) => {
    const req = route.request();
    const url = req.url();
    if (url.includes('/auth/v1/token')) return route.fulfill({ json: { access_token: 'x.y.z', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user } });
    if (url.includes('/auth/v1/user')) return route.fulfill({ json: user });
    if (url.includes('/rpc/is_admin')) return route.fulfill({ json: true });
    if (url.includes('/rpc/admin_stats')) return route.fulfill({ json: { visitas: 40, visitantes: 25, contactos: 3, whatsapp: 4, llamadas: 1, resenas_pendientes: 0, contactos_nuevos: 1, ventas: 605000, por_dia: [], fuentes: [], dispositivos: {} } });
    if (url.includes('/rest/v1/settings')) {
      if (req.method() === 'PATCH') {
        cambios.push({ url, body: req.postDataJSON() });
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fulfill({ json: mods });
    }
    if (url.includes('/rest/v1/leads')) return route.fulfill({ json: leads });
    if (url.includes('/rest/v1/admin_log')) return route.fulfill({ json: [{ created_at: ahora, email: 'prueba@example.com', tabla: 'settings', accion: 'update', despues: { titulo: 'Pago a crédito' } }] });
    return route.fulfill({ json: [] });
  });
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && errores.push(m.text()));
  page.on('pageerror', (e) => errores.push(String(e)));
  let alerta = false;
  page.on('dialog', (d) => ((alerta = true), d.dismiss()));
  await page.goto(base + '/admin.html', { waitUntil: 'load' });
  await page.fill('input[name=email]', 'prueba@example.com');
  await page.fill('input[name=password]', 'no-importa');
  await page.click('[data-login] button');
  await page.waitForSelector('[data-view=panel]:not([hidden])');
  ok('panel: entra con sesión');

  await page.click('[data-tab=ventas]');
  const ventas = await page.locator('[data-panel=ventas]').innerText();
  assert.match(ventas, /\$605,000/);
  assert.match(ventas, /\$420,000/);
  assert.match(ventas, /No integrado todavía/);
  assert.match(ventas, /Apagado/);
  await page.screenshot({ path: resolve(salida, 'panel-ventas.png'), fullPage: true });
  ok('panel: Ventas separa contado y crédito y muestra el módulo como no integrado');

  await page.click('[data-tab=contactos]');
  assert.equal(alerta, false);
  assert.equal(await page.locator('[data-leads] img').count(), 0, 'el texto del contacto no se interpreta como HTML');
  const descarga = page.waitForEvent('download');
  await page.click('[data-csv]');
  const csv = readFileSync(await (await descarga).path(), 'utf8');
  assert.ok(csv.includes(`"'=HYPERLINK`), 'la fórmula queda como texto');
  assert.ok(csv.includes(`"'+526560000001"`));
  ok('panel: CSV sin fórmulas y contactos sin HTML');

  await page.click('[data-tab=ajustes]');
  await page.locator('[data-mod=credito_cfe]').check();
  await page.waitForFunction(() => document.querySelector('[data-mods] .mod.is-on'));
  assert.equal(cambios.length, 1);
  assert.deepEqual(cambios[0].body, { activo: true });
  assert.match(cambios[0].url, /clave=eq\.credito_cfe/);
  await page.screenshot({ path: resolve(salida, 'panel-ajustes.png'), fullPage: true });
  ok('panel: el switch prende el módulo de crédito');
  const desborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(desborde <= 1, `panel sin desborde horizontal (${desborde}px)`);
  assert.deepEqual(errores, [], 'panel sin errores en consola');
  await ctx.close();
}

let falla;
try {
  await sitio({ credito: false });
  ok('sitio: con crédito apagado no pregunta ni manda forma de pago');
  await sitio({ credito: true });
  ok('sitio: con crédito prendido aparece la opción y el contacto llega como "credito"');
  await panel();
} catch (e) {
  falla = e;
} finally {
  await navegador.close();
  servidor.kill();
}
if (falla) {
  console.error('✗', falla.message);
  process.exit(1);
}
console.log(`\n${pasos.length} pruebas pasaron.`);
