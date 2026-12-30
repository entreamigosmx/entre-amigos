// I-6 e I-4 CORREGIDOS en la app REAL (cotiza/, v95) en Chromium con perfil de iPhone, contra los emuladores
// (demo-cotiza), con cuentas y datos ficticios. Nunca contacta producción.
// Para simular "otro dispositivo cambió algo y este celular todavía no se entera", esa pantalla deja de recibir
// avisos de cambios (solo en pruebas, e2e/fb-entrada.mjs): se queda con la copia vieja, como un celular con señal mala.
// Correr: npm run test:bitacora   (MODO=v7 REGLAS=<reglas v7> para las reglas de producción)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, devices } from "playwright";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, setDoc, getDoc, getDocs, collection, updateDoc, arrayUnion } from "firebase/firestore";
import { iniciar, cuenta, PROYECTO } from "./e2e/servidor.mjs";

const RAIZ = process.env.RAIZ || new URL("..", import.meta.url).pathname;
const REGLAS = process.env.REGLAS || join(RAIZ, "firestore.rules");
const V7 = process.env.MODO === "v7";
const EXE = process.env.CHROMIUM || "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome";
const ADMIN = readFileSync(join(RAIZ, "app.js"), "utf8").match(/const ADMINS = \["([^"]+)"/)[1];
const PASS = "prueba-123", PID = "pr1prueba01";
let env, srv, nav, ids = {};
const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const P = (i) => ({ monto: 1000 * i, fecha: "2026-12-0" + i, reg: "2026-12-0" + i + "T10:00:00.000Z", regPor: "x" });

test.before(async () => {
  env = await initializeTestEnvironment({ projectId: PROYECTO, firestore: { rules: readFileSync(REGLAS, "utf8"), host: "127.0.0.1", port: 8080 } });
  srv = await iniciar(RAIZ);
  nav = await chromium.launch({ executablePath: EXE });
});
test.after(async () => { await nav?.close(); srv?.cerrar(); await env?.cleanup(); });

const sinReglas = (fn) => env.withSecurityRulesDisabled((c) => fn(c.firestore()));
const leer = async (ruta) => { let d; await sinReglas(async (db) => { const s = await getDoc(doc(db, ruta)); d = s.exists() ? s.data() : null; }); return d; };
const bitacora = async () => { let d; await sinReglas(async (db) => { d = (await getDocs(collection(db, "bitacora"))).docs.map((x) => x.data()); }); return d; };
const espera = async (fn, ms = 15000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 200)); } return v; };

async function sembrar(vConfig, pagos = [], extra) {
  await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROYECTO}/accounts`, { method: "DELETE" });
  await env.clearFirestore();
  ids.adm = await cuenta(ADMIN, PASS, "Admin Prueba");
  await sinReglas(async (db) => {
    if (vConfig != null) await setDoc(doc(db, "config", "reglas"), { v: vConfig, fecha: "2026-12-19T00:00:00.000Z" });
    await setDoc(doc(db, "usuarios", ids.adm), { rol: "admin", nombre: "Admin Prueba", email: ADMIN });
    await setDoc(doc(db, "prestamos", PID), { tipo: "interes", telefono: "", clienteUid: "", clienteEmail: "", tasa: 5, plazo: 0, inicio: "2026-11-01", cotId: "", garantia: "", desc: "", creado: "2026-11-01T12:00:00.000Z", cliente: "Cliente Ficticio Uno", monto: 10000, por: ids.adm, pagos });
    if (extra) await extra(db);
  });
}
async function abrir() {
  const ctx = await nav.newContext({ ...devices["iPhone 14"] });
  const r = { ctx, fuera: new Set(), errores: [] };
  // "Sordo": la pantalla se queda con la copia vieja (ver e2e/fb-entrada.mjs); escribir sigue funcionando.
  r.sordo = async () => { await r.p.evaluate(() => { globalThis.__sordo = true; }); };
  await ctx.route("**/*", (rt) => {
    const u = new URL(rt.request().url());
    if (u.hostname !== "127.0.0.1") { r.fuera.add(u.hostname); return rt.abort(); }
    return rt.continue();
  });
  r.p = await ctx.newPage();
  r.p.on("pageerror", (e) => r.errores.push(e.message));
  await r.p.goto(srv.url + "/");
  await r.p.fill("#l-mail", ADMIN); await r.p.fill("#l-pass", PASS); await r.p.click("#b-login");
  await r.p.locator("#v-app").waitFor({ state: "visible", timeout: 15000 });
  await r.p.locator('#tabs [data-t="prestamos"]').click();
  await r.p.locator(`[data-open="${PID}"]`).first().click();
  return r;
}
const pagar = async (p, monto) => {
  if (!(await p.locator(`form[data-pay="${PID}"]`).count())) await p.locator('[data-fx="pago"]').first().click();
  const f = p.locator(`form[data-pay="${PID}"]`); await f.waitFor();
  await f.locator("[name=m]").fill(monto); await f.getByRole("button", { name: "Guardar pago" }).click();
  return f;
};
const comoV = V7 ? "reglas v7" : "reglas v8";

test(`I-6 CORREGIDO en la app (${comoV}): Quitar con la pantalla atrasada no borra el pago que entró desde otro dispositivo`, async () => {
  await sembrar(V7 ? 7 : 8, [P(1), P(2)]);
  const r = await abrir(), p = r.p;
  await p.locator(`[data-rmpay="${PID}:1"]`).first().waitFor();
  await r.sordo();
  await sinReglas((db) => updateDoc(doc(db, "prestamos", PID), { pagos: arrayUnion(P(3)) })); // otro dispositivo
  const q = p.locator(`[data-rmpay="${PID}:1"]`).first(); await q.click(); await q.click();
  const d = await espera(async () => { const x = await leer("prestamos/" + PID); return x.pagos.length < 3 && x; });
  assert.deepEqual(d.pagos.map((x) => x.monto), [1000, 3000], "con la versión anterior queda solo [1000]: se pierde el de 3000");
  assert.deepEqual(r.errores, []); await r.ctx.close();
});

test(`I-6 CORREGIDO en la app (${comoV}): Editar un pago que otro dispositivo ya cambió avisa y no lo pisa`, async () => {
  await sembrar(V7 ? 7 : 8, [P(1), P(2)]);
  const r = await abrir(), p = r.p;
  await p.locator(`[data-payed="${PID}:0"]`).first().click();
  const fe = p.locator(`form[data-payedf="${PID}:0"]`); await fe.waitFor();
  await r.sordo();
  await sinReglas((db) => updateDoc(doc(db, "prestamos", PID), { pagos: [{ ...P(1), monto: 1500 }, P(2)] })); // otro lo corrigió
  await fe.locator("[name=m]").fill("1,800"); await fe.locator('button[type="submit"]').click();
  await p.waitForTimeout(3000);
  assert.deepEqual((await leer("prestamos/" + PID)).pagos.map((x) => x.monto), [1500, 2000], "con la versión anterior se pisa la corrección del otro dispositivo");
  await p.locator("#bit-err").waitFor({ timeout: 20000 });
  assert.match(await p.locator("#bit-err").innerText(), /lo cambiaron o lo quitaron en otro dispositivo/);
  await r.ctx.close();
});

test(`I-4 CORREGIDO en la app (${comoV}): el mismo comprobante confirmado desde dos dispositivos deja un solo pago`, async () => {
  const comp = { pid: PID, por: "cliente-ficticio", estado: "por revisar", monto: 2500, fecha: "2026-12-15", nota: "", data: "data:image/png;base64,iVBORw0KGgo=", mime: "image/png", creado: "2026-12-15T09:00:00.000Z" };
  await sembrar(V7 ? 7 : 8, [P(1)], (db) => setDoc(doc(db, "comprobantes", "comp1prueba"), comp));
  const A = await abrir(), B = await abrir();
  await A.p.locator('[data-cok="comp1prueba"]').waitFor(); await B.p.locator('[data-cok="comp1prueba"]').waitFor();
  await B.sordo(); // el segundo dispositivo no se entera de que A ya confirmó
  await A.p.locator('[data-cok="comp1prueba"]').click();
  await espera(async () => (await leer("comprobantes/comp1prueba")).estado === "confirmado");
  await B.p.locator('[data-cok="comp1prueba"]').click();
  await B.p.waitForTimeout(3000);
  const d = await leer("prestamos/" + PID);
  assert.equal(d.pagos.length, 2, "con la versión anterior quedan dos pagos del mismo comprobante");
  assert.equal(d.pagos.filter((x) => x.cid === "comp1prueba").length, 1);
  await B.p.locator("#bit-err").waitFor({ timeout: 20000 });
  assert.match(await B.p.locator("#bit-err").innerText(), /ya lo revisaron en otro dispositivo/);
  if (!V7) assert.equal((await bitacora()).length, 1);
  await A.ctx.close(); await B.ctx.close();
});

test(`I-4 CORREGIDO en la app (${comoV}): un pago igual (mismo monto y fecha) pide un segundo toque y se puede guardar`, async () => {
  await sembrar(V7 ? 7 : 8, []);
  const r = await abrir(), p = r.p;
  await pagar(p, "2,500");
  await espera(async () => (await leer("prestamos/" + PID)).pagos.length === 1);
  const f = await pagar(p, "2,500");
  await f.locator(".igual").waitFor();
  assert.match(await f.locator(".igual").innerText(), /Ya hay un pago de \$2,500.*Si es otro pago, toca Guardar otra vez/s);
  await p.waitForTimeout(800);
  assert.equal((await leer("prestamos/" + PID)).pagos.length, 1, "no se guardó sin el segundo toque");
  await f.getByRole("button", { name: "Guardar pago" }).click();
  const d = await espera(async () => { const x = await leer("prestamos/" + PID); return x.pagos.length === 2 && x; });
  assert.ok(d.pagos.every((x) => x.monto === 2500 && x.fecha === hoy())); assert.notEqual(d.pagos[0].reg, d.pagos[1].reg);
  // Otro monto no pide nada.
  await pagar(p, "700");
  await espera(async () => (await leer("prestamos/" + PID)).pagos.length === 3);
  assert.deepEqual(r.errores, []); await r.ctx.close();
});

test(`bitácora en la app (${comoV}): config/reglas ${V7 ? "dice v8 pero las activas son v7" : "falta o dice v7 pero las activas son v8"}: el pago se guarda sin error`, async () => {
  await sembrar(V7 ? 8 : null, []);
  const r = await abrir(), p = r.p;
  await pagar(p, "1,234");
  const d = await espera(async () => { const x = await leer("prestamos/" + PID); return x.pagos.length === 1 && x; });
  assert.equal(await p.locator("#bit-err").count(), 0, "no debe salir 'No se guardó'");
  const B = await bitacora();
  assert.equal(B.length, 1, V7 ? "v7 acepta el registro aunque no lo exige" : "con v8 el pago lleva su registro");
  assert.deepEqual(B[0].despues, d);
  await r.ctx.close();
});
