// Bitácora de cambios financieros (reglas v8): cada alta, cambio o borrado de préstamos (y sus pagos),
// inversiones y pagos a inversionistas va junto con su registro exacto; nadie edita ni borra la bitácora.
// Usa las mismas funciones que la app (cotiza/bitacora.js). Solo datos ficticios, en el emulador.
// Correr: npm run test:reglas
import { readFileSync } from "node:fs";
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, collection, writeBatch, runTransaction, serverTimestamp, Timestamp, arrayUnion } from "firebase/firestore";
import { guardarCambio, crearRegistro, borrarRegistro, junta, QUITAR, aplicar, resumenCambio, idBorrado } from "../bitacora.js";

const ADMIN = { email: "jesusreynosoalfaro@gmail.com", email_verified: true };
const FS = { doc, collection, runTransaction, serverTimestamp, setDoc, deleteDoc, writeBatch };
let env;
const adm = () => env.authenticatedContext("adm", ADMIN).firestore();
const ctx = (uid) => env.authenticatedContext(uid, { email: uid + "@ejemplo.test", email_verified: true }).firestore();
const seed = (fn) => env.withSecurityRulesDisabled((c) => fn(c.firestore()));
const leer = async (...ruta) => { let r; await seed(async (db) => { r = await getDoc(doc(db, ...ruta)); }); return r; };
const todaBitacora = async () => { let r; await seed(async (db) => { r = (await getDocs(collection(db, "bitacora"))).docs.map((d) => ({ id: d.id, ...d.data() })); }); return r; };
const ON = (uid) => ({ uid, conBitacora: true });
const PAGO = { monto: 2500, fecha: "2026-12-20", reg: "2026-12-20T18:00:00.000Z" };

before(async () => { env = await initializeTestEnvironment({ projectId: "demo-cotiza", firestore: { rules: readFileSync(process.env.REGLAS || new URL("../firestore.rules", import.meta.url), "utf8") } }); });
after(async () => env && env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed(async (db) => {
    await setDoc(doc(db, "usuarios", "col1"), { nombre: "Colaborador Ficticio", rol: "equipo" });
    await setDoc(doc(db, "usuarios", "cli1"), { nombre: "Cliente Ficticio", rol: "cliente" });
    // Préstamo que ya existía antes de la bitácora (sin campo bit), con una fecha guardada como Timestamp.
    await setDoc(doc(db, "prestamos", "pAdm"), { cliente: "Cliente Ficticio", tipo: "interes", monto: 100000, tasa: 5, inicio: "2026-10-01", por: "adm", clienteUid: "", pagos: [{ monto: 5000, fecha: "2026-11-01", reg: "x" }], noPago: {}, sello: Timestamp.fromMillis(1765000000000) });
    await setDoc(doc(db, "prestamos", "pCol"), { cliente: "Otro Ficticio", tipo: "interes", monto: 20000, tasa: 6, inicio: "2026-10-05", por: "col1", clienteUid: "", pagos: [] });
    await setDoc(doc(db, "prestamos", "pLibre"), { cliente: "Cliente Ficticio", monto: 5000, por: "adm", clienteUid: "", pagos: [] });
    await setDoc(doc(db, "inversiones", "i1"), { uid: "", nombre: "Inversionista Ficticio", tipo: "aporte", monto: 50000, tasa: 2, fecha: "2026-10-01", pids: ["pAdm"] });
    await setDoc(doc(db, "entregas", "e1"), { nombre: "Inversionista Ficticio", dir: "a", monto: 1000, fecha: "2026-11-01", metodo: "transferencia", ref: "", nota: "" });
  });
});

test("aplicar: valores, QUITAR, funciones y campos con punto (como updateDoc)", () => {
  const a = { pagos: [1], pausa: { x: 1 }, noPago: { 2: "a" } };
  const d = aplicar(a, { pagos: junta(2, 3), pausa: QUITAR, "noPago.5": "hoy", nota: "n" });
  assert.deepEqual(d, { pagos: [1, 2, 3], noPago: { 2: "a", 5: "hoy" }, nota: "n" });
  assert.deepEqual(a, { pagos: [1], pausa: { x: 1 }, noPago: { 2: "a" } }, "el original no cambia");
  // Como arrayUnion: un pago idéntico que ya está no se repite (un reintento nunca duplica un pago).
  assert.deepEqual(junta({ b: 2, a: 1 })([{ a: 1, b: 2 }]), [{ a: 1, b: 2 }]);
  assert.deepEqual(junta({ a: 1, b: 3 })([{ a: 1, b: 2 }]).length, 2);
});

test("admin: registrar un pago con su bitácora se guarda, y la bitácora tiene antes y después exactos", async () => {
  await assertSucceeds(guardarCambio(FS, adm(), "prestamos", "pAdm", { pagos: junta(PAGO) }, ON("adm")));
  const p = (await leer("prestamos", "pAdm")).data();
  assert.equal(p.pagos.length, 2);
  const b = (await leer("bitacora", p.bit)).data();
  assert.equal(b.accion, "cambiar"); assert.equal(b.col, "prestamos"); assert.equal(b.doc, "pAdm"); assert.equal(b.por, "adm");
  assert.equal(b.antes.pagos.length, 1); assert.equal(b.despues.pagos.length, 2);
  assert.ok(b.fecha.toMillis() > 0, "fecha del servidor");
  assert.match(resumenCambio(b), /pagos.*\+1 pago/);
});

test("admin: un cambio sin bitácora se rechaza (préstamo, inversión y pago a inversionista)", async () => {
  await assertFails(updateDoc(doc(adm(), "prestamos", "pAdm"), { pagos: arrayUnion(PAGO) }));
  await assertFails(updateDoc(doc(adm(), "prestamos", "pAdm"), { monto: 1 }));
  await assertFails(updateDoc(doc(adm(), "inversiones", "i1"), { monto: 1 }));
  await assertFails(updateDoc(doc(adm(), "entregas", "e1"), { monto: 1 }));
  await assertFails(addDoc(collection(adm(), "prestamos"), { cliente: "X", monto: 1, por: "adm", pagos: [] }));
  await assertFails(addDoc(collection(adm(), "entregas"), { nombre: "X", dir: "a", monto: 1 }));
  await assertFails(deleteDoc(doc(adm(), "prestamos", "pAdm")));
  await assertFails(deleteDoc(doc(adm(), "inversiones", "i1")));
  assert.equal((await leer("prestamos", "pAdm")).data().monto, 100000);
});

test("admin: una bitácora que no coincide con el cambio se rechaza (antes o después falsos, otro documento)", async () => {
  const db = adm();
  const intenta = (entrada, nuevo) => { const b = writeBatch(db); b.set(doc(db, "prestamos", "pAdm"), nuevo); b.set(doc(db, "bitacora", "falsa1"), entrada); return b.commit(); };
  const real = (await leer("prestamos", "pAdm")).data();
  const nuevo = { ...real, monto: 1, bit: "falsa1" };
  const base = { col: "prestamos", doc: "pAdm", accion: "cambiar", por: "adm", fecha: serverTimestamp() };
  await assertFails(intenta({ ...base, antes: { ...real, monto: 100000, pagos: [] }, despues: nuevo }, nuevo)); // antes falso
  await assertFails(intenta({ ...base, antes: real, despues: { ...nuevo, monto: 100000 } }, nuevo)); // después falso
  await assertFails(intenta({ ...base, doc: "pLibre", antes: real, despues: nuevo }, nuevo)); // otro documento
  await assertFails(intenta({ ...base, accion: "crear", antes: real, despues: nuevo }, nuevo)); // acción falsa
  await assertSucceeds(intenta({ ...base, antes: real, despues: nuevo }, nuevo)); // control: la exacta sí pasa
});

test("admin: no puede reusar un registro viejo de bitácora", async () => {
  await guardarCambio(FS, adm(), "prestamos", "pAdm", { nota: "uno" }, ON("adm"));
  const p = (await leer("prestamos", "pAdm")).data();
  await assertFails(setDoc(doc(adm(), "prestamos", "pAdm"), { ...p, nota: "dos" })); // mismo bit
  await assertFails(setDoc(doc(adm(), "prestamos", "pAdm"), { ...p, nota: "dos", bit: "inventado" })); // bit sin registro
});

test("admin: la fecha y el autor de la bitácora no se pueden inventar", async () => {
  const db = adm();
  const real = (await leer("prestamos", "pAdm")).data();
  const nuevo = { ...real, nota: "x", bit: "b2" };
  const intenta = (extra) => { const b = writeBatch(db); b.set(doc(db, "prestamos", "pAdm"), nuevo); b.set(doc(db, "bitacora", "b2"), { col: "prestamos", doc: "pAdm", accion: "cambiar", antes: real, despues: nuevo, por: "adm", fecha: serverTimestamp(), ...extra }); return b.commit(); };
  await assertFails(intenta({ fecha: Timestamp.fromMillis(1700000000000) }));
  await assertFails(intenta({ por: "col1" }));
  await assertFails(intenta({ nota: "campo de más" }));
});

test("colaborador: agrega un pago a su préstamo con bitácora; sin bitácora no; no cambia montos ni préstamos ajenos", async () => {
  const db = ctx("col1");
  await assertSucceeds(guardarCambio(FS, db, "prestamos", "pCol", { pagos: junta(PAGO) }, ON("col1")));
  await assertFails(updateDoc(doc(db, "prestamos", "pCol"), { pagos: arrayUnion({ ...PAGO, reg: "otro" }) }));
  await assertFails(guardarCambio(FS, db, "prestamos", "pCol", { monto: 1 }, ON("col1")));
  await assertFails(guardarCambio(FS, db, "prestamos", "pCol", { pagos: () => [] }, ON("col1"))); // borrar pagos
  await assertFails(guardarCambio(FS, db, "prestamos", "pCol", { pagos: junta({ ...PAGO, reg: "a" }, { ...PAGO, reg: "b" }) }, ON("col1"))); // de uno en uno
  await assertFails(guardarCambio(FS, db, "prestamos", "pAdm", { pagos: junta(PAGO) }, ON("col1")));
  await assertSucceeds(guardarCambio(FS, db, "prestamos", "pCol", { ["noPago.2"]: "2026-12-20" }, ON("col1")));
  const p = (await leer("prestamos", "pCol")).data();
  assert.equal(p.pagos.length, 1); assert.equal(p.monto, 20000); assert.deepEqual(p.noPago, { 2: "2026-12-20" });
  assert.equal((await todaBitacora()).filter((e) => e.por === "col1").length, 2);
});

test("colaborador: no toca inversiones ni pagos a inversionistas aunque escriba bitácora", async () => {
  const db = ctx("col1");
  await assertFails(guardarCambio(FS, db, "inversiones", "i1", { monto: 1 }, ON("col1")));
  await assertFails(crearRegistro(FS, db, "entregas", { nombre: "X", dir: "a", monto: 1 }, ON("col1")));
});

test("crear préstamo, inversión y pago a inversionista exige su bitácora con antes = vacío", async () => {
  const p = await assertSucceeds(crearRegistro(FS, adm(), "prestamos", { cliente: "Nuevo Ficticio", monto: 30000, por: "adm", pagos: [] }, ON("adm")));
  const b = (await leer("bitacora", (await leer("prestamos", p.id)).data().bit)).data();
  assert.equal(b.accion, "crear"); assert.equal(b.antes, null); assert.equal(b.despues.monto, 30000);
  await assertSucceeds(crearRegistro(FS, adm(), "inversiones", { nombre: "Inv", tipo: "aporte", monto: 1000, tasa: 2, fecha: "2026-12-20" }, ON("adm")));
  await assertSucceeds(crearRegistro(FS, adm(), "entregas", { nombre: "Inv", dir: "a", monto: 20, fecha: "2026-12-20" }, ON("adm")));
  await assertSucceeds(crearRegistro(FS, ctx("col1"), "prestamos", { cliente: "Del colaborador", monto: 1000, por: "col1", pagos: [] }, ON("col1")));
  await assertFails(crearRegistro(FS, ctx("col1"), "prestamos", { cliente: "Ajeno", monto: 1000, por: "adm", pagos: [] }, ON("col1")));
});

test("borrar: solo con la copia completa en la bitácora (sirve de papelera)", async () => {
  const antes = (await leer("prestamos", "pAdm")).data();
  await assertSucceeds(borrarRegistro(FS, adm(), "prestamos", "pAdm", ON("adm")));
  assert.equal((await leer("prestamos", "pAdm")).exists(), false);
  const b = (await leer("bitacora", idBorrado("prestamos", "pAdm"))).data();
  assert.equal(b.accion, "borrar"); assert.equal(b.despues, null); assert.deepEqual(b.antes.pagos, antes.pagos); assert.equal(b.antes.monto, 100000);
  // Copia incompleta o que no corresponde: se rechaza.
  const db = adm(); const real = (await leer("inversiones", "i1")).data();
  const bt = writeBatch(db); bt.delete(doc(db, "inversiones", "i1")); bt.set(doc(db, "bitacora", idBorrado("inversiones", "i1")), { col: "inversiones", doc: "i1", accion: "borrar", antes: { ...real, monto: 1 }, despues: null, por: "adm", fecha: serverTimestamp() });
  await assertFails(bt.commit());
  await assertSucceeds(borrarRegistro(FS, adm(), "entregas", "e1", ON("adm")));
  await assertFails(borrarRegistro(FS, ctx("col1"), "prestamos", "pCol", ON("col1"))); // el equipo no borra
});

test("bitácora: nadie la edita ni la borra (admin, colaborador, cliente) y solo el admin la lee", async () => {
  await guardarCambio(FS, adm(), "prestamos", "pAdm", { nota: "x" }, ON("adm"));
  const [e] = await todaBitacora();
  for (const db of [adm(), ctx("col1"), ctx("cli1")]) {
    await assertFails(updateDoc(doc(db, "bitacora", e.id), { por: "nadie" }));
    await assertFails(deleteDoc(doc(db, "bitacora", e.id)));
  }
  await assertSucceeds(getDoc(doc(adm(), "bitacora", e.id)));
  await assertSucceeds(getDocs(collection(adm(), "bitacora")));
  await assertFails(getDoc(doc(ctx("col1"), "bitacora", e.id)));
  await assertFails(getDocs(collection(ctx("cli1"), "bitacora")));
});

test("bitácora: no se pueden meter registros sueltos sin un cambio real", async () => {
  const real = (await leer("prestamos", "pAdm")).data();
  for (const [db, por] of [[adm(), "adm"], [ctx("col1"), "col1"]]) {
    await assertFails(setDoc(doc(db, "bitacora", "suelta_" + por), { col: "prestamos", doc: "pAdm", accion: "cambiar", antes: real, despues: real, por, fecha: serverTimestamp() }));
    await assertFails(setDoc(doc(db, "bitacora", idBorrado("prestamos", "pAdm")), { col: "prestamos", doc: "pAdm", accion: "borrar", antes: real, despues: null, por, fecha: serverTimestamp() }));
  }
  await assertFails(setDoc(doc(ctx("cli1"), "bitacora", "c1"), { col: "prestamos", doc: "pAdm", accion: "cambiar", antes: null, despues: null, por: "cli1", fecha: serverTimestamp() }));
});

test("cliente: puede ligar su cuenta a un préstamo sin cuenta (sin bitácora), pero nada más", async () => {
  const db = ctx("cli1");
  await assertSucceeds(updateDoc(doc(db, "prestamos", "pLibre"), { clienteUid: "cli1" }));
  await assertFails(updateDoc(doc(db, "prestamos", "pLibre"), { monto: 1 }));
  await assertFails(guardarCambio(FS, db, "prestamos", "pLibre", { pagos: junta(PAGO) }, ON("cli1")));
});

test("dos cambios al mismo tiempo en el mismo préstamo: se guardan los dos, cada uno con su registro", async () => {
  const pagos = [1, 2, 3].map((i) => ({ ...PAGO, monto: 1000 * i, reg: "r" + i }));
  await Promise.all(pagos.map((pg) => guardarCambio(FS, adm(), "prestamos", "pAdm", { pagos: junta(pg) }, ON("adm"))));
  const p = (await leer("prestamos", "pAdm")).data();
  assert.equal(p.pagos.length, 4);
  const B = (await todaBitacora()).filter((e) => e.doc === "pAdm");
  assert.equal(B.length, 3);
  // La cadena cuadra: el "antes" de cada registro es el "después" de otro (o el original).
  const largos = B.map((e) => e.antes.pagos.length).sort();
  assert.deepEqual(largos, [1, 2, 3]);
});
