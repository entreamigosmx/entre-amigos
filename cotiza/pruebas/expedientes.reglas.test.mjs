// Expedientes, estados de documentos, Base64 roto, migración de expedientes y compatibilidad con documentos
// históricos. Pruebas directas contra Firestore (emulador) con cotiza/firestore.rules. Solo datos ficticios.
// Correr: npm run test:reglas
import { readFileSync } from "node:fs";
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, addDoc, deleteField } from "firebase/firestore";
import { JPG, PNG, PDF, HTML, SVG, CORRUPTOS } from "./fixtures.mjs";
import { migrarExpediente } from "../expedientes.js";

const ADMIN = { email: "jesusreynosoalfaro@gmail.com", email_verified: true };
let env;
const ctx = (uid) => env.authenticatedContext(uid, { email: uid + "@ejemplo.test", email_verified: true }).firestore();
const adm = () => env.authenticatedContext("adm", ADMIN).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const seed = (fn) => env.withSecurityRulesDisabled((c) => fn(c.firestore()));
const leerSinReglas = (ruta) => { let r; return seed(async (db) => { r = await getDoc(doc(db, ...ruta)); }).then(() => r); };
const FS = { collection, doc, getDocs, getDoc, setDoc, deleteDoc, updateDoc };

before(async () => { env = await initializeTestEnvironment({ projectId: "demo-cotiza", firestore: { rules: readFileSync(process.env.REGLAS || new URL("../firestore.rules", import.meta.url), "utf8") } }); });
after(async () => env && env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed(async (db) => {
    await setDoc(doc(db, "usuarios", "cli1"), { nombre: "Cliente Ficticio", rol: "cliente", docs: {} });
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

// ---- 3. El cliente no sustituye documentos aprobados ni "no aplica" ----
test("Cliente: NO sustituye un documento aprobado", () => assertFails(setDoc(E("ine_f"), sube())));
test("Cliente: NO sustituye un documento marcado como no aplica", () => assertFails(setDoc(E("constancia"), sube())));
test("Cliente: NO puede cambiar solo el estado de un aprobado", () => assertFails(updateDoc(E("ine_f"), { estado: "pendiente" })));
test("Cliente: sí reemplaza un documento rechazado", () => assertSucceeds(setDoc(E("ine_r"), sube())));
test("Cliente: sí reemplaza uno pendiente", () => assertSucceeds(setDoc(E("domicilio"), sube())));
test("Cliente: no puede subirlo como aprobado", async () => { await deleteViaAdmin("domicilio"); await assertFails(setDoc(E("domicilio"), sube({ estado: "aprobado" }))); });
test("Cliente: no puede escribir la nota del administrador", () => assertFails(setDoc(E("ine_r"), sube({ nota: "Aprobado por Jesús" }))));
test("Cliente: no puede agregar campos extra", () => assertFails(setDoc(E("ine_r"), sube({ revisado: true }))));
test("Cliente: no puede firmar como otra persona", () => assertFails(setDoc(E("ine_r"), sube({ por: "adm" }))));
test("Cliente: no sube tipos que solo maneja el administrador (factura)", () => assertFails(setDoc(E("factura"), sube())));
test("Cliente: no toca el expediente de otro", () => assertFails(setDoc(doc(ctx("otro"), "expedientes", "cli1", "archivos", "ine_r"), sube({ por: "otro" }))));
test("Cliente: no borra ninguno", () => assertFails(deleteDoc(E("domicilio"))));
async function deleteViaAdmin(k) { await deleteDoc(doc(adm(), "expedientes", "cli1", "archivos", k)); }
test("Reapertura: el administrador rechaza el aprobado con motivo y entonces el cliente ya puede subirlo", async () => {
  await assertFails(setDoc(E("ine_f"), sube()));
  await assertSucceeds(updateDoc(doc(adm(), "expedientes", "cli1", "archivos", "ine_f"), { estado: "rechazado", nota: "Súbela otra vez" }));
  await assertSucceeds(setDoc(E("ine_f"), sube()));
});
test("Reapertura de no aplica: el administrador lo quita y el cliente ya puede subirlo", async () => {
  await deleteViaAdmin("constancia"); await assertSucceeds(setDoc(E("constancia"), sube()));
});
test("Administrador: marca no aplica sin archivo", () => assertSucceeds(setDoc(doc(adm(), "expedientes", "cli1", "archivos", "tarjeta"), { estado: "noaplica", nota: "", fecha: "2026-12-17", por: "adm" })));
test("Administrador: no aplica con un archivo inválido escondido se rechaza", () => assertFails(setDoc(doc(adm(), "expedientes", "cli1", "archivos", "tarjeta"), { estado: "noaplica", nota: "", fecha: "2026-12-17", por: "adm", data: HTML })));
test("Administrador: cambia estado y nota sin tocar el archivo", () => assertSucceeds(updateDoc(doc(adm(), "expedientes", "cli1", "archivos", "domicilio"), { estado: "aprobado", nota: "ok" })));

// ---- Sincronización de estados (usuarios.docs) ----
const U = () => doc(ctx("cli1"), "usuarios", "cli1");
test("Estados: después de subir, el cliente marca su documento como pendiente", async () => { await setDoc(E("ine_r"), sube()); await assertSucceeds(updateDoc(U(), { "docs.ine_r": "pendiente" })); });
test("Estados: el cliente NO puede marcarse un documento como aprobado", () => assertFails(updateDoc(U(), { "docs.domicilio": "aprobado" })));
test("Estados: el cliente NO puede marcar pendiente uno que en su expediente está aprobado", () => assertFails(updateDoc(U(), { "docs.ine_f": "pendiente" })));
test("Estados: el cliente NO puede cambiar dos documentos a la vez", () => assertFails(updateDoc(U(), { "docs.domicilio": "pendiente", "docs.ine_r": "pendiente" })));
test("Estados: el cliente NO puede borrar el estado de un documento", async () => { await seed((db) => updateDoc(doc(db, "usuarios", "cli1"), { "docs.ine_f": "aprobado" })); await assertFails(updateDoc(U(), { "docs.ine_f": deleteField() })); });
test("Estados: el cliente sigue pudiendo cambiar sus otros datos", () => assertSucceeds(updateDoc(U(), { telefono: "3300000000" })));
test("Estados: el administrador sincroniza cualquier estado", () => assertSucceeds(updateDoc(doc(adm(), "usuarios", "cli1"), { "docs.ine_f": "aprobado", "docs.constancia": "noaplica" })));

// ---- 4. Base64 roto se rechaza en reglas (todas las entradas) ----
for (const [n, d] of Object.entries(CORRUPTOS)) {
  const mime = d.startsWith("data:application/pdf") ? "application/pdf" : "image/jpeg";
  test(`Base64 roto ${n}: expediente del cliente se rechaza`, () => assertFails(setDoc(E("ine_r"), sube({ data: d, mime }))));
  test(`Base64 roto ${n}: administrador se rechaza`, () => assertFails(setDoc(doc(adm(), "expedientes", "cli1", "archivos", "otro"), sube({ data: d, mime, por: "adm" }))));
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
const ORIG = (k) => ["expedientes", "p_pX", "archivos", k], DEST = (k) => ["expedientes", "cliX", "archivos", k];
async function preparar(origen, destino = {}) {
  await seed(async (db) => {
    await setDoc(doc(db, "usuarios", "cliX"), { nombre: "Cliente Migrado Ficticio", rol: "cliente", docs: {} });
    for (const [k, v] of Object.entries(origen)) await setDoc(doc(db, ...ORIG(k)), v);
    for (const [k, v] of Object.entries(destino)) await setDoc(doc(db, ...DEST(k)), v);
  });
}
const doc1 = (x = {}) => ({ data: JPG, mime: "image/jpeg", nombre: "a.jpg", fecha: "2026-10-01", fechaDoc: "", estado: "aprobado", nota: "", por: "adm", ...x });
test("Migración: destino vacío → copia, verifica, borra el origen y sincroniza el estado", async () => {
  await preparar({ ine_f: doc1() });
  const r = await migrarExpediente(FS, adm(), "pX", "cliX");
  assert.deepEqual(r.movido.map((x) => x.tipo), ["ine_f"]); assert.equal(r.error.length + r.conflicto.length, 0);
  assert.equal((await leerSinReglas(ORIG("ine_f"))).exists(), false);
  assert.deepEqual((await leerSinReglas(DEST("ine_f"))).data(), doc1());
  assert.equal((await leerSinReglas(["usuarios", "cliX"])).data().docs.ine_f, "aprobado");
  assert.equal((await leerSinReglas(["bitacora_migracion", "pX_ine_f_movido"])).data().resultado, "movido");
});
test("Migración: destino DIFERENTE → no borra nada, conserva los dos y registra el conflicto", async () => {
  await preparar({ ine_f: doc1() }, { ine_f: doc1({ data: PNG, mime: "image/png", estado: "pendiente", por: "cliX" }) });
  const r = await migrarExpediente(FS, adm(), "pX", "cliX");
  assert.deepEqual(r.conflicto.map((x) => x.tipo), ["ine_f"]); assert.equal(r.movido.length, 0);
  assert.deepEqual((await leerSinReglas(ORIG("ine_f"))).data(), doc1());
  assert.equal((await leerSinReglas(DEST("ine_f"))).data().data, PNG);
  assert.equal((await leerSinReglas(["bitacora_migracion", "pX_ine_f_conflicto"])).data().resultado, "conflicto");
});
test("Migración: destino IDÉNTICO → el origen sobra y se borra (ya verificado)", async () => {
  await preparar({ ine_f: doc1() }, { ine_f: doc1() });
  const r = await migrarExpediente(FS, adm(), "pX", "cliX");
  assert.deepEqual(r.ya_estaba.map((x) => x.tipo), ["ine_f"]);
  assert.equal((await leerSinReglas(ORIG("ine_f"))).exists(), false); assert.equal((await leerSinReglas(DEST("ine_f"))).exists(), true);
});
test("Migración: archivo histórico bloqueado → se queda en el origen (no se borra) y se registra", async () => {
  await preparar({ domicilio: doc1({ data: SVG }) });
  const r = await migrarExpediente(FS, adm(), "pX", "cliX");
  assert.deepEqual(r.bloqueado.map((x) => x.tipo), ["domicilio"]);
  assert.equal((await leerSinReglas(ORIG("domicilio"))).data().data, SVG); assert.equal((await leerSinReglas(DEST("domicilio"))).exists(), false);
});
test("Migración: documento \"no aplica\" (sin archivo) se mueve bien", async () => {
  const na = { estado: "noaplica", nota: "", fecha: "2026-10-01", por: "adm" };
  await preparar({ constancia: na });
  const r = await migrarExpediente(FS, adm(), "pX", "cliX");
  assert.deepEqual(r.movido.map((x) => x.tipo), ["constancia"]); assert.deepEqual((await leerSinReglas(DEST("constancia"))).data(), na);
  assert.equal((await leerSinReglas(["usuarios", "cliX"])).data().docs.constancia, "noaplica");
});
test("Migración: varios a la vez (movido + conflicto + bloqueado) sin perder ninguno", async () => {
  await preparar({ ine_f: doc1(), ine_r: doc1(), domicilio: doc1({ data: HTML }) }, { ine_r: doc1({ nota: "otra" }) });
  const r = await migrarExpediente(FS, adm(), "pX", "cliX");
  assert.deepEqual([r.movido.length, r.conflicto.length, r.bloqueado.length, r.error.length], [1, 1, 1, 0]);
  let quedan = 0; await seed(async (db) => { quedan = (await getDocs(collection(db, "expedientes", "p_pX", "archivos"))).size; });
  assert.equal(quedan, 2, "el conflicto y el bloqueado se conservan en el origen");
});
test("Migración: si la copia no queda idéntica, NO borra el origen y lo reporta como error", async () => {
  await preparar({ ine_f: doc1() });
  const fsAlterado = { ...FS, getDoc: async (ref) => { const s = await getDoc(ref); return ref.path.startsWith("expedientes/cliX") && s.exists() ? { exists: () => true, data: () => ({ ...s.data(), nota: "alterada" }) } : s; } };
  const r = await migrarExpediente(fsAlterado, adm(), "pX", "cliX");
  assert.deepEqual(r.error.map((x) => x.tipo), ["ine_f"]); assert.equal((await leerSinReglas(ORIG("ine_f"))).exists(), true);
});
test("Migración: los errores no se silencian (falla de la bitácora sale en el resumen)", async () => {
  await preparar({ ine_f: doc1() }, { ine_f: doc1({ nota: "otra" }) });
  const fsSinBitacora = { ...FS, setDoc: (ref, v) => (ref.path.startsWith("bitacora_migracion") ? Promise.reject(Object.assign(new Error("x"), { code: "unavailable" })) : setDoc(ref, v)) };
  const r = await migrarExpediente(fsSinBitacora, adm(), "pX", "cliX");
  assert.equal(r.conflicto.length, 1); assert.ok(r.error.some((x) => /bitácora/.test(x.motivo)));
  assert.equal((await leerSinReglas(ORIG("ine_f"))).exists(), true);
});
test("Migración: un cliente no puede correrla (no lee el origen ni escribe la bitácora)", async () => {
  await preparar({ ine_f: doc1() });
  const r = await migrarExpediente(FS, ctx("cliX"), "pX", "cliX");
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
  await assertSucceeds(updateDoc(doc(adm(), "expedientes", "cli1", "archivos", "ine_r"), { estado: "rechazado", nota: "Súbelo otra vez" }));
  await assertFails(updateDoc(doc(adm(), "expedientes", "cli1", "archivos", "ine_r"), { mime: "text/html" }), "no puede cambiar el mime");
  await assertFails(updateDoc(doc(adm(), "expedientes", "cli1", "archivos", "ine_r"), { estado: "pendiente", data: HTML }), "no puede meter otro archivo inválido");
});
test("Histórico: expediente bloqueado y aprobado → el administrador lo reabre (rechazado) sin borrarlo; el cliente lo reemplaza", async () => {
  await seed((db) => setDoc(doc(db, "expedientes", "cli1", "archivos", "ine_f"), { data: SVG, mime: "image/jpeg", estado: "aprobado", nota: "", por: "adm" }));
  await assertFails(setDoc(E("ine_f"), sube()));
  await assertSucceeds(updateDoc(doc(adm(), "expedientes", "cli1", "archivos", "ine_f"), { estado: "rechazado", nota: "El archivo no se pudo abrir" }));
  assert.equal((await leerSinReglas(["expedientes", "cli1", "archivos", "ine_f"])).data().data, SVG, "sigue guardado hasta que lo reemplacen");
  await assertSucceeds(setDoc(E("ine_f"), sube()));
});
test("Histórico: comprobante viejo con mime distinto al contenido → se confirma sin tocar el archivo", async () => {
  await seed((db) => setDoc(doc(db, "comprobantes", "c1"), { pid: "pCli1", por: "cli1", estado: "por revisar", monto: 10, data: PDF, mime: "image/jpeg" }));
  await assertSucceeds(updateDoc(doc(adm(), "comprobantes", "c1"), { estado: "confirmado" }));
});
test("Histórico: documento \"no aplica\" viejo sin campo nota/fecha sigue bloqueando al cliente", async () => {
  await seed((db) => setDoc(doc(db, "expedientes", "cli1", "archivos", "domicilio"), { estado: "noaplica" }));
  await assertFails(setDoc(E("domicilio"), sube()));
  await assertSucceeds(getDoc(E("domicilio")));
});
