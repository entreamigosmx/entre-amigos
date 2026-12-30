// Bitácora de cambios financieros, de punta a punta: la app REAL (cotiza/) en Chromium con perfil de iPhone,
// contra los emuladores (demo-cotiza), con cuentas y datos ficticios. Nunca contacta producción.
// Comprueba que cada alta, cambio y borrado hecho desde la pantalla deja un registro exacto (antes y después),
// en cadena, y que la bitácora no se puede alterar. También la protección para no publicar reglas por accidente.
// Correr: npm run test:bitacora   (MODO=v7 REGLAS=<reglas v7> para la compatibilidad con las reglas actuales)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, devices } from "playwright";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, setDoc, getDoc, getDocs, collection, updateDoc, deleteDoc } from "firebase/firestore";
import { iniciar, cuenta, PROYECTO } from "./e2e/servidor.mjs";

const RAIZ = process.env.RAIZ || new URL("..", import.meta.url).pathname;
const REGLAS = process.env.REGLAS || join(RAIZ, "firestore.rules");
const V7 = process.env.MODO === "v7"; // reglas v7 activas: la app guarda como antes, sin bitácora
const EXE = process.env.CHROMIUM || "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome";
const ADMIN = readFileSync(join(RAIZ, "app.js"), "utf8").match(/const ADMINS = \["([^"]+)"/)[1];
const PASS = "prueba-123", COL = "colaborador.prueba@ejemplo.test";
let env, srv, nav, ids = {};

test.before(async () => {
  env = await initializeTestEnvironment({ projectId: PROYECTO, firestore: { rules: readFileSync(REGLAS, "utf8"), host: "127.0.0.1", port: 8080 } });
  srv = await iniciar(RAIZ);
  nav = await chromium.launch({ executablePath: EXE });
});
test.after(async () => { await nav?.close(); srv?.cerrar(); await env?.cleanup(); });

const sinReglas = (fn) => env.withSecurityRulesDisabled((c) => fn(c.firestore()));
const leer = async (ruta) => { let d; await sinReglas(async (db) => { const s = await getDoc(doc(db, ruta)); d = s.exists() ? s.data() : null; }); return d; };
const bitacora = async () => { let d; await sinReglas(async (db) => { d = (await getDocs(collection(db, "bitacora"))).docs.map((x) => ({ id: x.id, ...x.data() })); }); return d; };
const espera = async (fn, ms = 15000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 200)); } return v; };
const sinFecha = ({ fecha, ...x }) => x;

async function sembrar(vReglas) {
  await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROYECTO}/accounts`, { method: "DELETE" });
  await env.clearFirestore();
  ids.adm = await cuenta(ADMIN, PASS, "Admin Prueba");
  ids.col = await cuenta(COL, PASS, "Colaborador Prueba");
  await sinReglas(async (db) => {
    await setDoc(doc(db, "config", "reglas"), { v: vReglas, fecha: "2026-12-19T00:00:00.000Z" });
    await setDoc(doc(db, "usuarios", ids.adm), { rol: "admin", nombre: "Admin Prueba", email: ADMIN });
    await setDoc(doc(db, "usuarios", ids.col), { rol: "equipo", nombre: "Colaborador Prueba", email: COL });
    const base = { tipo: "interes", telefono: "", clienteUid: "", clienteEmail: "", tasa: 5, plazo: 0, inicio: "2026-11-01", cotId: "", garantia: "", desc: "", pagos: [], creado: "2026-11-01T12:00:00.000Z" };
    await setDoc(doc(db, "prestamos", "pr1prueba01"), { ...base, cliente: "Cliente Ficticio Uno", monto: 10000, por: ids.adm });
    await setDoc(doc(db, "prestamos", "pc1prueba01"), { ...base, cliente: "Cliente Ficticio Dos", monto: 8000, por: ids.col });
  });
}
async function abrir(email) {
  const ctx = await nav.newContext({ ...devices["iPhone 14"] });
  const r = { ctx, fuera: new Set(), errores: [] };
  await ctx.route("**/*", (rt) => { const u = new URL(rt.request().url()); if (u.hostname === "127.0.0.1") return rt.continue(); r.fuera.add(u.hostname); return rt.abort(); });
  r.p = await ctx.newPage();
  r.p.on("pageerror", (e) => r.errores.push(e.message));
  await r.p.goto(srv.url + "/");
  await r.p.fill("#l-mail", email); await r.p.fill("#l-pass", PASS); await r.p.click("#b-login");
  await r.p.locator("#v-app").waitFor({ state: "visible", timeout: 15000 });
  return r;
}
const pagar = async (p, pid, monto) => {
  await p.locator('[data-fx="pago"]').first().click();
  const f = p.locator(`form[data-pay="${pid}"]`); await f.waitFor();
  await f.locator("[name=m]").fill(monto); await f.getByRole("button", { name: "Guardar pago" }).click();
};
// Cada registro dice exactamente cómo estaba (antes) y cómo quedó (después), y los registros forman una cadena.
function revisaCadena(B, pid, final) {
  const L = B.filter((e) => e.doc === pid);
  const porBit = new Map(L.map((e) => [e.id, e]));
  // Del estado final hacia atrás: el documento apunta a su último registro; cada "antes" apunta al registro anterior.
  let e = final ? porBit.get(final.bit) : L.find((x) => x.accion === "borrar"), n = 0;
  if (final) assert.deepEqual(e.despues, final, "el último registro no coincide con el documento");
  while (e) { n++; const prev = e.antes && e.antes.bit ? porBit.get(e.antes.bit) : null; if (prev) assert.deepEqual(prev.despues, e.antes, "un 'antes' no coincide con el 'después' anterior"); e = prev; }
  assert.equal(n, L.length, "hay registros sueltos o falta alguno en la cadena");
  for (const x of L) { assert.ok(x.fecha?.toMillis() > 0); assert.ok(["crear", "cambiar", "borrar"].includes(x.accion)); }
  return L;
}

test(`administrador (${V7 ? "reglas v7: sin bitácora" : "reglas v8: con bitácora"}): pago, otro pago, corregir, quitar y borrar el préstamo`, async () => {
  await sembrar(V7 ? 7 : 8);
  const r = await abrir(ADMIN), p = r.p;
  await p.locator('#tabs [data-t="prestamos"]').click();
  await p.locator('[data-open="pr1prueba01"]').first().click();
  // 1. Primer pago
  await pagar(p, "pr1prueba01", "2,500");
  let d = await espera(async () => { const x = await leer("prestamos/pr1prueba01"); return x?.pagos?.length === 1 && x; });
  assert.equal(d.pagos[0].monto, 2500);
  // 2. Segundo pago
  await pagar(p, "pr1prueba01", "3,000");
  d = await espera(async () => { const x = await leer("prestamos/pr1prueba01"); return x?.pagos?.length === 2 && x; });
  // 3. Corregir el segundo pago (Editar)
  await p.locator('[data-payed="pr1prueba01:1"]').first().click();
  const fe = p.locator('form[data-payedf="pr1prueba01:1"]'); await fe.waitFor();
  await fe.locator("[name=m]").fill("3,100"); await fe.locator('button[type="submit"]').click();
  d = await espera(async () => { const x = await leer("prestamos/pr1prueba01"); return x?.pagos?.[1]?.monto === 3100 && x; });
  // 4. Quitar el primer pago (dos toques)
  const q = p.locator('[data-rmpay="pr1prueba01:0"]').first(); await q.click(); await q.click();
  d = await espera(async () => { const x = await leer("prestamos/pr1prueba01"); return x?.pagos?.length === 1 && x; });
  assert.equal(d.pagos[0].monto, 3100);
  if (V7) {
    assert.equal(d.bit, undefined); assert.equal((await bitacora()).length, 0, "con reglas v7 no se escribe bitácora");
  } else {
    const L = revisaCadena(await bitacora(), "pr1prueba01", d);
    assert.equal(L.length, 4, "4 cambios = 4 registros");
    assert.ok(L.every((x) => x.por === ids.adm && x.col === "prestamos" && x.accion === "cambiar"));
    assert.equal(L.find((x) => !x.antes.bit).antes.pagos.length, 0, "el primer registro parte del préstamo como estaba (sin pagos)");
  }
  // 5. Borrar el préstamo completo (dos toques): la copia completa queda en la bitácora.
  const del = p.locator('[data-delp="pr1prueba01"]');
  await del.evaluate((b) => { const x = b.closest("details"); if (x) x.open = true; });
  await del.click(); await del.click();
  await espera(async () => (await leer("prestamos/pr1prueba01")) === null);
  if (!V7) {
    const B = await bitacora(), b = B.find((x) => x.accion === "borrar");
    assert.deepEqual(b.antes, d, "la copia del borrado es el préstamo completo");
    assert.equal(b.despues, null); assert.equal(b.id, "b_prestamos_pr1prueba01_" + d.bit, "el borrado lleva el último registro del préstamo");
    revisaCadena(B, "pr1prueba01", null);
  }
  assert.deepEqual(r.errores, []);
  for (const h of r.fuera) assert.ok(!/firestore|firebase|identitytoolkit|securetoken|^www\.googleapis\.com$/.test(h), "intentó conectar a " + h);
  await r.ctx.close();
});

test(`colaborador (${V7 ? "reglas v7: sin bitácora, como hoy en producción" : "reglas v8: queda a su nombre en la bitácora"}): registra un pago en su préstamo`, async () => {
  await sembrar(V7 ? 7 : 8);
  const r = await abrir(COL), p = r.p;
  await p.locator('#tabs [data-t="prestamos"]').click();
  await p.locator('[data-open="pc1prueba01"]').first().click();
  await pagar(p, "pc1prueba01", "1,000");
  const d = await espera(async () => { const x = await leer("prestamos/pc1prueba01"); return x?.pagos?.length === 1 && x; });
  if (V7) assert.equal((await bitacora()).length, 0);
  else { const [e] = revisaCadena(await bitacora(), "pc1prueba01", d); assert.equal(e.por, ids.col); }
  assert.deepEqual(r.errores, []); await r.ctx.close();
});

if (!V7) test("bitácora inalterable desde la app y visible solo para el administrador (Ajustes > Historial)", async () => {
  await sembrar(8);
  const r = await abrir(ADMIN), p = r.p;
  await p.locator('#tabs [data-t="prestamos"]').click();
  await p.locator('[data-open="pr1prueba01"]').first().click();
  await pagar(p, "pr1prueba01", "2,500");
  await espera(async () => (await bitacora()).length === 1);
  await p.locator('#tabs [data-t="tasas"]').click();
  await p.locator("#bit-ver").click();
  const t = p.locator("#bit-out table"); await t.waitFor();
  assert.match(await t.innerText(), /Préstamo: Cliente Ficticio Uno.*Tú.*pagos.*\+1 pago/s);
  // Con la sesión del administrador en la propia app: no puede editar ni borrar un registro.
  const [e] = await bitacora();
  const intento = await p.evaluate(async (id) => {
    const F = await import("/__fb.js"); const db = F.getFirestore(F.getApp());
    const r = []; for (const f of [() => F.updateDoc(F.doc(db, "bitacora", id), { por: "x" }), () => F.deleteDoc(F.doc(db, "bitacora", id))]) { try { await f(); r.push("se pudo"); } catch (x) { r.push(x.code); } }
    try { await F.updateDoc(F.doc(db, "prestamos", "pr1prueba01"), { monto: 1 }); r.push("se pudo"); } catch (x) { r.push(x.code); }
    return r;
  }, e.id);
  assert.deepEqual(intento, ["permission-denied", "permission-denied", "permission-denied"]);
  assert.equal((await leer("prestamos/pr1prueba01")).monto, 10000);
  await r.ctx.close();
});

test("reglas: ya no se publican con un toque; el aviso solo informa y Publicar pide la frase exacta", async () => {
  await sembrar(7);
  const r = await abrir(ADMIN), p = r.p;
  const ban = p.locator("#rules-banner");
  await ban.getByText("sin publicar").waitFor({ timeout: 15000 });
  assert.equal(await ban.locator("button").count(), 0, "el aviso no debe tener botón de publicar");
  await p.locator('#tabs [data-t="tasas"]').click();
  const out = p.locator("#rules-now-out");
  await p.locator("#rules-now").click();
  await out.waitFor();
  assert.match(await out.innerText(), /escribe exactamente: PUBLICAR REGLAS \d+/);
  await p.locator("#rules-frase").fill("publicar");
  await p.locator("#rules-now").click();
  assert.match(await out.innerText(), /escribe exactamente/);
  // Nunca intentó pedir permiso a Google ni hablar con la API de reglas.
  assert.ok(![...r.fuera].some((h) => /firebaserules|accounts\.google\.com|oauth2/.test(h)), [...r.fuera].join(","));
  assert.equal((await leer("config/reglas")).v, 7);
  await r.ctx.close();
});

if (!V7) test("sin internet: registrar un pago avisa en pantalla que no se guardó y no deja nada a medias", async () => {
  await sembrar(8);
  const r = await abrir(ADMIN), p = r.p;
  await p.locator('#tabs [data-t="prestamos"]').click();
  await p.locator('[data-open="pr1prueba01"]').first().click();
  await r.ctx.setOffline(true);
  await pagar(p, "pr1prueba01", "2,500");
  await p.locator("#bit-err").waitFor({ timeout: 40000 });
  assert.match(await p.locator("#bit-err").innerText(), /No se guardó/);
  await r.ctx.setOffline(false);
  assert.equal((await leer("prestamos/pr1prueba01")).pagos.length, 0);
  assert.equal((await bitacora()).length, 0);
  await r.ctx.close();
});
