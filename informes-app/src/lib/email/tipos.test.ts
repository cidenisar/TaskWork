import test from "node:test";
import assert from "node:assert/strict";
import { TIPOS_EMAIL, emailAplicaATipo, normalizarTipos } from "./tipos";

test("null recibe todos los tipos", () => {
  assert.equal(emailAplicaATipo(null, "riesgo_viaje"), true);
  assert.equal(emailAplicaATipo(undefined, "racks"), true);
});

test("un array recibe solo los tipos elegidos", () => {
  assert.equal(emailAplicaATipo(["racks", "salas"], "racks"), true);
  assert.equal(emailAplicaATipo(["racks", "salas"], "riesgo_viaje"), false);
});

test("un array vacío no recibe ninguno", () => {
  assert.equal(emailAplicaATipo([], "informe_tecnico"), false);
});

test("normalizarTipos descarta ids inválidos y repetidos y respeta el orden del catálogo", () => {
  assert.deepEqual(normalizarTipos(["salas", "inventado", "racks", "salas"]), ["salas", "racks"]);
});

test("normalizarTipos con todos los tipos devuelve null (todos)", () => {
  assert.equal(normalizarTipos(TIPOS_EMAIL.map((t) => t.id)), null);
});

test("normalizarTipos sin ninguno devuelve array vacío", () => {
  assert.deepEqual(normalizarTipos([]), []);
});
