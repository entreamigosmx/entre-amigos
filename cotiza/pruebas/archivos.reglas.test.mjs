// Reglas de archivos (cotiza/firestore.rules v6) en el emulador. Datos ficticios.
// Correr: npm run test:reglas   (o REGLAS=<otro archivo> para probar otra versión)
import { readFileSync } from "node:fs";
import { test, before, after, beforeEach } from "node:test";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, addDoc, collection, writeBatch } from "firebase/firestore";
import { JPG, PNG, WEBP, PDF, HTML, SVG, ROMPE, PDF_FALSO, JPG_FALSO } from "./fixtures.mjs";

const ADMIN = { email: "jesusreynosoalfaro@gmail.com", email_verified: true };
let env;
const ctx = (uid, tok = {}) => env.authenticatedContext(uid, { email: uid + "@ejemplo.test", email_verified: true, ...tok }).firestore();
const adm = () => env.authenticatedContext("adm", ADMIN).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const seed = (fn) => env.withSecurityRulesDisabled((c) => fn(c.firestore()));

before(async () => { env = await initializeTestEnvironment({ projectId: "demo-cotiza", firestore: { rules: readFileSync(process.env.REGLAS || new URL("../firestore.rules", import.meta.url), "utf8") } }); });
after(async () => env && env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed(async (db) => {
    await setDoc(doc(db, "usuarios", "cli1"), { nombre: "Cliente Ficticio", rol: "cliente" });
    await setDoc(doc(db, "usuarios", "col1"), { nombre: "Colaborador Ficticio", rol: "equipo" });
    await setDoc(doc(db, "usuarios", "otro"), { nombre: "Ajeno Ficticio", rol: "cliente" });
    await setDoc(doc(db, "prestamos", "pCli1"), { cliente: "Cliente Ficticio", monto: 10000, por: "col1", clienteUid: "cli1", pagos: [] });
    await setDoc(doc(db, "solicitudes", "sol1"), { nombre: "Solicitante Ficticio", monto: 5000, estado: "nueva" });
    await setDoc(doc(db, "ventas", "ven1"), { nombre: "Vendedor Ficticio", marca: "M", modelo: "X", nFotos: 2, estado: "nueva" });
    // Archivos inválidos guardados ANTES de esta versión (deben poder leerse y gestionarse; la app no los muestra).
    await setDoc(doc(db, "comprobantes", "viejoMalo"), { pid: "pCli1", por: "cli1", estado: "por revisar", monto: 100, data: HTML, mime: "image/jpeg" });
    await setDoc(doc(db, "expedientes", "cli1", "archivos", "domicilio"), { data: SVG, mime: "image/jpeg", estado: "pendiente", por: "cli1" });
  });
});

const comp = (x = {}) => ({ pid: "pCli1", por: "cli1", estado: "por revisar", monto: 1500, fecha: "2026-12-01", nota: "", data: JPG, mime: "image/jpeg", creado: "2026-12-01T10:00:00Z", ...x });
const exp = (x = {}) => ({ data: JPG, mime: "image/jpeg", nombre: "ine.jpg", fecha: "2026-12-01", fechaDoc: "", estado: "pendiente", nota: "", por: "cli1", ...x });
const MALOS = { HTML, SVG, ROMPE, PDF_FALSO, JPG_FALSO };

// ---- Cargas válidas siguen funcionando ----
// Como lo hace la app: el expediente y su estado en usuarios.docs van en un solo lote.
const junto = (db, uid, k, v) => { const b = writeBatch(db); b.set(doc(db, "expedientes", uid, "archivos", k), v); b.update(doc(db, "usuarios", uid), { ["docs." + k]: v.estado }); return b.commit(); };

for (const [n, d, m] of [["JPEG", JPG, "image/jpeg"], ["PNG", PNG, "image/png"], ["WebP", WEBP, "image/webp"], ["PDF", PDF, "application/pdf"]]) {
  test(`Cliente: comprobante ${n} válido se guarda`, () => assertSucceeds(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: d, mime: m }))));
  test(`Cliente: expediente ${n} válido se guarda`, () => assertSucceeds(junto(ctx("cli1"), "cli1", "ine_f", exp({ data: d, mime: m }))));
  test(`Administrador: expediente ${n} válido se guarda`, () => assertSucceeds(junto(adm(), "cli1", "ine_r", exp({ data: d, mime: m, estado: "aprobado", por: "adm" }))));
  test(`Administrador: recibo de inversionista ${n} válido se guarda`, () => assertSucceeds(setDoc(doc(adm(), "recibos", "r" + n), { uid: "inv1", data: d, mime: m, fecha: "2026-12-01", monto: 1000 })));
}
test("Colaborador: comprobante de su préstamo se guarda", () => assertSucceeds(addDoc(collection(ctx("col1"), "comprobantes"), { pid: "pCli1", reg: "r1", fecha: "2026-12-01", monto: 500, data: JPG, mime: "image/jpeg", por: "col1" })));
test("Formulario público: foto JPEG del convenio se guarda", () => assertSucceeds(setDoc(doc(anon(), "solicitudes", "sol1", "docs", "ine_f"), { data: JPG })));
test("Vende tu auto: foto JPEG se guarda", () => assertSucceeds(setDoc(doc(anon(), "ventas", "ven1", "fotos", "01"), { slot: "frente", i: 1, data: JPG })));
test("Comprobante de ~900 KB válido se guarda", () => assertSucceeds(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: "data:image/jpeg;base64,/9j/" + "Q".repeat(898996) }))));

// ---- Cargas inválidas se rechazan (todos los roles y todas las entradas) ----
for (const [n, d] of Object.entries(MALOS)) {
  test(`Cliente: comprobante ${n} se rechaza`, () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: d, mime: n === "PDF_FALSO" ? "application/pdf" : "image/jpeg" }))));
  test(`Cliente: expediente ${n} se rechaza`, () => assertFails(junto(ctx("cli1"), "cli1", "ine_f", exp({ data: d }))));
  test(`Colaborador: comprobante ${n} se rechaza`, () => assertFails(addDoc(collection(ctx("col1"), "comprobantes"), { pid: "pCli1", reg: "r1", fecha: "2026-12-01", monto: 500, data: d, mime: "image/jpeg", por: "col1" })));
  test(`Administrador: comprobante ${n} se rechaza`, () => assertFails(setDoc(doc(adm(), "comprobantes", "a" + n), comp({ data: d, por: "adm" }))));
  test(`Administrador: expediente ${n} se rechaza`, () => assertFails(junto(adm(), "cli1", "otro", exp({ data: d, por: "adm" }))));
  test(`Administrador: recibo ${n} se rechaza`, () => assertFails(setDoc(doc(adm(), "recibos", "m" + n), { uid: "inv1", data: d, mime: "image/jpeg", fecha: "2026-12-01", monto: 1 })));
  test(`Formulario público (convenio): ${n} se rechaza`, () => assertFails(setDoc(doc(anon(), "solicitudes", "sol1", "docs", "ine_r"), { data: d })));
  test(`Vende tu auto: ${n} se rechaza`, () => assertFails(setDoc(doc(anon(), "ventas", "ven1", "fotos", "02"), { slot: "frente", i: 2, data: d })));
}
test("Mime distinto al contenido (PDF real con mime de foto) se rechaza", () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: PDF, mime: "image/jpeg" }))));
test("Mime distinto al contenido (foto con mime de PDF) se rechaza", () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: JPG, mime: "application/pdf" }))));
test("Formulario público: PNG (solo se acepta JPEG) se rechaza", () => assertFails(setDoc(doc(anon(), "ventas", "ven1", "fotos", "03"), { slot: "frente", i: 3, data: PNG })));
test("Comprobante de más de 1 MB se rechaza", () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: "data:image/jpeg;base64,/9j/" + "A".repeat(1000001) }))));
test("Comprobante con campos extra se rechaza", () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ confirmado: true }))));
test("Comprobante con monto de texto se rechaza", () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ monto: "1500" }))));
test("Comprobante de un préstamo ajeno se rechaza", () => assertFails(addDoc(collection(ctx("otro"), "comprobantes"), comp({ por: "otro" }))));

// ---- Archivos viejos inválidos: se pueden leer y gestionar, pero no reemplazar con otro inválido ----
test("Administrador: lee un comprobante viejo inválido (la app lo bloquea al mostrar)", () => assertSucceeds(getDoc(doc(adm(), "comprobantes", "viejoMalo"))));
test("Administrador: rechaza un comprobante viejo inválido (cambia estado sin tocar el archivo)", () => assertSucceeds(updateDoc(doc(adm(), "comprobantes", "viejoMalo"), { estado: "rechazado", motivo: "Archivo no válido" })));
test("Administrador: no puede cambiar el archivo de un comprobante", () => assertFails(updateDoc(doc(adm(), "comprobantes", "viejoMalo"), { data: JPG })));
test("Administrador: borra un comprobante viejo inválido", async () => { const { deleteDoc } = await import("firebase/firestore"); await assertSucceeds(deleteDoc(doc(adm(), "comprobantes", "viejoMalo"))); });
test("Cliente: reemplaza su expediente viejo inválido por una foto válida", () => assertSucceeds(junto(ctx("cli1"), "cli1", "domicilio", exp())));
test("Cliente: no puede reemplazarlo por otro inválido", () => assertFails(junto(ctx("cli1"), "cli1", "domicilio", exp({ data: HTML }))));
