import test from 'node:test';
import assert from 'node:assert/strict';
import { celdaCsv, aCsv } from '../src/lib/csv.js';

test('una celda que parece fórmula se guarda como texto', () => {
  for (const malo of ['=HYPERLINK("http://x","clic")', '+52 656', '-1+1', '@SUM(A1)', '\tx']) {
    assert.ok(celdaCsv(malo).startsWith(`"'`), malo);
  }
});

test('texto normal y números no cambian', () => {
  assert.equal(celdaCsv('Familia Rodríguez'), '"Familia Rodríguez"');
  assert.equal(celdaCsv(-1500), '"-1500"');
  assert.equal(celdaCsv(null), '""');
  assert.equal(celdaCsv('dijo "hola"'), '"dijo ""hola"""');
});

test('arma el archivo con encabezado', () => {
  const csv = aCsv(['nombre', 'monto'], [{ nombre: '=1+1', monto: 10 }]);
  assert.equal(csv, '﻿nombre,monto\n"\'=1+1","10"');
});
