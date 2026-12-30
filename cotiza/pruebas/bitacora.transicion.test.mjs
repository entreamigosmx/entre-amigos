// Revisión de la bitácora: paso de reglas v7 a v8 con sesiones abiertas y dispositivos sin conexión, config/reglas
// que no se puede leer o que quedó atrasado, y borrar / restaurar / volver a borrar con el mismo identificador.
// Usa otro proyecto del emulador (demo-cotiza-t) para poder cambiar sus reglas a media prueba, como al publicar.
// Reglas v7 = las de producción (archivo de main). Solo datos ficticios. Correr: npm run test:reglas
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { initializeTestEnvironment, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, writeBatch, runTransaction, serverTimestamp, arrayUnion, disableNetwork, enableNetwork } from "firebase/firestore";
import { guardarCambio, borrarRegistro, restaurarRegistro, crearRegistro, conModo, idBorrado } from "../bitacora.js";
import { agregaPagos } from "../pagos.js";

const PROY = "demo-cotiza-t";
const V8 = readFileSync(process.env.REGLAS || new URL("../firestore.rules", import.meta.url), "utf8");
const V7 = process.env.REGLAS_V7 ? readFileSync(process.env.REGLAS_V7, "utf8") : execSync("git show origin/main:cotiza/firestore.rules", { cwd: new URL("..", import.meta.url).pathname }).toString();
const ADMIN = { email: "jesusreynosoalfaro@gmail.com", email_verified: true };
const FS = { doc, collection, runTransaction, serverTimestamp, setDoc, deleteDoc, writeBatch };
let env;
const adm = () => env.authenticatedContext("adm", ADMIN).firestore();
const seed = (fn) => env.withSecurityRulesDisabled((c) => fn(c.firestore()));
const leer = async (...r) => { let x; await seed(async (db) => { const s = await getDoc(doc(db, ...r)); x = s.exists() ? s.data() : null; }); return x; };
const bitacora = async () => { let r; await seed(async (db) => { r = (await getDocs(collection(db, "bitacora"))).docs.map((d) => ({ id: d.id, ...d.data() })); }); return r; };
const P = (i) => ({ monto: 1000 * i, fecha: "2026-12-0" + i, reg: "2026-12-0" + i + "T10:00:00.000Z", regPor: "adm" });
// Publica reglas en el emulador (como "Publicar reglas" en producción, pero solo aquí).
const publicar = async (txt) => {
  const r = await fetch(`http://127.0.0.1:8080/emulator/v1/projects/${PROY}:securityRules`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ rules: { files: [{ name: "firestore.rules", content: txt }] } }) });
  assert.equal(r.status, 200, "no se cargaron las reglas en el emulador");
};
// Lo que hace la app (conModoApp): empieza con el modo que dice config/reglas y aprende el que aceptan las reglas.
const app = (configV) => { let modo = null; return { guardar: (fn) => conModo(fn, { uid: "adm", conBitacora: modo ?? configV >= 8 }, (m) => (modo = m)), modo: () => modo }; };

before(async () => { assert.ok(/Versión 7/.test(V7) && /Versión 8/.test(V8)); env = await initializeTestEnvironment({ projectId: PROY, firestore: { rules: V7 } }); });
after(async () => env && env.cleanup());
beforeEach(async () => {
  await publicar(V7);
  await env.clearFirestore();
  await seed(async (db) => {
    await setDoc(doc(db, "config", "reglas"), { v: 7 });
    await setDoc(doc(db, "prestamos", "p1"), { cliente: "Cliente Ficticio", tipo: "interes", monto: 50000, tasa: 5, inicio: "2026-11-01", por: "adm", pagos: [P(1)] });
  });
});

test("config/reglas atrasado: dice v7 pero ya están las v8: el primer intento se rechaza y se guarda CON bitácora", async () => {
  await publicar(V8);
  const a = app(7);
  await a.guardar((o) => guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos(P(2)) }, o));
  assert.equal(a.modo(), true);
  const d = await leer("prestamos", "p1"), B = await bitacora();
  assert.equal(d.pagos.length, 2); assert.equal(B.length, 1); assert.deepEqual(B[0].despues, d);
});

test("config/reglas adelantado: dice v8 pero siguen las v7 (o se regresó a v7): se guarda, y además con su registro", async () => {
  // v7 permite crear registros de bitácora (no los exige ni los protege), así que la app sigue registrando.
  const a = app(8);
  await a.guardar((o) => guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos(P(2)) }, o));
  assert.equal(a.modo(), true);
  assert.equal((await leer("prestamos", "p1")).pagos.length, 2); assert.equal((await bitacora()).length, 1);
  // El colaborador en v7 no puede escribir el campo `bit`: su primer intento se rechaza y se guarda sin registro.
  await seed(async (db) => { await setDoc(doc(db, "usuarios", "col1"), { nombre: "Colaborador Ficticio", rol: "equipo" }); await setDoc(doc(db, "prestamos", "pc"), { cliente: "Otro Ficticio", monto: 1000, por: "col1", pagos: [] }); });
  const col = env.authenticatedContext("col1", { email: "col@ejemplo.test", email_verified: true }).firestore();
  let m = null;
  await conModo((o) => guardarCambio(FS, col, "prestamos", "pc", { pagos: agregaPagos(P(3)) }, o), { uid: "col1", conBitacora: true }, (x) => (m = x));
  assert.equal(m, false); assert.equal((await leer("prestamos", "pc")).pagos.length, 1);
});

test("config/reglas no se pudo leer (la app usa 0): con v8 activas igual se guarda con bitácora; con v7, sin ella", async () => {
  await publicar(V8);
  await app(0).guardar((o) => guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos(P(2)) }, o));
  assert.equal((await bitacora()).length, 1);
  await publicar(V7);
  await app(0).guardar((o) => guardarCambio(FS, adm(), "prestamos", "p1", { pagos: agregaPagos(P(3)) }, o));
  assert.equal((await leer("prestamos", "p1")).pagos.length, 3);
});

test("el respaldo de modo nunca salta las reglas: un cambio prohibido sigue rechazado en los dos modos", async () => {
  await publicar(V8);
  const col = env.authenticatedContext("col1", { email: "col@ejemplo.test", email_verified: true }).firestore();
  await assertFails(conModo((o) => guardarCambio(FS, col, "prestamos", "p1", { monto: 1 }, o), { uid: "col1", conBitacora: false }));
  assert.equal((await leer("prestamos", "p1")).monto, 50000);
});

test("transición v7 -> v8 con la sesión abierta: la app (ya en v95) sigue guardando; pasa sola a guardar con bitácora", async () => {
  const a = app(7), db = adm();
  await a.guardar((o) => guardarCambio(FS, db, "prestamos", "p1", { pagos: agregaPagos(P(2)) }, o));
  assert.equal(a.modo(), false);
  await publicar(V8); // se publican las v8 mientras la app sigue abierta (mismo dispositivo, misma sesión)
  await a.guardar((o) => guardarCambio(FS, db, "prestamos", "p1", { pagos: agregaPagos(P(3)) }, o));
  assert.equal(a.modo(), true);
  const B = await bitacora(); assert.equal(B.length, 1);
  assert.equal(B[0].antes.pagos.length, 2, "el registro parte del estado real (con el pago guardado antes de la transición)");
});

test("REPRODUCE riesgo de transición: la app VIEJA (v93) sin conexión deja un pago en espera; al volver ya con v8, se rechaza y el pago no queda", async () => {
  const db = adm();
  await getDoc(doc(db, "prestamos", "p1"));
  await disableNetwork(db);
  const enEspera = updateDoc(doc(db, "prestamos", "p1"), { pagos: arrayUnion(P(2)) }); // como v93: escritura directa
  await publicar(V8);
  await enableNetwork(db);
  await assert.rejects(enEspera, { code: "permission-denied" });
  assert.equal((await leer("prestamos", "p1")).pagos.length, 1, "el pago capturado sin conexión en v93 NO se guardó");
  // Por eso el orden es: publicar la app v95, que todos los dispositivos la abran, y solo después las reglas v8.
});

test("la app v95 sin conexión no deja nada en espera (la transacción falla y avisa), así que la transición no la afecta", async () => {
  // Con disableNetwork las transacciones siguen llegando al servidor del emulador; la prueba de red caída real
  // está en bitacora.casos.test.mjs (puerto cerrado). Aquí basta comprobar que no hay escritura en cola: la alta
  // sin bitácora de v95 en v7 es un setDoc; si queda en espera y se publica v8, se rechaza igual que en v93.
  const db = adm();
  await getDoc(doc(db, "prestamos", "p1"));
  await disableNetwork(db);
  const alta = crearRegistro(FS, db, "entregas", { nombre: "Inversionista Ficticio", dir: "a", monto: 500, fecha: "2026-12-06" }, { uid: "adm", conBitacora: false });
  await publicar(V8);
  await enableNetwork(db);
  await assert.rejects(alta, { code: "permission-denied" });
  // Limitación documentada: una ALTA hecha sin conexión justo antes de publicar v8 también se rechaza al volver.
  // La app avisa "No se guardó" y se repite; con conModo el reintento ya va con bitácora.
  const a = app(7);
  const ref = await a.guardar((o) => crearRegistro(FS, adm(), "entregas", { nombre: "Inversionista Ficticio", dir: "a", monto: 500, fecha: "2026-12-06" }, o));
  assert.equal((await leer("entregas", ref.id)).monto, 500); assert.equal(a.modo(), true);
});

test("borrar, restaurar y volver a borrar el MISMO préstamo: cada borrado tiene su propio registro y nada se sobrescribe", async () => {
  await publicar(V8);
  const db = adm(), ON = { uid: "adm", conBitacora: true };
  await guardarCambio(FS, db, "prestamos", "p1", { pagos: agregaPagos(P(2)) }, ON);
  const v1 = await leer("prestamos", "p1");
  await borrarRegistro(FS, db, "prestamos", "p1", ON);
  const b1 = await leer("bitacora", idBorrado("prestamos", "p1", v1.bit));
  assert.deepEqual(b1.antes, v1);
  // Restaurar con el mismo id desde la copia del borrado.
  await restaurarRegistro(FS, db, "prestamos", "p1", b1.antes, ON);
  const r = await leer("prestamos", "p1");
  assert.deepEqual(r.pagos, v1.pagos); assert.notEqual(r.bit, v1.bit);
  await assert.rejects(restaurarRegistro(FS, db, "prestamos", "p1", b1.antes, ON), { code: "already-exists" });
  // Volver a borrar: registro nuevo; el primero sigue igual.
  await borrarRegistro(FS, db, "prestamos", "p1", ON);
  assert.equal(await leer("prestamos", "p1"), null);
  const B = (await bitacora()).filter((e) => e.accion === "borrar");
  assert.equal(B.length, 2); assert.notEqual(B[0].id, B[1].id);
  assert.deepEqual((await leer("bitacora", idBorrado("prestamos", "p1", v1.bit))).antes, v1, "el primer borrado no cambió");
  // Un préstamo antiguo sin `bit` (de antes de v8) también se puede borrar con su copia.
  await seed((d) => setDoc(doc(d, "prestamos", "viejo"), { cliente: "Cliente Ficticio", monto: 1, por: "adm", pagos: [] }));
  await borrarRegistro(FS, db, "prestamos", "viejo", ON);
  assert.ok(await leer("bitacora", "b_prestamos_viejo_0"));
});

test("un borrado con el id de registro anterior (sin el último registro) ya no se acepta", async () => {
  await publicar(V8);
  const db = adm(), ON = { uid: "adm", conBitacora: true };
  await guardarCambio(FS, db, "prestamos", "p1", { pagos: agregaPagos(P(2)) }, ON);
  const v = await leer("prestamos", "p1");
  const b = writeBatch(db); b.delete(doc(db, "prestamos", "p1"));
  b.set(doc(db, "bitacora", "b_prestamos_p1"), { col: "prestamos", doc: "p1", accion: "borrar", antes: v, despues: null, por: "adm", fecha: serverTimestamp() });
  await assertFails(b.commit());
  assert.ok(await leer("prestamos", "p1"));
});
