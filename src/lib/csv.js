// Celdas de CSV seguras para Excel: una celda que empieza con = + - @ (o tabulador/retorno)
// se abre como fórmula. Se antepone un apóstrofo para que quede como texto.
export function celdaCsv(v) {
  let s = String(v ?? '');
  if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function aCsv(columnas, filas, valor = (fila, col) => fila[col]) {
  return '﻿' + [columnas.join(','), ...filas.map((f) => columnas.map((c) => celdaCsv(valor(f, c))).join(','))].join('\n');
}
