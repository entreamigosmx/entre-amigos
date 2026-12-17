// Expedientes, estados de documentos, Base64 roto, migración de expedientes y compatibilidad con documentos
// históricos. Pruebas directas contra Firestore (emulador) con cotiza/firestore.rules. Solo datos ficticios.
// Correr: npm run test:reglas
import { readFileSync } from "node:fs";
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, addDoc, deleteField, writeBatch, runTransaction } from "firebase/firestore";
import { JPG, PNG, PDF, HTML, SVG, CORRUPTOS } from "./fixtures.mjs";
import { migrarExpediente, copiable } from "../expedientes.js";
import { safeData } from "../archivos.js";

const ADMIN = { email: "jesusreynosoalfaro@gmail.com", email_verified: true };
let env;
const ctx = (uid) => env.authenticatedContext(uid, { email: uid + "@ejemplo.test", email_verified: true }).firestore();
const adm = () => env.authenticatedContext("adm", ADMIN).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const seed = (fn) => env.withSecurityRulesDisabled((c) => fn(c.firestore()));
const leerSinReglas = (ruta) => { let r; return seed(async (db) => { r = await getDoc(doc(db, ...ruta)); }).then(() => r); };
const FS = { collection, doc, getDocs, getDoc, runTransaction, deleteField };
const OPC = { valido: copiable(safeData) };

before(async () => { env = await initializeTestEnvironment({ projectId: "demo-cotiza", firestore: { rules: readFileSync(process.env.REGLAS || new URL("../firestore.rules", import.meta.url), "utf8") } }); });
after(async () => env && env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed(async (db) => {
    await setDoc(doc(db, "usuarios", "cli1"), { nombre: "Cliente Ficticio", rol: "cliente", docs: { ine_f: "aprobado", ine_r: "rechazado", domicilio: "pendiente", constancia: "noaplica" } });
    await setDoc(doc(db, "usuarios", "otro"), { nombre: "Ajeno Ficticio", rol: "cliente" });
    await setDoc(doc(db, "prestamos", "pCli1"), { cliente: "Cliente Ficticio", monto: 10000, por: "adm", clienteUid: "cli1", pagos: [] });
    const E = (k, x) => setDoc(doc(db, "expedientes", "cli1", "archivos", k), { data: JPG, mime: "image/jpeg", nombre: k, fecha: "2026-11-01", fechaDoc: "", nota: "", por: "cli1", ...x });
    await E("ine_f", { estado: "aprobado", por: "adm" });
    await E("ine_r", { estado: "rechazado", nota: "Borrosa" });
    await E("domicilio", { estado: "pendiente" });
    await setDoc(doc(db, "expedientes", "cli1", "archivos", "constancia"), { estado: "noaplica", nota: "", fecha: "2026-11-01", por: "adm" });
  });
});
const sube = (x = {}) => ({ data: PNG, mime: "image/png", nombre: "nuevo.png", fecha: "2026-12-17", fechaDoc: "", estado: "pendiente", nota: "", por: "cli1", ...x });
const E = (k) => doc(ctx("cli1"), "expedientes", "cli1", "archivos", k);
// Como lo hace la app: el documento y su estado en usuarios.docs van en un solo lote.
const lote = (db, uid, k, estado, escribe) => { const b = writeBatch(db); escribe(b, doc(db, "expedientes", uid, "archivos", k)); if (!uid.startsWith("p_")) b.update(doc(db, "usuarios", uid), { ["docs." + k]: estado === null ? deleteField() : estado }); return b.commit(); };
const cliJ = (k, x = {}, quien = "cli1") => lote(ctx(quien), "cli1", k, "pendiente", (b, r) => b.set(r, sube(x)));
const admJ = (uid, k, estado, escribe) => lote(adm(), uid, k, estado, escribe);
const leerU = async (uid = "cli1") => (await leerSinReglas(["usuarios", uid])).data();

// ---- 3. El cliente no sustituye documentos aprobados ni "no aplica" ----
test("Cliente: NO sustituye un documento aprobado", () => assertFails(cliJ("ine_f")));
test("Cliente: NO sustituye un documento marcado como no aplica", () => assertFails(cliJ("constancia")));
test("Cliente: NO puede cambiar solo el estado de un aprobado", () => assertFails(lote(ctx("cli1"), "cli1", "ine_f", "pendiente", (b, r) => b.update(r, { estado: "pendiente" }))));
test("Cliente: sí reemplaza un documento rechazado", () => assertSucceeds(cliJ("ine_r")));
test("Cliente: sí reemplaza uno pendiente", () => assertSucceeds(cliJ("domicilio")));
test("Cliente: no puede subirlo como aprobado", async () => { await borrarAdm("domicilio"); await assertFails(lote(ctx("cli1"), "cli1", "domicilio", "aprobado", (b, r) => b.set(r, sube({ estado: "aprobado" })))); });
test("Cliente: no puede escribir la nota del administrador", () => assertFails(cliJ("ine_r", { nota: "Aprobado por Jesús" })));
test("Cliente: no puede agregar campos extra", () => assertFails(cliJ("ine_r", { revisado: true })));
test("Cliente: no puede firmar como otra persona", () => assertFails(cliJ("ine_r", { por: "adm" })));
test("Cliente: no sube tipos que solo maneja el administrador (factura)", () => assertFails(cliJ("factura")));
test("Cliente: no toca el expediente de otro", () => assertFails(cliJ("ine_r", { por: "otro" }, "otro")));
test("Cliente: no borra ninguno", () => assertFails(lote(ctx("cli1"), "cli1", "domicilio", null, (b, r) => b.delete(r))));
async function borrarAdm(k) { await admJ("cli1", k, null, (b, r) => b.delete(r)); }
test("Reapertura: el administrador rechaza el aprobado con motivo y entonces el cliente ya puede subirlo", async () => {
  await assertFails(cliJ("ine_f"));
  await assertSucceeds(admJ("cli1", "ine_f", "rechazado", (b, r) => b.update(r, { estado: "rechazado", nota: "Súbela otra vez" })));
  await assertSucceeds(cliJ("ine_f"));
  assert.equal((await leerU()).docs.ine_f, "pendiente");
});
test("Reapertura de no aplica: el administrador lo quita y el cliente ya puede subirlo", async () => {
  await borrarAdm("constancia"); assert.equal("constancia" in (await leerU()).docs, false); await assertSucceeds(cliJ("constancia"));
});
test("Administrador: marca no aplica sin archivo", () => assertSucceeds(admJ("cli1", "tarjeta", "noaplica", (b, r) => b.set(r, { estado: "noaplica", nota: "", fecha: "2026-12-17", por: "adm" }))));
test("Administrador: no aplica con un archivo inválido escondido se rechaza", () => assertFails(admJ("cli1", "tarjeta", "noaplica", (b, r) => b.set(r, { estado: "noaplica", nota: "", fecha: "2026-12-17", por: "adm", data: HTML }))));
test("Administrador: cambia estado y nota sin tocar el archivo", () => assertSucceeds(admJ("cli1", "domicilio", "aprobado", (b, r) => b.update(r, { estado: "aprobado", nota: "ok" }))));

// ---- Consistencia: el expediente y usuarios.docs se guardan juntos (o ninguno) ----
const U = () => doc(ctx("cli1"), "usuarios", "cli1");
test("Juntos: el cliente sube y marca pendiente en el mismo lote", async () => { await assertSucceeds(cliJ("ine_r")); assert.equal((await leerU()).docs.ine_r, "pendiente"); });
test("Juntos: el cliente NO puede subir sin actualizar su cuenta", () => assertFails(setDoc(E("ine_r"), sube())));
test("Juntos: el cliente NO puede subir si su cuenta no existe", async () => { await seed((db) => deleteDoc(doc(db, "usuarios", "cli1"))); await assertFails(setDoc(E("ine_r"), sube())); });
test("Juntos: el administrador NO aprueba solo el expediente (sin la cuenta)", () => assertFails(updateDoc(doc(adm(), "expedientes", "cli1", "archivos", "domicilio"), { estado: "aprobado", nota: "" })));
test("Juntos: el administrador NO pone en la cuenta un estado distinto al del expediente", () => assertFails(lote(adm(), "cli1", "domicilio", "rechazado", (b, r) => b.update(r, { estado: "aprobado", nota: "" }))));
test("Juntos: el administrador NO sube un archivo sin actualizar la cuenta", () => assertFails(setDoc(doc(adm(), "expedientes", "cli1", "archivos", "factura"), { data: JPG, mime: "image/jpeg", nombre: "f", fecha: "x", fechaDoc: "", estado: "aprobado", nota: "", por: "adm" })));
test("Juntos: el administrador sube un archivo junto con la cuenta", async () => { await assertSucceeds(admJ("cli1", "factura", "aprobado", (b, r) => b.set(r, { data: JPG, mime: "image/jpeg", nombre: "f", fecha: "x", fechaDoc: "", estado: "aprobado", nota: "", por: "adm" }))); assert.equal((await leerU()).docs.factura, "aprobado"); });
test("Juntos: el administrador NO borra un documento sin quitarlo de la cuenta", () => assertFails(deleteDoc(doc(adm(), "expedientes", "cli1", "archivos", "domicilio"))));
test("Juntos: borrar la cuenta completa (documentos + cuenta en un lote) sí se puede", async () => {
  const db = adm(), b = writeBatch(db);
  ["ine_f", "ine_r", "domicilio", "constancia", "factura", "tarjeta", "otro"].forEach((k) => b.delete(doc(db, "expedientes", "cli1", "archivos", k))); b.delete(doc(db, "usuarios", "cli1"));
  await assertSucceeds(b.commit());
  let n = 0; await seed(async (x) => { n = (await getDocs(collection(x, "expedientes", "cli1", "archivos"))).size; }); assert.equal(n, 0);
});
test("Juntos: expediente sin cuenta (p_<préstamo>) se guarda solo, como antes", () => assertSucceeds(setDoc(doc(adm(), "expedientes", "p_pZ", "archivos", "ine_f"), { data: JPG, mime: "image/jpeg", nombre: "f", fecha: "x", fechaDoc: "", estado: "aprobado", nota: "", por: "adm" })));
test("Falla parcial: archivo inválido en el lote → tampoco cambia la cuenta", async () => {
  const antes = (await leerU()).docs;
  await assertFails(lote(ctx("cli1"), "cli1", "ine_r", "pendiente", (b, r) => b.set(r, sube({ data: HTML, mime: "image/jpeg" }))));
  assert.deepEqual((await leerU()).docs, antes); assert.equal((await leerSinReglas(["expedientes", "cli1", "archivos", "ine_r"])).data().data, JPG);
});
test("Falla parcial: cuenta inválida en el lote → tampoco se guarda el archivo", async () => {
  const db = ctx("cli1"), b = writeBatch(db);
  b.set(doc(db, "expedientes", "cli1", "archivos", "ine_r"), sube());
  b.update(doc(db, "usuarios", "cli1"), { "docs.ine_r": "pendiente", "docs.ine_f": "pendiente" }); // dos a la vez: no permitido
  await assertFails(b.commit());
  assert.equal((await leerSinReglas(["expedientes", "cli1", "archivos", "ine_r"])).data().data, JPG, "el archivo anterior sigue igual");
  assert.equal((await leerU()).docs.ine_r, "rechazado");
});
test("Falla parcial: aprobación con la cuenta borrada a la mitad → el administrador ve el error y nada cambia", async () => {
  await seed((db) => deleteDoc(doc(db, "usuarios", "otro")));
  await seed((db) => setDoc(doc(db, "expedientes", "otro", "archivos", "ine_f"), { data: JPG, mime: "image/jpeg", estado: "pendiente", nota: "", por: "otro" }));
  await assert.rejects(lote(adm(), "otro", "ine_f", "aprobado", (b, r) => b.update(r, { estado: "aprobado", nota: "" })), "la cuenta ya no existe: el lote falla completo");
  assert.equal((await leerSinReglas(["expedientes", "otro", "archivos", "ine_f"])).data().estado, "pendiente");
});
test("Estados: el cliente NO puede marcarse un documento como aprobado", () => assertFails(updateDoc(U(), { "docs.domicilio": "aprobado" })));
test("Estados: el cliente NO puede marcar pendiente uno que en su expediente está aprobado", () => assertFails(updateDoc(U(), { "docs.ine_f": "pendiente" })));
test("Estados: el cliente NO puede cambiar dos documentos a la vez", () => assertFails(updateDoc(U(), { "docs.domicilio": "pendiente", "docs.ine_r": "pendiente" })));
test("Estados: el cliente NO puede borrar el estado de un documento", () => assertFails(updateDoc(U(), { "docs.ine_f": deleteField() })));
test("Estados: el cliente sigue pudiendo cambiar sus otros datos", () => assertSucceeds(updateDoc(U(), { telefono: "3300000000" })));
test("Estados: el administrador sincroniza cualquier estado", () => assertSucceeds(updateDoc(doc(adm(), "usuarios", "cli1"), { "docs.ine_f": "aprobado", "docs.constancia": "noaplica" })));

// ---- Alta de cuentas: solo datos básicos, como cliente, con su propio correo ----
const alta = (x = {}) => ({ nombre: "Persona Nueva Ficticia", email: "nuevo@ejemplo.test", rol: "cliente", solicita: "", telefono: "3300000000", creado: "2026-12-17T07:00:00.000Z", ...x });
const N = () => doc(ctx("nuevo"), "usuarios", "nuevo");
test("Alta: cuenta nueva con los datos básicos", () => assertSucceeds(setDoc(N(), alta())));
test("Alta: colaborador o empresa pueden pedir acceso (solicita)", async () => { await assertSucceeds(setDoc(N(), alta({ solicita: "equipo" }))); await env.clearFirestore(); await assertSucceeds(setDoc(N(), alta({ solicita: "empresa" }))); });
test("Alta: NO puede crearse con documentos ya acreditados", () => assertFails(setDoc(N(), alta({ docs: { ine_f: "aprobado", domicilio: "aprobado" } }))));
test("Alta: NO puede crearse como inversionista, con convenio o con empresa", async () => {
  await assertFails(setDoc(N(), alta({ inversionista: true }))); await assertFails(setDoc(N(), alta({ convenioOk: true }))); await assertFails(setDoc(N(), alta({ empresa: "emp1" })));
});
test("Alta: NO puede crearse como equipo, empresa o administrador", async () => { for (const rol of ["equipo", "empresa", "admin"]) await assertFails(setDoc(N(), alta({ rol }))); });
test("Alta: NO puede pedir otro tipo de acceso", () => assertFails(setDoc(N(), alta({ solicita: "admin" }))));
test("Alta: el correo debe ser el suyo", () => assertFails(setDoc(N(), alta({ email: "otra.persona@ejemplo.test" }))));
test("Alta: NO crea la cuenta de otra persona", () => assertFails(setDoc(doc(ctx("nuevo"), "usuarios", "ajeno"), alta())));
test("Alta: nombre o teléfono demasiado largos se rechazan", async () => { await assertFails(setDoc(N(), alta({ nombre: "x".repeat(121) }))); await assertFails(setDoc(N(), alta({ telefono: "3".repeat(21) }))); });
test("Alta: sin sesión no se crea nada", () => assertFails(setDoc(doc(anon(), "usuarios", "nuevo"), alta())));

// ---- 4. Base64 roto se rechaza en reglas (todas las entradas) ----
for (const [n, d] of Object.entries(CORRUPTOS)) {
  const mime = d.startsWith("data:application/pdf") ? "application/pdf" : "image/jpeg";
  test(`Base64 roto ${n}: expediente del cliente se rechaza`, () => assertFails(cliJ("ine_r", { data: d, mime })));
  test(`Base64 roto ${n}: administrador se rechaza`, () => assertFails(admJ("cli1", "otro", "pendiente", (b, r) => b.set(r, sube({ data: d, mime, por: "adm" })))));
  test(`Base64 roto ${n}: comprobante del cliente se rechaza`, () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), { pid: "pCli1", por: "cli1", estado: "por revisar", monto: 10, fecha: "2026-12-17", nota: "", data: d, mime, creado: "x" })));
  test(`Base64 roto ${n}: recibo se rechaza`, () => assertFails(setDoc(doc(adm(), "recibos", "r" + n), { uid: "inv1", data: d, mime, fecha: "2026-12-17", monto: 1 })));
}

// ---- Bitácora de migración: solo el administrador agrega; nadie cambia ni borra ----
const B = (x = {}) => ({ pid: "p1", uid: "cli1", tipo: "ine_f", resultado: "conflicto", motivo: "m", fecha: "2026-12-17", ...x });
test("Bitácora: el administrador agrega un registro", () => assertSucceeds(setDoc(doc(adm(), "bitacora_migracion", "b1"), B())));
test("Bitácora: nadie la cambia ni la borra (ni el administrador)", async () => {
  await setDoc(doc(adm(), "bitacora_migracion", "b1"), B());
  await assertFails(updateDoc(doc(adm(), "bitacora_migracion", "b1"), { resultado: "movido" }));
  await assertFails(deleteDoc(doc(adm(), "bitacora_migracion", "b1")));
});
test("Bitácora: el cliente no la lee ni escribe", async () => { await assertFails(setDoc(doc(ctx("cli1"), "bitacora_migracion", "b2"), B())); await assertFails(getDocs(collection(ctx("cli1"), "bitacora_migracion"))); });
test("Bitácora: resultado desconocido o campos extra se rechazan", async () => { await assertFails(setDoc(doc(adm(), "bitacora_migracion", "b3"), B({ resultado: "borrado" }))); await assertFails(setDoc(doc(adm(), "bitacora_migracion", "b4"), B({ nombre: "x" }))); });

// ---- 2. Migración de expedientes (p_<préstamo> -> cuenta del cliente), como la corre la app del administrador ----
// Cada documento se mueve en una transacción: copia + borrado del origen + usuarios.docs + bitácora, todo o nada.
const ORIG = (k) => ["expedientes", "p_pX", "archivos", k], DEST = (k) => ["expedientes", "cliX", "archivos", k];
async function preparar(origen, destino = {}) {
  await seed(async (db) => {
    await setDoc(doc(db, "usuarios", "cliX"), { nombre: "Cliente Migrado Ficticio", rol: "cliente", docs: Object.fromEntries(Object.entries(destino).map(([k, v]) => [k, v.estado])) });
    for (const [k, v] of Object.entries(origen)) await setDoc(doc(db, ...ORIG(k)), v);
    for (const [k, v] of Object.entries(destino)) await setDoc(doc(db, ...DEST(k)), v);
  });
}
const doc1 = (x = {}) => ({ data: JPG, mime: "image/jpeg", nombre: "a.jpg", fecha: "2026-10-01", fechaDoc: "", estado: "aprobado", nota: "", por: "adm", ...x });
const BIT = (k, res, sello = "20261001") => ["bitacora_migracion", `pX_${k}_${res}_${sello}`];
const migra = (fs = FS, db = adm(), opc = OPC) => migrarExpediente(fs, db, "pX", "cliX", opc);
const origenes = async () => { let n = 0; await seed(async (db) => { n = (await getDocs(collection(db, "expedientes", "p_pX", "archivos"))).size; }); return n; };
const bitacoras = async () => { let L = []; await seed(async (db) => { L = (await getDocs(collection(db, "bitacora_migracion"))).docs.map((d) => d.id).sort(); }); return L; };
// Envuelve runTransaction para meter algo en medio de la transacción (otro dispositivo escribiendo, o la app que se cierra).
function fsCon({ enMedio, trasLectura = 1, antesDeEnviar, llamadas } = {}) {
  const c = { intentos: 0, llamadas: 0 };
  return Object.assign({ ...FS, runTransaction: (db, fn) => {
    c.llamadas++;
    if (llamadas && c.llamadas > llamadas) return Promise.reject(Object.assign(new Error("la app se cerró"), { code: "cancelled" }));
    return runTransaction(db, async (t) => {
      c.intentos++;
      let lecturas = 0;
      const t2 = { get: async (ref) => { const r = await t.get(ref); lecturas++; if (enMedio && c.intentos === 1 && lecturas === trasLectura) await enMedio(); return r; }, set: (...a) => (t.set(...a), t2), update: (...a) => (t.update(...a), t2), delete: (...a) => (t.delete(...a), t2) };
      const r = await fn(t2);
      if (antesDeEnviar && c.llamadas === 1) throw Object.assign(new Error("se cortó antes de enviar"), { code: antesDeEnviar });
      return r;
    });
  } }, { c });
}
test("Migración: destino vacío → en una sola transacción copia, borra el origen, sincroniza la cuenta y registra", async () => {
  await preparar({ ine_f: doc1() });
  const r = await migra();
  assert.deepEqual(r.movido.map((x) => x.tipo), ["ine_f"]); assert.equal(r.error.length + r.conflicto.length, 0);
  assert.equal((await leerSinReglas(ORIG("ine_f"))).exists(), false);
  assert.deepEqual((await leerSinReglas(DEST("ine_f"))).data(), doc1());
  assert.equal((await leerU("cliX")).docs.ine_f, "aprobado");
  assert.equal((await leerSinReglas(BIT("ine_f", "movido"))).data().resultado, "movido");
});
test("Migración: destino DIFERENTE → no borra nada, conserva los dos y registra el conflicto", async () => {
  await preparar({ ine_f: doc1() }, { ine_f: doc1({ data: PNG, mime: "image/png", estado: "pendiente", por: "cliX" }) });
  const r = await migra();
  assert.deepEqual(r.conflicto.map((x) => x.tipo), ["ine_f"]); assert.equal(r.movido.length, 0);
  assert.deepEqual((await leerSinReglas(ORIG("ine_f"))).data(), doc1());
  assert.equal((await leerSinReglas(DEST("ine_f"))).data().data, PNG);
  assert.equal((await leerU("cliX")).docs.ine_f, "pendiente", "la cuenta no cambia");
  assert.equal((await leerSinReglas(BIT("ine_f", "conflicto"))).data().resultado, "conflicto");
});
test("Migración: abrir la ficha otra vez no repite el registro del conflicto", async () => {
  await preparar({ ine_f: doc1() }, { ine_f: doc1({ nota: "otra" }) });
  await migra(); await migra();
  assert.deepEqual(await bitacoras(), [BIT("ine_f", "conflicto")[1]]);
});
test("Migración: destino IDÉNTICO → el origen sobra y se borra en la misma transacción", async () => {
  await preparar({ ine_f: doc1() }, { ine_f: doc1() });
  const r = await migra();
  assert.deepEqual(r.ya_estaba.map((x) => x.tipo), ["ine_f"]);
  assert.equal((await leerSinReglas(ORIG("ine_f"))).exists(), false); assert.equal((await leerSinReglas(DEST("ine_f"))).exists(), true);
  assert.equal((await leerSinReglas(BIT("ine_f", "ya_estaba"))).data().resultado, "ya_estaba");
});
test("Migración: archivo histórico bloqueado → se queda en el origen (no se borra) y se registra", async () => {
  await preparar({ domicilio: doc1({ data: SVG }) });
  const r = await migra();
  assert.deepEqual(r.bloqueado.map((x) => x.tipo), ["domicilio"]);
  assert.equal((await leerSinReglas(ORIG("domicilio"))).data().data, SVG); assert.equal((await leerSinReglas(DEST("domicilio"))).exists(), false);
  assert.equal((await leerSinReglas(BIT("domicilio", "bloqueado"))).data().resultado, "bloqueado");
});
test("Migración: PDF viejo guardado con mime de foto → bloqueado, no se pierde", async () => {
  await preparar({ ine_r: doc1({ data: PDF, mime: "image/jpeg" }) });
  const r = await migra();
  assert.deepEqual(r.bloqueado.map((x) => x.tipo), ["ine_r"]); assert.equal((await leerSinReglas(ORIG("ine_r"))).exists(), true);
});
test("Migración: documento \"no aplica\" (sin archivo) se mueve bien", async () => {
  const na = { estado: "noaplica", nota: "", fecha: "2026-10-01", por: "adm" };
  await preparar({ constancia: na });
  const r = await migra();
  assert.deepEqual(r.movido.map((x) => x.tipo), ["constancia"]); assert.deepEqual((await leerSinReglas(DEST("constancia"))).data(), na);
  assert.equal((await leerU("cliX")).docs.constancia, "noaplica");
});
test("Migración: varios a la vez (movido + conflicto + bloqueado) sin perder ninguno", async () => {
  await preparar({ ine_f: doc1(), ine_r: doc1(), domicilio: doc1({ data: HTML }) }, { ine_r: doc1({ nota: "otra" }) });
  const r = await migra();
  assert.deepEqual([r.movido.length, r.conflicto.length, r.bloqueado.length, r.error.length], [1, 1, 1, 0]);
  assert.equal(await origenes(), 2, "el conflicto y el bloqueado se conservan en el origen");
});
// Concurrencia: otro dispositivo escribe justo en medio de la transacción.
test("Concurrencia: el origen cambia en medio → Firestore repite y se mueve la versión NUEVA (nada se pierde)", async () => {
  await preparar({ ine_f: doc1() });
  const fs = fsCon({ enMedio: () => seed((db) => setDoc(doc(db, ...ORIG("ine_f")), doc1({ nota: "cambiada en otro dispositivo" }))) });
  const r = await migra(fs);
  assert.ok(fs.c.intentos >= 2, "la transacción se repitió: " + fs.c.intentos);
  assert.deepEqual(r.movido.map((x) => x.tipo), ["ine_f"]);
  assert.equal((await leerSinReglas(DEST("ine_f"))).data().nota, "cambiada en otro dispositivo");
  assert.equal((await leerSinReglas(ORIG("ine_f"))).exists(), false);
});
test("Concurrencia: el origen se borra en medio → no se escribe nada en la cuenta", async () => {
  await preparar({ ine_f: doc1() });
  const fs = fsCon({ enMedio: () => seed((db) => deleteDoc(doc(db, ...ORIG("ine_f")))) });
  const r = await migra(fs);
  assert.deepEqual(r.sin_origen.map((x) => x.tipo), ["ine_f"]); assert.equal(r.movido.length, 0);
  assert.equal((await leerSinReglas(DEST("ine_f"))).exists(), false); assert.equal((await leerU("cliX")).docs.ine_f, undefined);
  assert.deepEqual(await bitacoras(), []);
});
test("Concurrencia: el cliente sube su propio documento en medio → conflicto, se conservan los dos", async () => {
  await preparar({ ine_f: doc1() });
  const suyo = doc1({ data: PNG, mime: "image/png", estado: "pendiente", por: "cliX" });
  const fs = fsCon({ trasLectura: 4, enMedio: () => seed(async (db) => { await setDoc(doc(db, ...DEST("ine_f")), suyo); await updateDoc(doc(db, "usuarios", "cliX"), { "docs.ine_f": "pendiente" }); }) });
  const r = await migra(fs);
  assert.ok(fs.c.intentos >= 2); assert.deepEqual(r.conflicto.map((x) => x.tipo), ["ine_f"]);
  assert.deepEqual((await leerSinReglas(DEST("ine_f"))).data(), suyo, "lo que subió el cliente no se pisa");
  assert.deepEqual((await leerSinReglas(ORIG("ine_f"))).data(), doc1(), "el origen se conserva");
  assert.equal((await leerU("cliX")).docs.ine_f, "pendiente");
});
test("Concurrencia: la cuenta cambia en medio (p. ej. su teléfono) → se repite y queda todo bien", async () => {
  await preparar({ ine_f: doc1() });
  const fs = fsCon({ trasLectura: 4, enMedio: () => seed((db) => updateDoc(doc(db, "usuarios", "cliX"), { telefono: "3311111111" })) });
  const r = await migra(fs);
  assert.deepEqual(r.movido.map((x) => x.tipo), ["ine_f"]);
  const u = await leerU("cliX"); assert.equal(u.telefono, "3311111111"); assert.equal(u.docs.ine_f, "aprobado");
});
test("Concurrencia: dos dispositivos del administrador migran a la vez → se mueve una sola vez", async () => {
  await preparar({ ine_f: doc1(), ine_r: doc1({ nombre: "b.jpg" }) });
  const [a, b] = await Promise.all([migra(FS, adm()), migra(FS, adm())]);
  const movidos = [...a.movido, ...b.movido].map((x) => x.tipo).sort();
  assert.deepEqual(movidos, ["ine_f", "ine_r"]); assert.equal(a.error.length + b.error.length, 0);
  assert.equal(await origenes(), 0); assert.deepEqual(await bitacoras(), [BIT("ine_f", "movido")[1], BIT("ine_r", "movido")[1]]);
});
// Fallo de la bitácora: si no se puede registrar, no se mueve nada.
test("Bitácora falla → no se copia, no se borra y no cambia la cuenta; el error sale en el resumen", async () => {
  await preparar({ ine_f: doc1() });
  const r = await migra(FS, adm(), { ...OPC, ahora: () => 42 }); // fecha no válida: las reglas rechazan el registro
  assert.equal(r.movido.length, 0); assert.ok(r.error.some((x) => /no se movió/.test(x.motivo))); assert.ok(r.error.some((x) => /bitácora/.test(x.motivo)));
  assert.deepEqual((await leerSinReglas(ORIG("ine_f"))).data(), doc1()); assert.equal((await leerSinReglas(DEST("ine_f"))).exists(), false);
  assert.equal((await leerU("cliX")).docs.ine_f, undefined); assert.deepEqual(await bitacoras(), []);
});
test("Bitácora: no se acepta un registro \"movido\" falso (sin mover nada de verdad)", async () => {
  await preparar({ ine_f: doc1() });
  await assertFails(setDoc(doc(adm(), ...BIT("ine_f", "movido")), { pid: "pX", uid: "cliX", tipo: "ine_f", resultado: "movido", motivo: "", fecha: "2026-12-17" }));
});
test("Bitácora: no se acepta \"movido\" si la copia es distinta al origen", async () => {
  await preparar({ ine_f: doc1() });
  const db = adm(), b = writeBatch(db);
  b.set(doc(db, ...DEST("ine_f")), doc1({ nota: "alterada" })); b.update(doc(db, "usuarios", "cliX"), { "docs.ine_f": "aprobado" }); b.delete(doc(db, ...ORIG("ine_f")));
  b.set(doc(db, ...BIT("ine_f", "movido")), { pid: "pX", uid: "cliX", tipo: "ine_f", resultado: "movido", motivo: "", fecha: "2026-12-17" });
  await assertFails(b.commit());
  assert.equal((await leerSinReglas(ORIG("ine_f"))).exists(), true, "como todo va junto, el origen sigue ahí");
});
// Interrupciones: la app se cierra o se corta la red.
test("Interrupción antes de enviar la transacción → nada cambió; al volver a abrir la ficha se completa", async () => {
  await preparar({ ine_f: doc1() });
  const r = await migra(fsCon({ antesDeEnviar: "cancelled" })); // la app se cerró: no se reintenta
  assert.equal(r.movido.length, 0); assert.ok(r.error.some((x) => x.tipo === "ine_f"));
  assert.deepEqual((await leerSinReglas(ORIG("ine_f"))).data(), doc1()); assert.equal((await leerSinReglas(DEST("ine_f"))).exists(), false);
  assert.equal((await leerU("cliX")).docs.ine_f, undefined);
  const r2 = await migra();
  assert.deepEqual(r2.movido.map((x) => x.tipo), ["ine_f"]); assert.equal((await leerSinReglas(ORIG("ine_f"))).exists(), false);
});
test("Interrupción entre un documento y otro → el primero quedó completo, el segundo intacto; al reintentar no se duplica", async () => {
  await preparar({ ine_f: doc1(), ine_r: doc1({ nombre: "b.jpg" }) });
  const r = await migra(fsCon({ llamadas: 1 }));
  assert.equal(r.movido.length, 1); const [hecho] = r.movido.map((x) => x.tipo), otro = hecho === "ine_f" ? "ine_r" : "ine_f";
  assert.equal((await leerSinReglas(ORIG(hecho))).exists(), false); assert.equal((await leerSinReglas(DEST(hecho))).exists(), true);
  assert.equal((await leerSinReglas(ORIG(otro))).exists(), true); assert.equal((await leerSinReglas(DEST(otro))).exists(), false);
  assert.equal((await leerU("cliX")).docs[hecho], "aprobado"); assert.equal((await leerU("cliX")).docs[otro], undefined);
  const r2 = await migra();
  assert.deepEqual(r2.movido.map((x) => x.tipo), [otro]); assert.equal(await origenes(), 0);
  assert.deepEqual(await bitacoras(), [BIT("ine_f", "movido")[1], BIT("ine_r", "movido")[1]]);
});
test("Interrupción de red antes de enviar → nada se aplicó y se reintenta solo hasta completarlo", async () => {
  await preparar({ ine_f: doc1() });
  const fs = fsCon({ antesDeEnviar: "unavailable" });
  const r = await migra(fs);
  assert.deepEqual(r.movido.map((x) => x.tipo), ["ine_f"]); assert.equal(r.error.length, 0); assert.equal(fs.c.llamadas, 2);
  assert.equal(await origenes(), 0); assert.deepEqual(await bitacoras(), [BIT("ine_f", "movido")[1]]);
});
test("Migración: un cliente no puede correrla (no lee el origen ni escribe la bitácora)", async () => {
  await preparar({ ine_f: doc1() });
  const r = await migra(FS, ctx("cliX"));
  assert.ok(r.error.length >= 1); assert.equal((await leerSinReglas(ORIG("ine_f"))).exists(), true);
});

// ---- 7. Compatibilidad con documentos históricos ----
test("Histórico: recibo viejo inválido se puede leer y borrar, pero no reemplazar por otro inválido", async () => {
  await seed((db) => setDoc(doc(db, "recibos", "viejo"), { uid: "inv1", data: HTML, mime: "image/jpeg", fecha: "2026-10-01", monto: 1 }));
  await assertSucceeds(getDoc(doc(adm(), "recibos", "viejo")));
  await assertFails(setDoc(doc(adm(), "recibos", "viejo"), { uid: "inv1", data: SVG, mime: "image/jpeg", fecha: "2026-10-01", monto: 1 }));
  await assertSucceeds(deleteDoc(doc(adm(), "recibos", "viejo")));
});
test("Histórico: el inversionista lee su recibo (aunque sea viejo) y no el de otro", async () => {
  await seed(async (db) => { await setDoc(doc(db, "recibos", "r1"), { uid: "inv1", data: JPG, mime: "image/jpeg" }); await setDoc(doc(db, "recibos", "r2"), { uid: "inv2", data: JPG, mime: "image/jpeg" }); });
  await assertSucceeds(getDoc(doc(ctx("inv1"), "recibos", "r1"))); await assertFails(getDoc(doc(ctx("inv1"), "recibos", "r2")));
});
test("Histórico: solicitudes/docs viejos (de cualquier formato) los lee y borra el administrador; el público no", async () => {
  await seed(async (db) => { await setDoc(doc(db, "solicitudes", "s1"), { nombre: "Ficticio", estado: "revisada" }); await setDoc(doc(db, "solicitudes", "s1", "docs", "ine_f"), { data: PDF }); await setDoc(doc(db, "solicitudes", "s1", "docs", "nomina"), { data: HTML }); });
  await assertSucceeds(getDoc(doc(adm(), "solicitudes", "s1", "docs", "nomina")));
  await assertFails(getDoc(doc(anon(), "solicitudes", "s1", "docs", "ine_f")));
  await assertFails(setDoc(doc(anon(), "solicitudes", "s1", "docs", "domicilio"), { data: JPG }), "solicitud ya no está nueva");
  await assertSucceeds(deleteDoc(doc(adm(), "solicitudes", "s1", "docs", "nomina")));
});
test("Histórico: PDF real guardado con mime de foto (discrepancia MIME) → el administrador cambia su estado sin tocarlo", async () => {
  await seed((db) => setDoc(doc(db, "expedientes", "cli1", "archivos", "ine_r"), { data: PDF, mime: "image/jpeg", estado: "pendiente", nota: "", por: "cli1" }));
  await assertSucceeds(admJ("cli1", "ine_r", "rechazado", (b, r) => b.update(r, { estado: "rechazado", nota: "Súbelo otra vez" })));
  await assertFails(admJ("cli1", "ine_r", "rechazado", (b, r) => b.update(r, { mime: "text/html" })), "no puede cambiar el mime");
  await assertFails(admJ("cli1", "ine_r", "pendiente", (b, r) => b.update(r, { estado: "pendiente", data: HTML })), "no puede meter otro archivo inválido");
});
test("Histórico: expediente bloqueado y aprobado → el administrador lo reabre (rechazado) sin borrarlo; el cliente lo reemplaza", async () => {
  await seed((db) => setDoc(doc(db, "expedientes", "cli1", "archivos", "ine_f"), { data: SVG, mime: "image/jpeg", estado: "aprobado", nota: "", por: "adm" }));
  await assertFails(cliJ("ine_f"));
  await assertSucceeds(admJ("cli1", "ine_f", "rechazado", (b, r) => b.update(r, { estado: "rechazado", nota: "El archivo no se pudo abrir" })));
  assert.equal((await leerSinReglas(["expedientes", "cli1", "archivos", "ine_f"])).data().data, SVG, "sigue guardado hasta que lo reemplacen");
  await assertSucceeds(cliJ("ine_f"));
});
test("Histórico: comprobante viejo con mime distinto al contenido → se confirma sin tocar el archivo", async () => {
  await seed((db) => setDoc(doc(db, "comprobantes", "c1"), { pid: "pCli1", por: "cli1", estado: "por revisar", monto: 10, data: PDF, mime: "image/jpeg" }));
  await assertSucceeds(updateDoc(doc(adm(), "comprobantes", "c1"), { estado: "confirmado" }));
});
test("Histórico: documento \"no aplica\" viejo sin campo nota/fecha sigue bloqueando al cliente", async () => {
  await seed((db) => setDoc(doc(db, "expedientes", "cli1", "archivos", "domicilio"), { estado: "noaplica" }));
  await assertFails(cliJ("domicilio"));
  await assertSucceeds(getDoc(E("domicilio")));
});
