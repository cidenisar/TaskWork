import test from "node:test";
import assert from "node:assert/strict";
import {
  saldoLinea,
  resumenLote,
  puedeEditarLote,
  puedeBorrarLote,
  puedeCorregirMovimientos,
  validarDevolucion,
  cantidadUsable,
  validarCantidadesLinea,
  bateriaDesdeJson,
} from "./lotes";

const linea = (id: string, sacada: number, usada = 0, devuelta = 0) => ({ id, descripcion: `item ${id}`, cantidadSacada: sacada, cantidadUsada: usada, cantidadDevuelta: devuelta });

test("el saldo es sacado menos usado menos devuelto", () => {
  assert.equal(saldoLinea(linea("a", 10, 6, 1)), 3);
  assert.equal(saldoLinea(linea("a", 10)), 10);
  assert.equal(saldoLinea(linea("a", 10, 10)), 0);
});

test("el saldo nunca es negativo aunque los datos estén mal", () => {
  assert.equal(saldoLinea(linea("a", 2, 5)), 0);
});

test("un lote se cierra cuando todas las líneas quedan en 0", () => {
  assert.equal(resumenLote([linea("a", 4, 4), linea("b", 2, 1, 1)]).estado, "cerrado");
  assert.equal(resumenLote([linea("a", 4, 4), linea("b", 2, 1)]).estado, "abierto");
});

test("sinMovimientos solo si nada se usó ni se devolvió", () => {
  assert.equal(resumenLote([linea("a", 4), linea("b", 2)]).sinMovimientos, true);
  assert.equal(resumenLote([linea("a", 4), linea("b", 2, 0, 1)]).sinMovimientos, false);
  const r = resumenLote([linea("a", 10, 3, 2), linea("b", 5)]);
  assert.deepEqual([r.sacadas, r.usadas, r.devueltas, r.saldo], [15, 3, 2, 10]);
});

test("el superusuario y el administrador siempre pueden editar y borrar", () => {
  for (const rol of ["superusuario", "admin"] as const) {
    assert.equal(puedeEditarLote(rol, false, false), true);
    assert.equal(puedeBorrarLote(rol, false, false), true);
  }
});

test("el creador solo puede mientras nadie movió nada; un técnico ajeno nunca", () => {
  assert.equal(puedeEditarLote("tecnico", true, true), true);
  assert.equal(puedeEditarLote("tecnico", true, false), false);
  assert.equal(puedeEditarLote("tecnico", false, true), false);
  assert.equal(puedeEditarLote("supervisor", false, true), false);
});

test("corregir lo usado/devuelto es solo de administrador y superusuario", () => {
  assert.equal(puedeCorregirMovimientos("superusuario"), true);
  assert.equal(puedeCorregirMovimientos("admin"), true);
  assert.equal(puedeCorregirMovimientos("supervisor"), false);
  assert.equal(puedeCorregirMovimientos("tecnico"), false);
});

test("una devolución válida ignora las líneas en 0", () => {
  const r = validarDevolucion([linea("a", 10, 6), linea("b", 3)], [{ lineaId: "a", cantidad: 4 }, { lineaId: "b", cantidad: 0 }]);
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.items.map((i) => [i.linea.id, i.cantidad]), [["a", 4]]);
});

test("no se puede devolver más que el saldo", () => {
  const r = validarDevolucion([linea("a", 10, 6)], [{ lineaId: "a", cantidad: 5 }]);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /solo quedan 4/);
});

test("devolver sin indicar nada, con decimales o una línea ajena se rechaza", () => {
  assert.equal(validarDevolucion([linea("a", 3)], []).ok, false);
  assert.equal(validarDevolucion([linea("a", 3)], [{ lineaId: "a", cantidad: 0 }]).ok, false);
  assert.equal(validarDevolucion([linea("a", 3)], [{ lineaId: "a", cantidad: 1.5 }]).ok, false);
  assert.equal(validarDevolucion([linea("a", 3)], [{ lineaId: "zzz", cantidad: 1 }]).ok, false);
  assert.equal(validarDevolucion([linea("a", 3)], [{ lineaId: "a", cantidad: 1 }, { lineaId: "a", cantidad: 1 }]).ok, false);
});

test("lo usable nunca supera el saldo", () => {
  assert.equal(cantidadUsable(linea("a", 10, 8), 5), 2);
  assert.equal(cantidadUsable(linea("a", 10), 4), 4);
  assert.equal(cantidadUsable(linea("a", 10), 0), 0);
  assert.equal(cantidadUsable(linea("a", 10), Number.NaN), 0);
});

test("validar cantidades editadas a mano", () => {
  assert.equal(validarCantidadesLinea({ cantidadSacada: 5, cantidadUsada: 2, cantidadDevuelta: 3 }), null);
  assert.match(validarCantidadesLinea({ cantidadSacada: 5, cantidadUsada: 3, cantidadDevuelta: 3 }) ?? "", /superar/);
  assert.match(validarCantidadesLinea({ cantidadSacada: 0, cantidadUsada: 0, cantidadDevuelta: 0 }) ?? "", /al menos 1/);
  assert.match(validarCantidadesLinea({ cantidadSacada: 2.5, cantidadUsada: 0, cantidadDevuelta: 0 }) ?? "", /enteros/);
  assert.match(validarCantidadesLinea({ cantidadSacada: 5, cantidadUsada: -1, cantidadDevuelta: 0 }) ?? "", /negativos/);
});

test("bateriaDesdeJson tolera datos incompletos o inválidos", () => {
  assert.equal(bateriaDesdeJson(null).bateriaCantidad, null);
  const b = bateriaDesdeJson({ bateriaCantidad: 4.4, bateriaDestino: "ups", alimentadoPorTipo: "equipo_individual", bateriaOrigen: "xx" });
  assert.equal(b.bateriaCantidad, 4);
  assert.equal(b.bateriaDestino, "ups");
  assert.equal(b.bateriaOrigen, null);
  // vínculo incompleto (tipo sin id) se descarta
  assert.equal(b.alimentadoPorTipo, null);
});
