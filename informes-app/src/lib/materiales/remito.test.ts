import test from "node:test";
import assert from "node:assert/strict";
import { interpretarCantidadRemito, parsearLineasRemito } from "./remito";

test("un número válido se respeta", () => {
  assert.deepEqual(interpretarCantidadRemito(12), { cantidad: 12, leida: true });
});

test("una cantidad que llega como texto se interpreta (antes quedaba en 1)", () => {
  assert.deepEqual(interpretarCantidadRemito("10"), { cantidad: 10, leida: true });
  assert.deepEqual(interpretarCantidadRemito("10 u."), { cantidad: 10, leida: true });
  assert.deepEqual(interpretarCantidadRemito("x 4"), { cantidad: 4, leida: true });
  assert.deepEqual(interpretarCantidadRemito("2,5"), { cantidad: 3, leida: true });
});

test("sin número legible se devuelve 1 pero marcado como no leído", () => {
  assert.deepEqual(interpretarCantidadRemito(null), { cantidad: 1, leida: false });
  assert.deepEqual(interpretarCantidadRemito(undefined), { cantidad: 1, leida: false });
  assert.deepEqual(interpretarCantidadRemito("varios"), { cantidad: 1, leida: false });
  assert.deepEqual(interpretarCantidadRemito(0), { cantidad: 1, leida: false });
  assert.deepEqual(interpretarCantidadRemito(-3), { cantidad: 1, leida: false });
});

test("un 1 que realmente dice el remito sí cuenta como leído", () => {
  assert.deepEqual(interpretarCantidadRemito(1), { cantidad: 1, leida: true });
});

test("parsearLineasRemito descarta líneas vacías, valida la categoría y marca la cantidad dudosa", () => {
  const r = parsearLineasRemito([
    { descripcion: " Cámara domo IP 4MP ", cantidad: "6", categoriaEquipo: "camara_cctv" },
    { descripcion: "", cantidad: 3 },
    { descripcion: "Cable UTP", cantidad: null, categoriaEquipo: "inventada" },
    null,
  ]);
  assert.equal(r.length, 2);
  assert.deepEqual([r[0].descripcion, r[0].cantidad, r[0].cantidadLeida, r[0].categoriaEquipo], ["Cámara domo IP 4MP", 6, true, "camara_cctv"]);
  assert.deepEqual([r[1].cantidad, r[1].cantidadLeida, r[1].categoriaEquipo], [1, false, "otro"]);
});

test("parsearLineasRemito con algo que no es lista devuelve vacío", () => {
  assert.deepEqual(parsearLineasRemito(undefined), []);
  assert.deepEqual(parsearLineasRemito("hola"), []);
});

test("parsearLineasRemito lee marca/modelo, N° de serie y etiqueta cuando el remito los trae", () => {
  const r = parsearLineasRemito([
    { descripcion: "Switch 24p", cantidad: 1, marcaModelo: " Cisco  C9200 ", numeroSerie: "FOC1234ABCD", etiquetaYpf: "YPF-00456" },
    { descripcion: "Cable UTP", cantidad: 10 },
    { descripcion: "UPS", cantidad: 1, numeroSerie: 12345, etiquetaYpf: null },
  ]);
  assert.deepEqual([r[0].marcaModelo, r[0].numeroSerie, r[0].etiquetaYpf], ["Cisco C9200", "FOC1234ABCD", "YPF-00456"]);
  assert.deepEqual([r[1].marcaModelo, r[1].numeroSerie, r[1].etiquetaYpf], ["", "", ""]);
  // un valor que no es texto no se inventa
  assert.deepEqual([r[2].numeroSerie, r[2].etiquetaYpf], ["", ""]);
});
