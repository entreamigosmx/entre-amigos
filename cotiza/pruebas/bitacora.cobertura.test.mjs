// Revisión del código de la app: ninguna escritura a préstamos, inversiones o pagos a inversionistas
// se salta la bitácora. Si alguien agrega un updateDoc/setDoc/addDoc/deleteDoc directo, esta prueba falla.
// Correr: node --test bitacora.cobertura.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const lineas = app.split("\n");
const FIN = /(updateDoc|setDoc|addDoc|deleteDoc)\(\s*(doc|collection)\(db,\s*("prestamos"|"inversiones"|"entregas"|col\b)/;
// Única excepción permitida: el cliente liga su propia cuenta a un préstamo (solo clienteUid; las reglas lo limitan).
const PERMITIDA = /updateDoc\(doc\(db, "prestamos", id\), \{ clienteUid: ME\.uid \}\)/;

test("ninguna escritura financiera directa (todas pasan por fUpd/fAdd/fDel con su registro)", () => {
  const malas = lineas.map((l, i) => [i + 1, l]).filter(([, l]) => FIN.test(l) && !PERMITIDA.test(l));
  assert.deepEqual(malas.map(([n, l]) => n + ": " + l.trim().slice(0, 120)), []);
});
test("tampoco por lotes o transacciones sueltas (b.set/b.update/t.set a esas colecciones fuera de bitacora.js)", () => {
  const malas = lineas.filter((l) => /\.(set|update|delete)\(\s*doc\(db,\s*"(prestamos|inversiones|entregas)"/.test(l));
  assert.deepEqual(malas, []);
});
test("ni arrayUnion ni deleteField en cambios financieros (el resultado exacto se calcula antes de guardarlo)", () => {
  const malas = lineas.filter((l) => /f(Upd|Add)\(/.test(l) && /arrayUnion\(|deleteField\(\)/.test(l));
  assert.deepEqual(malas, []);
});
test("se usan los tres caminos con bitácora", () => {
  for (const f of ["fUpd(", "fAdd(", "fDel("]) assert.ok(app.split(f).length > 2, f);
  assert.ok(/import \{ guardarCambio, guardarVarios, crearRegistro, borrarRegistro\b/.test(app));
});
// I-6: ningún cambio a un préstamo existente manda una lista de pagos calculada con la copia del celular.
// Todos usan las funciones de pagos.js, que se aplican dentro de la transacción sobre la lista actual.
test("I-6: todo cambio de pagos en un préstamo existente usa pagos.js (nunca una lista armada con la copia local)", () => {
  const OK = /pagos: (agregaPagos|quitaPago|quitaUltimo|cambiaPago|reemplazaPago)\(/;
  const malas = lineas.map((l, i) => [i + 1, l]).filter(([, l]) => /f(Upd|Varios)\(|cambios: /.test(l) && /\bpagos: /.test(l) && !OK.test(l));
  assert.deepEqual(malas.map(([n, l]) => n + ": " + l.trim().slice(0, 140)), []);
  // Y ya no queda ninguna de las formas anteriores.
  for (const viejo of ["(p.pagos || []).filter((_, k) => k !== Number(i))", "p.pagos.slice(0, -1)", "pagos[Number(i)] = x", ".filter((_, j) => j !== R.i).concat(nuevos)", "{ pagos: junta("])
    assert.ok(!app.includes(viejo), "queda: " + viejo);
});
test("I-6 (misma clase): la lista de préstamos de una inversión (pids) también se calcula con la lista actual", () => {
  const malas = lineas.filter((l) => /fUpd\("inversiones"/.test(l) && /pids: (\[|\(m)/.test(l));
  assert.deepEqual(malas.map((l) => l.trim().slice(0, 140)), []);
});
test("I-4: el comprobante se confirma en la misma transacción que su pago (ya no hay updateDoc suelto a comprobantes con estado confirmado)", () => {
  assert.ok(!/updateDoc\(doc\(db, "comprobantes", [^)]+\), \{ estado: "confirmado"/.test(app));
  assert.ok(app.includes('cid: c.id') && app.includes('juntoComprobante('));
});
