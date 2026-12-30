// I-6 (pagos que se pierden con dos dispositivos a la vez) e I-4 (movimientos duplicados): CORREGIDO.
// Usa las MISMAS funciones que la app (cotiza/pagos.js + cotiza/bitacora.js) contra el emulador con las reglas v8
// del repositorio. Las pruebas que REPRODUCEN el error con la forma anterior están en bitacora.casos.test.mjs
// (nombre "REPRODUCE ...").
// Solo datos ficticios, en el emulador. Correr: npm run test:reglas
import { readFileSync } from "node:fs";
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocs, setDoc, deleteDoc, collection, writeBatch, runTransaction, serverTimestamp, getFirestore, connectFirestoreEmulator } from "firebase/firestore";
import { initializeApp } from "firebase/app";
import { guardarCambio, guardarVarios } from "../bitacora.js";
import { agregaPagos, quitaPago, quitaUltimo, cambiaPago, reemplazaPago, revisaIds, coincidencias, ubicaPago } from "../pagos.js";

const ADMIN = { email: "jesusreynosoalfaro@gmail.com", email_verified: true };
const FS = { doc, collection, runTransaction, serverTimestamp, setDoc, deleteDoc, writeBatch };
let env;
const adm = () => env.authenticatedContext("adm", ADMIN).firestore();
const seed = (fn) => env.withSecurityRulesDisabled((c) => fn(c.firestore()));
const leer = async (...r) => { let x; await seed(async (db) => { const s = await getDoc(doc(db, ...r)); x = s.exists() ? s.data() : null; }); return x; };
const bitacora = async () => { let r; await seed(async (db) => { r = (await getDocs(collection(db, "bitacora"))).docs.map((d) => ({ id: d.id, ...d.data() })); }); return r; };
const ON = { uid: "adm", conBitacora: true };
const P = (i, x = {}) => ({ monto: 1000 * i, fecha: "2026-12-" + String(i).padStart(2, "0"), reg: "2026-12-" + String(i).padStart(2, "0") + "T10:00:00.000Z", regPor: "adm", ...x });
const montos = async (id = "p1") => (await leer("prestamos", id)).pagos.map((x) => x.monto);
const codigo = (pr) => pr.then(() => "guardó", (e) => e.code);
// Comprobante del cliente (archivo ficticio; las reglas no permiten cambiar el archivo después).
const COMP = { pid: "p1", por: "cli", estado: "por revisar", monto: 2500, fecha: "2026-12-15", nota: "", data: "data:image/png;base64,iVBORw0KGgo=", mime: "image/png", creado: "2026-12-15T09:00:00.000Z" };
// Igual que la app (juntoComprobante en app.js).
const juntoComp = (db, cid, reg) => ({ ref: doc(db, "comprobantes", cid), cambios: { estado: "confirmado", reg, revisado: "2026-12-15T12:00:00.000Z" },
  valida: (d) => { if (!d) throw Object.assign(new Error("no existe"), { code: "not-found" }); if (d.estado && d.estado !== "por revisar") throw Object.assign(new Error("ya revisado"), { code: "ya-revisado" }); } });
// Igual que la app al tocar "Confirmar, sí lo recibí".
const confirmar = (db, cid, reg) => {
  const pg = { monto: 2500, fecha: "2026-12-15", reg, regPor: "adm", nota: "Avisado por el cliente", cid };
  return guardarVarios(FS, db, [{ col: "prestamos", id: "p1", cambios: (antes) => ((antes.pagos || []).some((x) => x.cid === cid) ? null : { pagos: agregaPagos(pg) }) }], { ...ON, junto: [juntoComp(db, cid, reg)] });
};

before(async () => { env = await initializeTestEnvironment({ projectId: "demo-cotiza", firestore: { rules: readFileSync(process.env.REGLAS || new URL("../firestore.rules", import.meta.url), "utf8") } }); });
after(async () => env && env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  const base = { tipo: "interes", monto: 50000, tasa: 5, inicio: "2026-11-01", por: "adm" };
  await seed(async (db) => {
    await setDoc(doc(db, "prestamos", "p1"), { cliente: "Cliente Ficticio", ...base, pagos: [P(1), P(2)] });
    await setDoc(doc(db, "prestamos", "p2"), { cliente: "Cliente Ficticio", ...base, monto: 20000, pagos: [] });
  });
});

// ============ I-6 CORREGIDO ============
test("I-6 CORREGIDO Quitar: con un pago que entró desde otro dispositivo, se quita solo el elegido", async () => {
  const vista = (await leer("prestamos", "p1")).pagos;          // lo que veía el iPhone: [P1, P2]
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos(P(3)) }, ON); // otro dispositivo
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: quitaPago(vista[1], 1) }, ON);
  assert.deepEqual(await montos(), [1000, 3000]);
});

test("I-6 CORREGIDO Quitar y agregar AL MISMO TIEMPO (20 repeticiones): nunca se pierde el pago nuevo", async () => {
  for (let n = 0; n < 20; n++) {
    await seed((db) => setDoc(doc(db, "prestamos", "p1"), { cliente: "Cliente Ficticio", tipo: "interes", monto: 50000, tasa: 5, inicio: "2026-11-01", por: "adm", pagos: [P(1), P(2)] }));
    const vista = (await leer("prestamos", "p1")).pagos;
    await Promise.all([
      guardarCambio(FS, adm(), "prestamos", "p1", { pagos: quitaPago(vista[1], 1) }, ON),
      guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos(P(3)) }, ON),
    ]);
    assert.deepEqual((await montos()).sort(), [1000, 3000], "repetición " + n);
  }
});

test("I-6 CORREGIDO Corregir: corregir un pago mientras entra otro guarda los dos cambios", async () => {
  const vista = (await leer("prestamos", "p1")).pagos;
  await Promise.all([
    guardarCambio(FS, adm(), "prestamos", "p1", { pagos: cambiaPago(vista[0], 0, { ...vista[0], monto: 1100, editado: "x", editPor: "adm" }) }, ON),
    guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos(P(4)) }, ON),
  ]);
  const d = await leer("prestamos", "p1");
  assert.deepEqual(d.pagos.map((x) => x.monto).sort(), [1100, 2000, 4000]);
  assert.equal(d.pagos.find((x) => x.monto === 1100).reg, P(1).reg, "el pago corregido conserva su identificador");
});

test("I-6 CORREGIDO mismo pago desde dos dispositivos: uno se guarda y el otro avisa (pago-cambio); nada se pisa", async () => {
  const vista = (await leer("prestamos", "p1")).pagos;
  const r = await Promise.all([
    codigo(guardarCambio(FS, adm(), "prestamos", "p1", { pagos: cambiaPago(vista[0], 0, { ...vista[0], monto: 1111 }) }, ON)),
    codigo(guardarCambio(FS, adm(), "prestamos", "p1", { pagos: cambiaPago(vista[0], 0, { ...vista[0], monto: 1222 }) }, ON)),
  ]);
  assert.deepEqual(r.sort(), ["guardó", "pago-cambio"]);
  const m = await montos();
  assert.equal(m.length, 2); assert.ok(m.includes(1111) !== m.includes(1222), "quedó exactamente una de las dos correcciones");
  assert.equal((await bitacora()).length, 1, "un solo cambio registrado");
});

test("I-6 CORREGIDO mismo pago: uno lo corrige y otro lo quita al mismo tiempo: gana uno, el otro avisa", async () => {
  const vista = (await leer("prestamos", "p1")).pagos;
  const r = await Promise.all([
    codigo(guardarCambio(FS, adm(), "prestamos", "p1", { pagos: cambiaPago(vista[1], 1, { ...vista[1], monto: 2222 }) }, ON)),
    codigo(guardarCambio(FS, adm(), "prestamos", "p1", { pagos: quitaPago(vista[1], 1) }, ON)),
  ]);
  assert.deepEqual(r.sort(), ["guardó", "pago-cambio"]);
  const m = await montos();
  assert.ok(m[0] === 1000 && (m.length === 1 || (m.length === 2 && m[1] === 2222)), JSON.stringify(m));
});

test("I-6 CORREGIDO pagos diferentes al mismo tiempo (corregir P1 y quitar P2): se aplican los dos", async () => {
  const vista = (await leer("prestamos", "p1")).pagos;
  await Promise.all([
    guardarCambio(FS, adm(), "prestamos", "p1", { pagos: cambiaPago(vista[0], 0, { ...vista[0], monto: 1500 }) }, ON),
    guardarCambio(FS, adm(), "prestamos", "p1", { pagos: quitaPago(vista[1], 1) }, ON),
  ]);
  assert.deepEqual(await montos(), [1500]);
  assert.equal((await bitacora()).length, 2);
});

test("I-6 CORREGIDO Deshacer: borra el último pago que se veía, no uno que entró después", async () => {
  const vista = (await leer("prestamos", "p1")).pagos;
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos(P(3)) }, ON);
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: quitaUltimo(vista) }, ON);
  assert.deepEqual(await montos(), [1000, 3000]);
});

test("I-6 CORREGIDO Repartir un pago ya registrado: todo en una transacción, sin perder el pago que entró en medio", async () => {
  const vista = (await leer("prestamos", "p1")).pagos;
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos(P(3)) }, ON);
  // P2 ($2,000) se reparte: $500 se queda en p1 y $1,500 va a p2 (como la app: el primero conserva el reg).
  const base = { fecha: P(2).fecha, regPor: "adm", nota: "Repartido" };
  await guardarVarios(FS, adm(), [
    { col: "prestamos", id: "p1", cambios: { pagos: reemplazaPago(vista[1], 1, [{ ...base, reg: P(2).reg, monto: 500 }]) } },
    { col: "prestamos", id: "p2", cambios: { pagos: agregaPagos({ ...base, reg: P(2).reg + "r2", monto: 1500 }) } },
  ], ON);
  assert.deepEqual(await montos("p1"), [1000, 3000, 500]);
  assert.deepEqual(await montos("p2"), [1500]);
  const B = await bitacora(); assert.equal(B.length, 3, "agregar P3 + un registro por cada préstamo del reparto");
});

test("I-6 CORREGIDO Repartir es todo o nada: si un préstamo ya no existe, no se cambia ninguno", async () => {
  const vista = (await leer("prestamos", "p1")).pagos;
  const r = await codigo(guardarVarios(FS, adm(), [
    { col: "prestamos", id: "p1", cambios: { pagos: reemplazaPago(vista[1], 1, [{ ...vista[1], monto: 500 }]) } },
    { col: "prestamos", id: "no-existe", cambios: { pagos: agregaPagos(P(9)) } },
  ], ON));
  assert.equal(r, "not-found");
  assert.deepEqual(await montos("p1"), [1000, 2000]);
  assert.equal((await bitacora()).length, 0);
});

test("I-6 pagos antiguos SIN reg: se identifican por todos sus campos; idénticos ambiguos no afectan a los demás", async () => {
  const viejo = { monto: 700, fecha: "2026-10-01" };
  await seed((db) => setDoc(doc(db, "prestamos", "p1"), { cliente: "Cliente Ficticio", tipo: "interes", monto: 50000, tasa: 5, inicio: "2026-11-01", por: "adm", pagos: [viejo, { ...viejo }, P(1), { monto: 800, fecha: "2026-10-02" }] }));
  const vista = (await leer("prestamos", "p1")).pagos;
  // Quitar uno de dos idénticos: queda exactamente uno; el resto queda igual campo por campo.
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: quitaPago(vista[1], 1) }, ON);
  let d = (await leer("prestamos", "p1")).pagos;
  assert.deepEqual(d, [viejo, P(1), { monto: 800, fecha: "2026-10-02" }]);
  // Corregir el de $800 (sin reg) funciona; si otro dispositivo ya lo cambió, avisa y no toca nada.
  const v2 = (await leer("prestamos", "p1")).pagos;
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: cambiaPago(v2[2], 2, { ...v2[2], monto: 850 }) }, ON);
  assert.equal(await codigo(guardarCambio(FS, adm(), "prestamos", "p1", { pagos: quitaPago(v2[2], 2) }, ON)), "pago-cambio");
  d = (await leer("prestamos", "p1")).pagos;
  assert.deepEqual(d, [viejo, P(1), { monto: 850, fecha: "2026-10-02" }], "ningún pago antiguo recibió campos nuevos");
});

test("I-6 identificador: único y estable (corregir conserva reg; un reg repetido se vuelve único; reintentos no duplican)", async () => {
  // Estable: editar no cambia reg.
  const v = (await leer("prestamos", "p1")).pagos;
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: cambiaPago(v[0], 0, { ...v[0], monto: 1234, reg: "otro" }) }, ON);
  assert.equal((await leer("prestamos", "p1")).pagos[0].reg, P(1).reg);
  // Único: dos dispositivos registran distinto pago con la misma hora exacta.
  const mismaHora = "2026-12-20T10:00:00.000Z";
  await Promise.all([
    guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos({ monto: 10, fecha: "2026-12-20", reg: mismaHora, regPor: "a" }) }, ON),
    guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos({ monto: 20, fecha: "2026-12-20", reg: mismaHora, regPor: "b" }) }, ON),
  ]);
  const d = (await leer("prestamos", "p1")).pagos;
  assert.equal(d.length, 4); assert.equal(revisaIds(d).repetidos, 0);
  assert.deepEqual(d.filter((x) => x.reg.startsWith(mismaHora)).map((x) => x.reg).sort(), [mismaHora, mismaHora + "-2"]);
  // Reintento del mismo pago: no se duplica.
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos(P(5)) }, ON);
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos(P(5)) }, ON);
  assert.equal((await leer("prestamos", "p1")).pagos.length, 5);
});

test("I-6 al azar: 4 dispositivos, 40 operaciones mezcladas a la vez; ningún pago nuevo se pierde y los reg siguen únicos", async () => {
  let semilla = 7; const azar = () => ((semilla = (semilla * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const agregados = [], quitados = new Set(), ops = [];
  for (let n = 0; n < 40; n++) {
    const v = (await leer("prestamos", "p1")).pagos, t = azar();
    if (t < 0.5 || v.length < 2) { const x = { monto: 100 + n, fecha: "2026-12-21", reg: "2026-12-21T00:00:" + String(n).padStart(2, "0") + ".000Z", regPor: "d" + (n % 4) }; agregados.push(x.reg); ops.push({ pagos: agregaPagos(x) }); }
    else if (t < 0.75) { const k = Math.floor(azar() * v.length); quitados.add(v[k].reg); ops.push({ pagos: quitaPago(v[k], k) }); }
    else { const k = Math.floor(azar() * v.length); ops.push({ pagos: cambiaPago(v[k], k, { ...v[k], nota: "c" + n }) }); }
    if (ops.length === 4 || n === 39) { await Promise.all(ops.map((c) => codigo(guardarCambio(FS, adm(), "prestamos", "p1", c, ON)))); ops.length = 0; }
  }
  const d = (await leer("prestamos", "p1")).pagos, regs = new Set(d.map((x) => x.reg));
  for (const r of agregados) if (!quitados.has(r)) assert.ok(regs.has(r), "se perdió el pago " + r);
  assert.equal(revisaIds(d).repetidos, 0);
  // La bitácora explica cada estado: el último registro coincide con el documento.
  const fin = await leer("prestamos", "p1"), B = await bitacora();
  assert.deepEqual(B.find((e) => e.id === fin.bit).despues, fin);
});

// ============ I-4 CORREGIDO ============
test("I-4 CORREGIDO comprobante confirmado dos veces seguidas: un solo pago con su cid; la segunda avisa", async () => {
  await seed((db) => setDoc(doc(db, "comprobantes", "c1"), COMP));
  await confirmar(adm(), "c1", "2026-12-15T12:00:00.000Z");
  assert.equal(await codigo(confirmar(adm(), "c1", "2026-12-15T12:00:05.000Z")), "ya-revisado");
  const d = await leer("prestamos", "p1");
  assert.equal(d.pagos.filter((x) => x.cid === "c1").length, 1);
  assert.equal((await leer("comprobantes", "c1")).estado, "confirmado");
});

test("I-4 CORREGIDO confirmaciones simultáneas desde dos dispositivos: un solo pago", async () => {
  await seed((db) => setDoc(doc(db, "comprobantes", "c1"), COMP));
  const r = await Promise.all([confirmar(adm(), "c1", "2026-12-15T12:00:00.000Z"), confirmar(adm(), "c1", "2026-12-15T12:00:00.500Z")].map(codigo));
  assert.deepEqual(r.sort(), ["guardó", "ya-revisado"]);
  assert.equal((await leer("prestamos", "p1")).pagos.filter((x) => x.cid === "c1").length, 1);
  assert.equal((await bitacora()).length, 1);
});

test("I-4 CORREGIDO comprobante y pago van juntos: si el comprobante ya fue rechazado, no se agrega el pago", async () => {
  await seed((db) => setDoc(doc(db, "comprobantes", "c1"), { ...COMP, estado: "rechazado", motivo: "No llegó" }));
  assert.equal(await codigo(confirmar(adm(), "c1", "2026-12-15T12:00:00.000Z")), "ya-revisado");
  assert.deepEqual(await montos(), [1000, 2000]);
  assert.equal((await bitacora()).length, 0);
});

test("I-4 CORREGIDO a medias de antes (pago con cid ya puesto, comprobante sin marcar): se marca sin agregar otro pago", async () => {
  await seed(async (db) => {
    await setDoc(doc(db, "comprobantes", "c1"), COMP);
    await setDoc(doc(db, "prestamos", "p1"), { cliente: "Cliente Ficticio", tipo: "interes", monto: 50000, tasa: 5, inicio: "2026-11-01", por: "adm", pagos: [P(1), { monto: 2500, fecha: "2026-12-15", reg: "x", cid: "c1" }] });
  });
  await confirmar(adm(), "c1", "2026-12-15T12:00:00.000Z");
  assert.equal((await leer("prestamos", "p1")).pagos.length, 2);
  assert.equal((await leer("comprobantes", "c1")).estado, "confirmado");
});

test("I-4 CORREGIDO reintento y pérdida de conexión: sin red falla sin dejar nada a medias; al repetir queda un solo pago", async () => {
  await seed((db) => setDoc(doc(db, "comprobantes", "c1"), COMP));
  const sinRed = getFirestore(initializeApp({ projectId: "demo-cotiza", apiKey: "demo" }, "sin-red-i4"));
  connectFirestoreEmulator(sinRed, "127.0.0.1", 1);
  const r = await Promise.race([codigo(confirmar(sinRed, "c1", "2026-12-15T12:00:00.000Z")), new Promise((ok) => setTimeout(() => ok("sigue esperando"), 20000))]);
  assert.notEqual(r, "guardó");
  assert.equal((await leer("comprobantes", "c1")).estado, "por revisar"); assert.deepEqual(await montos(), [1000, 2000]);
  await confirmar(adm(), "c1", "2026-12-15T12:01:00.000Z");
  assert.equal(await codigo(confirmar(adm(), "c1", "2026-12-15T12:01:00.000Z")), "ya-revisado", "el reintento no duplica");
  assert.equal((await leer("prestamos", "p1")).pagos.filter((x) => x.cid === "c1").length, 1);
});

test("I-4 CORREGIDO confirmar repartido entre dos préstamos: todo en una transacción y una sola vez", async () => {
  await seed((db) => setDoc(doc(db, "comprobantes", "c1"), COMP));
  const reparto = (db) => guardarVarios(FS, db, [
    { col: "prestamos", id: "p1", cambios: (a) => ((a.pagos || []).some((x) => x.cid === "c1") ? null : { pagos: agregaPagos({ monto: 1000, fecha: "2026-12-15", reg: "r0", cid: "c1" }) }) },
    { col: "prestamos", id: "p2", cambios: (a) => ((a.pagos || []).some((x) => x.cid === "c1") ? null : { pagos: agregaPagos({ monto: 1500, fecha: "2026-12-15", reg: "r0r2", cid: "c1" }) }) },
  ], { ...ON, junto: [juntoComp(db, "c1", "r0")] });
  const r = await Promise.all([codigo(reparto(adm())), codigo(reparto(adm()))]);
  assert.deepEqual(r.sort(), ["guardó", "ya-revisado"]);
  assert.deepEqual(await montos("p1"), [1000, 2000, 1000]); assert.deepEqual(await montos("p2"), [1500]);
});

test("I-4 depósitos legítimos con el mismo monto y fecha se guardan los dos (solo hay aviso en pantalla)", async () => {
  const a = { monto: 3000, fecha: "2026-12-03", reg: "2026-12-03T10:00:00.000Z", regPor: "adm" }, b = { ...a, reg: "2026-12-03T10:05:00.000Z" };
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos(a) }, ON);
  assert.equal(coincidencias((await leer("prestamos", "p1")).pagos, 3000, "2026-12-03").length, 1, "la app avisa antes de capturar el segundo");
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos(b) }, ON);
  assert.equal((await leer("prestamos", "p1")).pagos.filter((x) => x.monto === 3000).length, 2);
});

test("I-4 cuatro pares históricos validados (equivalentes ficticios): ninguna operación los marca, cambia ni junta", async () => {
  // Mismo monto y fecha, reg distinto: el mismo caso que los 4 pares que el dueño confirmó válidos el 9 dic.
  // Montos y fechas inventados: los datos reales no van en el repositorio.
  const par = (m, f, k) => [{ monto: m, fecha: f, reg: f + "T1" + k + ":00:00.000Z", regPor: "adm" }, { monto: m, fecha: f, reg: f + "T1" + k + ":30:00.000Z", regPor: "adm" }];
  const H = [...par(1500, "2026-07-01", 1), ...par(2500, "2026-07-02", 2), ...par(3500, "2026-07-03", 3), ...par(4500, "2026-07-04", 4)];
  await seed((db) => setDoc(doc(db, "prestamos", "p1"), { cliente: "Cliente Ficticio", tipo: "interes", monto: 50000, tasa: 5, inicio: "2026-11-01", por: "adm", pagos: [...H, P(1)] }));
  const v = (await leer("prestamos", "p1")).pagos;
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos(P(5)) }, ON);
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: cambiaPago(v[8], 8, { ...v[8], monto: 1001 }) }, ON);
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: quitaUltimo((await leer("prestamos", "p1")).pagos) }, ON);
  assert.deepEqual((await leer("prestamos", "p1")).pagos.slice(0, 8), H, "los 8 pagos históricos siguen idénticos, campo por campo");
});

// ============ Funciones puras (sin emulador) ============
test("pagos.js: ubicaPago avisa si el pago ya no está o cambió; agregaPagos no repite cid ni pagos idénticos", () => {
  const L = [P(1), P(2)];
  assert.equal(ubicaPago(L, P(2), 1), 1);
  assert.throws(() => ubicaPago(L, P(3), 0), { code: "pago-cambio" });
  assert.throws(() => ubicaPago(L, { ...P(2), monto: 9 }, 1), { code: "pago-cambio" });
  assert.equal(agregaPagos({ ...P(3), cid: "c" }, { ...P(4), cid: "c" }, P(1))(L).length, 3);
  assert.deepEqual(quitaUltimo([])(L), L);
});

test("I-6 (misma clase) inversiones: ligar la inversión a dos préstamos al mismo tiempo deja los dos; quitar uno no borra el otro", async () => {
  await seed((db) => setDoc(doc(db, "inversiones", "i1"), { uid: "", nombre: "Inversionista Ficticio", tipo: "aporte", monto: 10000, tasa: 2, fecha: "2026-10-01", pids: ["p0"] }));
  const liga = (id) => guardarCambio(FS, adm(), "inversiones", "i1", { pids: (a) => [...new Set([...(a || []), id])] }, ON);
  await Promise.all([liga("p1"), liga("p2")]);
  assert.deepEqual((await leer("inversiones", "i1")).pids.sort(), ["p0", "p1", "p2"]);
  await Promise.all([guardarCambio(FS, adm(), "inversiones", "i1", { pids: (a) => (a || []).filter((x) => x !== "p0") }, ON), liga("p3")]);
  assert.deepEqual((await leer("inversiones", "i1")).pids.sort(), ["p1", "p2", "p3"]);
});
