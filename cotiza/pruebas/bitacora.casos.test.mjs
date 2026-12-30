// Casos difíciles de la bitácora (reglas v8), con las mismas funciones que usa la app (cotiza/bitacora.js):
// concurrencia, pagos duplicados, pérdida de conexión y compatibilidad entre versiones de la app.
// Las pruebas "REPRODUCE" muestran el error con la forma ANTERIOR de la app (v94 y antes; hoy en producción v93):
// deben seguir pasando, porque prueban que el error existía. Que ya quedó corregido en la app lo prueban
// pagos.casos.test.mjs (funciones de la app) y pagos.e2e.test.mjs (la app en el navegador).
// Solo datos ficticios, en el emulador. Correr: npm run test:reglas
import { readFileSync } from "node:fs";
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, writeBatch, runTransaction, serverTimestamp, arrayUnion, disableNetwork, enableNetwork, getFirestore, connectFirestoreEmulator } from "firebase/firestore";
import { initializeApp } from "firebase/app";
import { guardarCambio, crearRegistro, junta } from "../bitacora.js";

const ADMIN = { email: "jesusreynosoalfaro@gmail.com", email_verified: true };
const FS = { doc, collection, runTransaction, serverTimestamp, setDoc, deleteDoc, writeBatch };
let env;
const adm = () => env.authenticatedContext("adm", ADMIN).firestore();
const seed = (fn) => env.withSecurityRulesDisabled((c) => fn(c.firestore()));
const leer = async (...r) => { let x; await seed(async (db) => { x = await getDoc(doc(db, ...r)); }); return x.data(); };
const todos = async () => { let r; await seed(async (db) => { r = (await getDocs(collection(db, "bitacora"))).docs.map((d) => d.data()); }); return r; };
const ON = { uid: "adm", conBitacora: true };
const P = (i, x = {}) => ({ monto: 1000 * i, fecha: "2026-12-0" + i, reg: "2026-12-0" + i + "T10:00:00.000Z", regPor: "adm", ...x });

before(async () => { env = await initializeTestEnvironment({ projectId: "demo-cotiza", firestore: { rules: readFileSync(process.env.REGLAS || new URL("../firestore.rules", import.meta.url), "utf8") } }); });
after(async () => env && env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed((db) => setDoc(doc(db, "prestamos", "p1"), { cliente: "Cliente Ficticio", tipo: "interes", monto: 50000, tasa: 5, inicio: "2026-11-01", por: "adm", pagos: [P(1), P(2)] }));
});

// ---------------- Concurrencia ----------------
test("concurrencia: 5 pagos al mismo tiempo desde 5 'dispositivos': se guardan los 5, cada uno con su registro", async () => {
  await Promise.all([3, 4, 5, 6, 7].map((i) => guardarCambio(FS, adm(), "prestamos", "p1", { pagos: junta(P(i)) }, ON)));
  assert.equal((await leer("prestamos", "p1")).pagos.length, 7);
  assert.equal((await todos()).length, 5);
});

test("REPRODUCE I-6 (forma anterior): quitar un pago con la copia local del celular borra también un pago que entró desde otro dispositivo", async () => {
  // El iPhone del dueño ve [P1, P2]. Mientras, otro dispositivo confirma un comprobante (P3).
  const vista = (await leer("prestamos", "p1")).pagos;
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: junta(P(3)) }, ON);
  // "Quitar P2" como lo hace hoy la app: manda la lista calculada con su copia vieja.
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: vista.filter((_, k) => k !== 1) }, ON);
  const quedo = (await leer("prestamos", "p1")).pagos.map((x) => x.monto);
  assert.deepEqual(quedo, [1000], "con la forma anterior se pierde P3 (confirma el hallazgo I-6)");
  // Con la bitácora el pago perdido queda registrado y se puede recuperar.
  const B = await todos();
  assert.ok(B.some((e) => e.antes.pagos.some((x) => x.monto === 3000) && !e.despues.pagos.some((x) => x.monto === 3000)), "la bitácora muestra cuándo y quién quitó P3");
});

// ---------------- Duplicados ----------------
test("duplicados: el mismo pago enviado dos veces (reintento o doble toque, mismo reg) se guarda una sola vez", async () => {
  await Promise.all([guardarCambio(FS, adm(), "prestamos", "p1", { pagos: junta(P(3)) }, ON), guardarCambio(FS, adm(), "prestamos", "p1", { pagos: junta(P(3)) }, ON)]);
  assert.equal((await leer("prestamos", "p1")).pagos.filter((x) => x.reg === P(3).reg).length, 1);
});

test("duplicados válidos: dos pagos distintos con el mismo monto y la misma fecha (dos depósitos) se guardan los dos", async () => {
  const a = P(3, { reg: "2026-12-03T10:00:00.000Z" }), b = P(3, { reg: "2026-12-03T10:05:00.000Z" });
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: junta(a) }, ON);
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: junta(b) }, ON);
  assert.equal((await leer("prestamos", "p1")).pagos.filter((x) => x.monto === 3000).length, 2, "no se deben bloquear: el dueño confirmó casos válidos");
});

test("REPRODUCE I-4 (forma anterior): un comprobante sin 'reg' confirmado dos veces agrega dos pagos", async () => {
  // Como la app antes: pg.reg = c.reg || ahora. Si el comprobante no trae reg, cada confirmación crea uno distinto.
  const confirmar = (ahora) => ({ monto: 2500, fecha: "2026-12-05", reg: ahora, regPor: "adm", nota: "Avisado por el cliente" });
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: junta(confirmar("2026-12-05T10:00:00.000Z")) }, ON);
  await guardarCambio(FS, adm(), "prestamos", "p1", { pagos: junta(confirmar("2026-12-05T10:00:03.000Z")) }, ON);
  assert.equal((await leer("prestamos", "p1")).pagos.filter((x) => x.monto === 2500).length, 2, "confirma el hallazgo I-4");
});

// ---------------- Pérdida de conexión ----------------
test("sin conexión: un cambio (transacción) falla con error y no deja nada a medias; se puede repetir después", async () => {
  // Un dispositivo sin internet: su conexión apunta a un puerto cerrado (nunca llega al servidor).
  const sinRed = getFirestore(initializeApp({ projectId: "demo-cotiza", apiKey: "demo" }, "sin-red"));
  connectFirestoreEmulator(sinRed, "127.0.0.1", 1);
  const r = await Promise.race([guardarCambio(FS, sinRed, "prestamos", "p1", { pagos: junta(P(3)) }, ON).then(() => "guardó", (e) => "error " + e.code), new Promise((ok) => setTimeout(() => ok("sigue esperando"), 20000))]);
  assert.notEqual(r, "guardó");
  assert.equal((await leer("prestamos", "p1")).pagos.length, 2, "nada a medias");
  assert.equal((await todos()).length, 0, "ningún registro suelto");
  // Al volver la conexión el usuario lo repite y se guarda completo.
  await assertSucceeds(guardarCambio(FS, adm(), "prestamos", "p1", { pagos: junta(P(3)) }, ON));
  assert.equal((await todos()).length, 1);
});

test("sin conexión: una alta (lote) espera en el dispositivo y al volver se guarda completa (documento + registro, o nada)", async () => {
  const db = adm();
  await getDoc(doc(db, "prestamos", "p1"));
  await disableNetwork(db);
  const alta = crearRegistro(FS, db, "entregas", { nombre: "Inversionista Ficticio", dir: "a", monto: 500, fecha: "2026-12-06" }, ON);
  await new Promise((r) => setTimeout(r, 800));
  assert.equal((await todos()).length, 0, "mientras no hay conexión no llega nada al servidor");
  await enableNetwork(db);
  const ref = await alta;
  assert.equal((await leer("entregas", ref.id)).monto, 500);
  const B = await todos(); assert.equal(B.length, 1); assert.equal(B[0].doc, ref.id);
});

// ---------------- Compatibilidad entre versiones ----------------
test("versiones: la app vieja (v93) con reglas v8 no puede cambiar pagos (error, sin pérdida); la v94 sí", async () => {
  // v93 escribe directo con arrayUnion, sin registro.
  await assertFails(updateDoc(doc(adm(), "prestamos", "p1"), { pagos: arrayUnion(P(3)) }));
  // v94 en modo anterior (si no supiera que las reglas ya son v8) tampoco: no hay escrituras sin registro.
  await assertFails(guardarCambio(FS, adm(), "prestamos", "p1", { pagos: junta(P(3)) }, { uid: "adm", conBitacora: false }));
  assert.equal((await leer("prestamos", "p1")).pagos.length, 2, "no se perdió ni se agregó nada");
  await assertSucceeds(guardarCambio(FS, adm(), "prestamos", "p1", { pagos: junta(P(3)) }, ON));
});
