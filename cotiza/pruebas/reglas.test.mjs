// Pruebas de las reglas de Firestore del CRM (cotiza/firestore.rules).
// TODOS los datos son ficticios. Nunca usar datos reales de clientes ni el proyecto de producción.
// Correr: cd cotiza/pruebas && npm install && npm test   (necesita Java 11+)
import { readFileSync } from "node:fs";
import { test, before, after, beforeEach } from "node:test";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, addDoc, collection, query, where, getDocs } from "firebase/firestore";

const ADMIN = { email: "jesusreynosoalfaro@gmail.com", email_verified: true }; // correo del administrador que ya está en las reglas
let env;
// Igual que en producción: todo token trae email y email_verified.
const ctx = (uid, tok = {}) => env.authenticatedContext(uid, { email: uid + "@ejemplo.test", email_verified: true, ...tok }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const seed = (fn) => env.withSecurityRulesDisabled((c) => fn(c.firestore()));

const JPG = "data:image/jpeg;base64,/9j/" + "A".repeat(3996) + "==";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";
const WEBP = "data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAA=";
const PDF_FALSO = "data:application/pdf;base64,PGh0bWw+PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0PjwvaHRtbD4="; // HTML que dice ser PDF
const JPG_FALSO = "data:image/jpeg;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+"; // SVG que dice ser JPEG
const PDF = "data:application/pdf;base64,JVBERi0xLjQK";
const HTML = "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==";
const SVG = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=";
const ROMPE = 'data:image/jpeg;base64,AAAA" onerror="alert(1)';

before(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-cotiza", firestore: { rules: readFileSync(process.env.REGLAS || new URL("../firestore.rules", import.meta.url), "utf8") } });
});
after(async () => env && env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await seed(async (db) => {
    await setDoc(doc(db, "usuarios", "cli1"), { nombre: "Cliente Ficticio Uno", email: "cliente1@ejemplo.test", rol: "cliente", solicita: "", telefono: "3300000001" });
    await setDoc(doc(db, "usuarios", "col1"), { nombre: "Colaborador Ficticio", email: "colab@ejemplo.test", rol: "equipo" });
    await setDoc(doc(db, "usuarios", "emp1"), { nombre: "Admin Empresa A", email: "rh@empresa-a.test", rol: "empresa", empresa: "empA" });
    await setDoc(doc(db, "usuarios", "otro"), { nombre: "Usuario Ajeno", email: "ajeno@ejemplo.test", rol: "cliente" });
    await setDoc(doc(db, "empresas", "empA"), { nombre: "Empresa A Ficticia" });
    await setDoc(doc(db, "empresas", "empB"), { nombre: "Empresa B Ficticia" });
    await setDoc(doc(db, "prestamos", "pCli1"), { cliente: "Cliente Ficticio Uno", monto: 10000, por: "col1", clienteUid: "cli1", clienteEmail: "", pagos: [] });
    await setDoc(doc(db, "prestamos", "pCol"), { cliente: "Cliente Sin Cuenta", monto: 5000, por: "col1", clienteUid: "", clienteEmail: "", pagos: [{ reg: "r1", monto: 500 }] });
    await setDoc(doc(db, "cotizaciones", "cotEnviada"), { cliente: "Prospecto Ficticio", telefono: "3300000009", monto: 20000, por: "col1", estado: "cotizado" });
    await setDoc(doc(db, "cotizaciones", "cotBorrador"), { cliente: "Prospecto Ficticio", monto: 20000, por: "col1", estado: "borrador" });
    await setDoc(doc(db, "cotizaciones", "cotAceptada"), { cliente: "Prospecto Ficticio", monto: 20000, por: "col1", estado: "aceptado", aceptadoPor: "cli1" });
    await setDoc(doc(db, "solicitudes", "sol1"), { nombre: "Solicitante Ficticio", monto: 5000, estado: "nueva" });
    await setDoc(doc(db, "ventas", "ven1"), { nombre: "Vendedor Ficticio", marca: "Marca", modelo: "Modelo", nFotos: 2, estado: "nueva" });
  });
});

// ---------- V3: el usuario no cambia nada que le dé permisos ----------
test("V3: cliente puede cambiar su teléfono", () => assertSucceeds(updateDoc(doc(ctx("cli1"), "usuarios", "cli1"), { telefono: "3300000002" })));
for (const [campo, valor] of [["rol", "admin"], ["rol", "equipo"], ["empresa", "empB"], ["inversionista", true], ["convenioOk", true], ["solicita", "equipo"], ["email", "otro@ejemplo.test"]]) {
  test(`V3: cliente NO puede cambiar ${campo}`, () => assertFails(updateDoc(doc(ctx("cli1"), "usuarios", "cli1"), { [campo]: valor })));
}
test("V3: admin de empresa NO puede cambiarse de empresa", () => assertFails(updateDoc(doc(ctx("emp1"), "usuarios", "emp1"), { empresa: "empB" })));
test("V3: cliente marca UN documento como pendiente", () => assertSucceeds(updateDoc(doc(ctx("cli1"), "usuarios", "cli1"), { "docs.ine_f": "pendiente" })));
test("V3: cliente NO se aprueba su propio documento", () => assertFails(updateDoc(doc(ctx("cli1"), "usuarios", "cli1"), { "docs.ine_f": "aprobado" })));
test("V3: alta nueva como cliente con datos básicos", () =>
  assertSucceeds(setDoc(doc(ctx("nuevo"), "usuarios", "nuevo"), { nombre: "Nuevo Ficticio", email: "nuevo@ejemplo.test", rol: "cliente", solicita: "equipo", telefono: "", creado: "2026-12-09" })));
for (const extra of [{ inversionista: true }, { convenioOk: true }, { empresa: "empA" }, { rol: "equipo" }, { rol: "admin" }]) {
  test(`V3: alta nueva NO puede traer ${JSON.stringify(extra)}`, () =>
    assertFails(setDoc(doc(ctx("nuevo"), "usuarios", "nuevo"), { nombre: "N", email: "nuevo@ejemplo.test", rol: "cliente", solicita: "", telefono: "", ...extra })));
}
test("V3: alta nueva NO puede poner el correo de otra persona", () =>
  assertFails(setDoc(doc(ctx("nuevo"), "usuarios", "nuevo"), { nombre: "N", email: "victima@ejemplo.test", rol: "cliente", solicita: "", telefono: "" })));
test("V3: el administrador sí asigna empresa", () => assertSucceeds(updateDoc(doc(ctx("adm", ADMIN), "usuarios", "emp1"), { empresa: "empB" })));

// ---------- V5: cotizaciones ----------
test("V5: con el enlace se abre una cotización enviada", () => assertSucceeds(getDoc(doc(ctx("otro"), "cotizaciones", "cotEnviada"))));
test("V5: un borrador NO se abre con el enlace", () => assertFails(getDoc(doc(ctx("otro"), "cotizaciones", "cotBorrador"))));
test("V5: una cotización aceptada NO la abre otra persona", () => assertFails(getDoc(doc(ctx("otro"), "cotizaciones", "cotAceptada"))));
test("V5: una cotización aceptada sí la abre quien la aceptó", () => assertSucceeds(getDoc(doc(ctx("cli1"), "cotizaciones", "cotAceptada"))));
test("V5: quien la hizo sí la abre", () => assertSucceeds(getDoc(doc(ctx("col1"), "cotizaciones", "cotBorrador"))));
test("V5: sin sesión no se abre nada", () => assertFails(getDoc(doc(anon(), "cotizaciones", "cotEnviada"))));

// ---------- V6: el colaborador no da acceso a terceros ----------
test("V6: colaborador NO cambia clienteEmail", () => assertFails(updateDoc(doc(ctx("col1"), "prestamos", "pCol"), { clienteEmail: "tercero@ejemplo.test" })));
test("V6: colaborador NO cambia clienteUid", () => assertFails(updateDoc(doc(ctx("col1"), "prestamos", "pCol"), { clienteUid: "otro" })));
test("V6: colaborador sí agrega un pago", () => assertSucceeds(updateDoc(doc(ctx("col1"), "prestamos", "pCol"), { pagos: [{ reg: "r1", monto: 500 }, { reg: "r2", monto: 500 }] })));
test("V6: colaborador NO borra pagos", () => assertFails(updateDoc(doc(ctx("col1"), "prestamos", "pCol"), { pagos: [] })));
test("V6: colaborador crea préstamo sin correo ni cuenta", () => assertSucceeds(addDoc(collection(ctx("col1"), "prestamos"), { cliente: "Ficticio", monto: 1000, por: "col1", clienteUid: "", clienteEmail: "" })));
test("V6: colaborador NO crea préstamo con correo de un tercero", () => assertFails(addDoc(collection(ctx("col1"), "prestamos"), { cliente: "F", monto: 1000, por: "col1", clienteUid: "", clienteEmail: "tercero@ejemplo.test" })));
test("V6: colaborador NO crea préstamo ligado a una cuenta", () => assertFails(addDoc(collection(ctx("col1"), "prestamos"), { cliente: "F", monto: 1000, por: "col1", clienteUid: "otro", clienteEmail: "" })));
test("V6: colaborador NO crea préstamo de una empresa", () => assertFails(addDoc(collection(ctx("col1"), "prestamos"), { cliente: "F", monto: 1000, por: "col1", clienteUid: "", clienteEmail: "", empresa: "empA" })));
test("V6: el administrador sí liga el correo", () => assertSucceeds(updateDoc(doc(ctx("adm", ADMIN), "prestamos", "pCol"), { clienteEmail: "cliente1@ejemplo.test" })));

// ---------- V10 / V15: comprobantes y archivos ----------
const comp = (extra = {}) => ({ pid: "pCli1", por: "cli1", estado: "por revisar", monto: 1500, fecha: "2026-12-01", nota: "", data: JPG, mime: "image/jpeg", creado: "2026-12-01T10:00:00Z", ...extra });
test("V10: cliente manda comprobante JPG válido", () => assertSucceeds(addDoc(collection(ctx("cli1"), "comprobantes"), comp())));
test("V10: cliente manda comprobante PDF válido", () => assertSucceeds(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: PDF, mime: "application/pdf" }))));
test("V10: comprobante de abono a capital", () => assertSucceeds(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ tipo: "capital" }))));
for (const [n, d] of [["HTML", HTML], ["SVG", SVG], ["texto que rompe la etiqueta", ROMPE]]) {
  test(`V15: comprobante con ${n} se rechaza`, () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: d }))));
}
test("V10: comprobante de más de 1 MB se rechaza", () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: "data:image/jpeg;base64,/9j/" + "A".repeat(1000001) }))));
test("V10: comprobante con campos extra se rechaza", () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ confirmado: true }))));
test("V10: comprobante con monto de texto se rechaza", () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ monto: "1500" }))));
test("V10: comprobante de un préstamo ajeno se rechaza", () => assertFails(addDoc(collection(ctx("otro"), "comprobantes"), comp({ por: "otro" }))));
test("V10: comprobante ya 'confirmado' por el cliente se rechaza", () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ estado: "confirmado" }))));
test("V10: colaborador sube comprobante de su préstamo", () =>
  assertSucceeds(addDoc(collection(ctx("col1"), "comprobantes"), { pid: "pCol", reg: "r1", fecha: "2026-12-01", monto: 500, data: JPG, mime: "image/jpeg", por: "col1" })));
test("V15: colaborador NO sube HTML", () =>
  assertFails(addDoc(collection(ctx("col1"), "comprobantes"), { pid: "pCol", reg: "r1", fecha: "2026-12-01", monto: 500, data: HTML, mime: "application/pdf", por: "col1" })));
test("V10: comprobante grande pero válido (~900 KB) pasa", () =>
  assertSucceeds(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: "data:image/jpeg;base64,/9j/" + "Q".repeat(898996) }))));

const exp = (extra = {}) => ({ data: JPG, mime: "image/jpeg", nombre: "ine.jpg", fecha: "2026-12-01", fechaDoc: "", estado: "pendiente", nota: "", por: "cli1", ...extra });
test("V15: cliente sube su INE (foto)", () => assertSucceeds(setDoc(doc(ctx("cli1"), "expedientes", "cli1", "archivos", "ine_f"), exp())));
test("V15: cliente NO sube HTML a su expediente", () => assertFails(setDoc(doc(ctx("cli1"), "expedientes", "cli1", "archivos", "ine_f"), exp({ data: HTML }))));
test("V15: cliente NO se aprueba su documento", () => assertFails(setDoc(doc(ctx("cli1"), "expedientes", "cli1", "archivos", "ine_f"), exp({ estado: "aprobado" }))));
test("V15: cliente NO escribe en expediente ajeno", () => assertFails(setDoc(doc(ctx("otro"), "expedientes", "cli1", "archivos", "ine_f"), exp({ por: "otro" }))));

test("V15: formulario público sube foto JPG del convenio", () => assertSucceeds(setDoc(doc(anon(), "solicitudes", "sol1", "docs", "ine_f"), { data: JPG })));
test("V15: formulario público NO sube HTML", () => assertFails(setDoc(doc(anon(), "solicitudes", "sol1", "docs", "ine_f"), { data: HTML })));
test("V15: Vende tu auto sube foto JPG", () => assertSucceeds(setDoc(doc(anon(), "ventas", "ven1", "fotos", "01"), { slot: "frente", i: 1, data: JPG })));
test("V15: Vende tu auto NO sube texto que rompe la etiqueta", () => assertFails(setDoc(doc(anon(), "ventas", "ven1", "fotos", "02"), { slot: "frente", i: 2, data: ROMPE })));

// ---------- Acceso denegado por defecto ----------
test("Denegado por defecto: colección desconocida", () => assertFails(setDoc(doc(ctx("cli1"), "secreto", "x"), { a: 1 })));
test("Denegado por defecto: leer préstamos ajenos", () => assertFails(getDoc(doc(ctx("otro"), "prestamos", "pCli1"))));
test("Denegado por defecto: listar todos los préstamos sin ser admin", () => assertFails(getDocs(collection(ctx("col1"), "prestamos"))));
test("Colaborador lista solo los suyos", () => assertSucceeds(getDocs(query(collection(ctx("col1"), "prestamos"), where("por", "==", "col1")))));
test("Inversiones solo admin", () => assertFails(getDocs(collection(ctx("cli1"), "inversiones"))));
test("V3: cliente NO cambia dos documentos a la vez", () => assertFails(updateDoc(doc(ctx("cli1"), "usuarios", "cli1"), { "docs.ine_f": "pendiente", "docs.ine_r": "pendiente" })));
test("V3: cliente NO borra la marca de un documento aprobado", async () => {
  await seed((db) => updateDoc(doc(db, "usuarios", "cli1"), { "docs.ine_f": "aprobado" }));
  await assertFails(updateDoc(doc(ctx("cli1"), "usuarios", "cli1"), { "docs.ine_f": "rechazado" }));
});
test("V5: el cliente acepta una cotización enviada (flujo actual sigue funcionando)", () =>
  assertSucceeds(updateDoc(doc(ctx("cli1"), "cotizaciones", "cotEnviada"), { estado: "aceptado", aceptadoPor: "cli1", aceptadoEmail: "cli1@ejemplo.test", aceptadoNombre: "Cliente Ficticio Uno", aceptadoEn: "2026-12-09" })));
test("V5: un usuario sin correo verificado NO acepta", () =>
  assertFails(updateDoc(doc(ctx("cli1", { email_verified: false }), "cotizaciones", "cotEnviada"), { estado: "aceptado", aceptadoPor: "cli1" })));

// ---------- Contenido real vs tipo declarado ----------
test("Archivo: PNG real pasa", () => assertSucceeds(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: PNG, mime: "image/png" }))));
test("Archivo: WebP real pasa", () => assertSucceeds(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: WEBP, mime: "image/webp" }))));
test("Archivo: HTML que dice ser PDF se rechaza", () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: PDF_FALSO, mime: "application/pdf" }))));
test("Archivo: SVG que dice ser JPEG se rechaza", () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: JPG_FALSO }))));
test("Archivo: PDF real con mime de foto se rechaza", () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: PDF, mime: "image/jpeg" }))));
test("Archivo: foto real con mime de PDF se rechaza", () => assertFails(addDoc(collection(ctx("cli1"), "comprobantes"), comp({ data: JPG, mime: "application/pdf" }))));
test("Archivo: PNG en formulario público (solo JPEG) se rechaza", () => assertFails(setDoc(doc(anon(), "ventas", "ven1", "fotos", "03"), { slot: "frente", i: 3, data: PNG })));
test("Archivo: HTML que dice ser PDF en expediente se rechaza", () => assertFails(setDoc(doc(ctx("cli1"), "expedientes", "cli1", "archivos", "domicilio"), exp({ data: PDF_FALSO, mime: "application/pdf" }))));
