// Prueba de punta a punta de la app REAL (cotiza/) con cuentas de prueba, en pantallas de iPhone y iPad.
// Todo corre contra los emuladores (proyecto demo-cotiza) con datos ficticios. Cualquier conexión a otro servidor
// se bloquea y se anota; ntfy.sh se intercepta para revisar exactamente qué saldría en cada aviso.
// Correr:  npm run test:app      (o RAIZ=/otra/copia/cotiza GRUPOS=avisos npm run test:app)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, devices } from "playwright";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, updateDoc, setDoc, getDoc, getDocs, collection } from "firebase/firestore";
import { iniciar, cuenta, PROYECTO } from "./e2e/servidor.mjs";
import { PDF, HTML } from "./fixtures.mjs";

const RAIZ = process.env.RAIZ || new URL("..", import.meta.url).pathname;
const GRUPOS = (process.env.GRUPOS || "avisos,archivos,subidas").split(",");
// ¿La app tiene la migración de expedientes prendida? (false en la reversión segura)
const MIGRA = /const MIGRAR_EXPEDIENTES = true;/.test(readFileSync(new URL("../app.js", import.meta.url), "utf8"));
// REGLAS permite probar una app con otras reglas (p. ej. la app anterior con las reglas nuevas, para el regreso).
const REGLAS = process.env.REGLAS || join(RAIZ, "firestore.rules");
const EXE = process.env.CHROMIUM || "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome";
const ADMIN = readFileSync(join(RAIZ, "app.js"), "utf8").match(/const ADMINS = \["([^"]+)"/)[1];
const PASS = "prueba-123";
const CLI = { email: "cliente.prueba@ejemplo.test", nombre: "Clienta Ficticia Prueba", tel: "3311112222" };
// Si algo de esto aparece en un aviso, la prueba falla.
const SECRETOS = [CLI.nombre, "Clienta", "Ficticia", CLI.email, CLI.tel, "Nueva Persona", "nueva.persona", "3399998888", "7,777", "7777", "12,345", "12345", "pr1"];

let env, srv, nav, ids = {}, FOTO_PNG, FOTO_JPG, TMP;

test.before(async () => {
  env = await initializeTestEnvironment({ projectId: PROYECTO, firestore: { rules: readFileSync(REGLAS, "utf8"), host: "127.0.0.1", port: 8080 } });
  srv = await iniciar(RAIZ);
  nav = await chromium.launch({ executablePath: EXE });
  // Fotos reales hechas en el navegador (no son documentos reales).
  const p = await nav.newPage();
  [FOTO_PNG, FOTO_JPG] = await p.evaluate(() => { const c = document.createElement("canvas"); c.width = 320; c.height = 200; const g = c.getContext("2d");
    g.fillStyle = "#b6e21f"; g.fillRect(0, 0, 320, 200); g.fillStyle = "#000"; g.font = "28px sans-serif"; g.fillText("PRUEBA", 90, 110);
    return [c.toDataURL("image/png"), c.toDataURL("image/jpeg", 0.85)]; });
  await p.close();
  TMP = mkdtempSync(join(tmpdir(), "e2e-"));
  writeFileSync(join(TMP, "foto.png"), Buffer.from(FOTO_PNG.split(",")[1], "base64"));
  writeFileSync(join(TMP, "contrato.pdf"), Buffer.from(PDF.split(",")[1], "base64"));
  writeFileSync(join(TMP, "falso.pdf"), "<html><script>window.__xss=1</script></html>");
});
test.after(async () => { await nav?.close(); srv?.cerrar(); await env?.cleanup(); });

async function sembrar({ conCuentaCliente = true } = {}) {
  await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROYECTO}/accounts`, { method: "DELETE" });
  await env.clearFirestore();
  ids.adm = await cuenta(ADMIN, PASS, "Admin Prueba");
  ids.cli = conCuentaCliente ? await cuenta(CLI.email, PASS, CLI.nombre) : null;
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, "usuarios", ids.adm), { rol: "admin", nombre: "Admin Prueba", email: ADMIN });
    if (!ids.cli) return;
    await setDoc(doc(db, "usuarios", ids.cli), { rol: "cliente", nombre: CLI.nombre, email: CLI.email, telefono: CLI.tel, docs: { ine_f: "pendiente", constancia: "pendiente", domicilio: "aprobado" } });
    await setDoc(doc(db, "prestamos", "pr1"), { tipo: "garantia", cliente: CLI.nombre, telefono: CLI.tel, clienteUid: ids.cli, clienteEmail: CLI.email, monto: 12345, tasa: 5, plazo: 6, inicio: "2026-11-01", por: ids.adm, cotId: "", garantia: "auto", desc: "", pagos: [], creado: "2026-11-01T12:00:00.000Z" });
    const base = { nombre: "x", fecha: "2026-11-02T12:00:00.000Z", fechaDoc: "", nota: "", por: ids.cli };
    await setDoc(doc(db, "expedientes", ids.cli, "archivos", "ine_f"), { ...base, data: FOTO_JPG, mime: "image/jpeg", estado: "pendiente" });
    await setDoc(doc(db, "expedientes", ids.cli, "archivos", "constancia"), { ...base, data: PDF, mime: "application/pdf", estado: "pendiente" });
    // Archivo VIEJO no válido, guardado antes de la protección (y ya aprobado en su momento).
    await setDoc(doc(db, "expedientes", ids.cli, "archivos", "domicilio"), { ...base, data: HTML, mime: "image/jpeg", estado: "aprobado", fechaDoc: "2026-10-15" });
    // Documentos subidos antes de que tuviera cuenta (expedientes/p_pr1): uno nuevo y uno que choca con su INE actual.
    await setDoc(doc(db, "expedientes", "p_pr1", "archivos", "factura"), { ...base, por: ids.adm, data: FOTO_JPG, mime: "image/jpeg", estado: "aprobado" });
    await setDoc(doc(db, "expedientes", "p_pr1", "archivos", "ine_f"), { ...base, por: ids.adm, data: PDF, mime: "application/pdf", estado: "aprobado" });
  });
}
// FOTOS=/carpeta guarda capturas de pantalla de cada paso (para revisarlas a ojo).
const foto = async (p, nombre) => { if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, nombre + ".png") }); };
const leer = async (ruta) => { let d; await env.withSecurityRulesDisabled(async (c) => { const s = await getDoc(doc(c.firestore(), ruta)); d = s.exists() ? s.data() : null; }); return d; };
const esperarDoc = async (ruta, ok, ms = 15000) => { const t = Date.now(); let d; while (Date.now() - t < ms) { d = await leer(ruta); if (d && ok(d)) return d; await new Promise((r) => setTimeout(r, 200)); } return d; };
const lista = async (ruta) => { let d; await env.withSecurityRulesDisabled(async (c) => { d = (await getDocs(collection(c.firestore(), ruta))).docs.map((x) => x.data()); }); return d; };

async function abrir(perfil) {
  const ctx = await nav.newContext({ ...devices[perfil] });
  const r = { ctx, avisos: [], fuera: new Set(), errores: [] };
  await ctx.route("**/*", (rt) => {
    const q = rt.request(), u = new URL(q.url());
    if (u.hostname === "127.0.0.1") return rt.continue();
    r.fuera.add(u.hostname);
    if (u.hostname === "ntfy.sh") { r.avisos.push({ url: q.url(), headers: q.headers(), body: q.postData() || "" }); return rt.fulfill({ status: 200, contentType: "application/json", body: "{}" }); }
    return rt.abort();
  });
  r.p = await ctx.newPage();
  r.p.on("pageerror", (e) => r.errores.push(e.message));
  await r.p.goto(srv.url + "/");
  return r;
}
async function entrar(r, email) {
  await r.p.fill("#l-mail", email); await r.p.fill("#l-pass", PASS); await r.p.click("#b-login");
  await r.p.locator("#v-app").waitFor({ state: "visible", timeout: 15000 });
}
const sinFuga = (r) => {
  // Ninguna conexión a Firebase de producción (todas las salidas se bloquean igual; aquí se comprueba que ni lo intentó).
  // Otras salidas que la app intenta y se bloquean: tipos de cambio públicos, fuentes, wa.me.
  for (const h of r.fuera) assert.ok(!/firestore|firebase|identitytoolkit|securetoken|^www\.googleapis\.com$/.test(h), "intentó conectar a producción: " + h);
};
const avisoSinDatos = (a) => {
  const todo = [a.url, a.body, ...Object.entries(a.headers).filter(([k]) => !/^(user-agent|accept|content-type|referer|origin|sec-|content-length)/i.test(k)).map(([k, v]) => k + ":" + v)].join("\n");
  for (const s of SECRETOS) assert.ok(!todo.includes(s), `el aviso contiene "${s}":\n${todo}`);
  assert.equal(a.url, "https://ntfy.sh/entreamigos-avisos-7q4k9x2m");
  assert.equal(a.headers.click, "https://ventaentreamigos.com/cotiza/");
  assert.ok(!/\d{3,}/.test(a.body.replace(/\d{1,2}:\d{2}/g, "")), "el cuerpo trae números: " + a.body);
};

// ------------------------------- ARCHIVOS Y VISOR (#45) -------------------------------
if (GRUPOS.includes("archivos")) {
  for (const perfil of ["iPhone 14", "iPad Pro 11"]) {
    test(`${perfil} · cliente de prueba: foto y PDF válidos abren; el archivo viejo bloqueado no rompe nada; aprobado no se sustituye hasta reabrirlo`, async () => {
      await sembrar(); const r = await abrir(perfil); await entrar(r, CLI.email); const p = r.p;
      const box = p.locator("#docs-box"); await box.getByText("Mis documentos").waitFor();
      const item = (t) => box.locator(".item").filter({ hasText: t });
      // Foto válida
      await item("INE (frente)").getByRole("button", { name: "Ver en grande" }).click();
      const img = p.locator(".viewer .vbody img");
      assert.ok(await img.evaluate((i) => i.decode().then(() => i.naturalWidth)) > 0, "la foto no se dibujó");
      await foto(p, `${perfil.split(" ")[0]}-cliente-1-foto`);
      await p.locator(".viewer").getByRole("button", { name: "Cerrar" }).click();
      // PDF válido: no se incrusta; se abre aparte como PDF
      await item("Constancia").getByRole("button", { name: "Ver en grande" }).click();
      const a = p.locator(".viewer a[data-abrir-pdf]");
      const pdf = await a.evaluate(async (el) => { const b = await (await fetch(el.href)).blob(); return { tipo: b.type, ini: new TextDecoder().decode((await b.arrayBuffer()).slice(0, 5)), rel: el.rel }; });
      assert.deepEqual(pdf, { tipo: "application/pdf", ini: "%PDF-", rel: "noopener noreferrer" });
      assert.equal(await p.locator("iframe, embed, object").count(), 0);
      await foto(p, `${perfil.split(" ")[0]}-cliente-2-pdf`);
      await p.locator(".viewer").getByRole("button", { name: "Cerrar" }).click();
      // Archivo viejo no válido
      const dom = item("Comprobante de domicilio");
      assert.match(await dom.innerText(), /BLOQUEADO/i);
      assert.match(await dom.innerText(), /no se pudo abrir/i);
      await dom.scrollIntoViewIfNeeded(); await dom.getByRole("button", { name: "Ver en grande" }).click();
      await p.locator("[data-bloqueado]").first().waitFor();
      await foto(p, `${perfil.split(" ")[0]}-cliente-3-bloqueado`);
      assert.equal(await p.locator(".viewer").count(), 0);
      assert.equal(await p.evaluate(() => window.__xss), undefined);
      // Estaba aprobado: el cliente NO lo puede sustituir hasta que el administrador lo reabra.
      assert.equal(await dom.locator("input[data-up]").count(), 0, "no debe poder sustituir un documento aprobado");
      assert.match(await dom.innerText(), /Avísanos/);
      // El administrador lo reabre (rechazado con motivo): en la app del cliente aparece para subirlo otra vez.
      await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), "expedientes", ids.cli, "archivos", "domicilio"), { estado: "rechazado", nota: "El archivo no se pudo abrir" }));
      await dom.locator("input[data-up]").waitFor({ state: "attached", timeout: 15000 });
      // El cliente lo reemplaza con una foto válida (se guarda como JPEG y queda "En revisión")
      await dom.locator("input[data-fd]").fill("2026-12-01");
      await dom.locator("input[data-up]").setInputFiles(join(TMP, "foto.png"));
      await box.locator(".item").filter({ hasText: "Comprobante de domicilio" }).getByText("En revisión").waitFor({ timeout: 15000 });
      const guardado = await esperarDoc(`expedientes/${ids.cli}/archivos/domicilio`, (d) => d.estado === "pendiente");
      await foto(p, `${perfil.split(" ")[0]}-cliente-4-reemplazado`);
      assert.equal(guardado.estado, "pendiente"); assert.equal(guardado.mime, "image/jpeg"); assert.match(guardado.data, /^data:image\/jpeg;base64,\/9j\//);
      // Estado sincronizado en su cuenta (lo que cuenta la app del administrador)
      assert.equal((await esperarDoc(`usuarios/${ids.cli}`, (u) => u.docs && u.docs.domicilio === "pendiente"))?.docs?.domicilio, "pendiente");
      // Y la otra página de la app sigue funcionando: la INE de reverso también se sube.
      await item("INE (reverso)").locator("input[data-up]").setInputFiles(join(TMP, "foto.png"));
      await item("INE (reverso)").getByText("En revisión").waitFor({ timeout: 15000 });
      assert.deepEqual(r.errores, []); sinFuga(r); await r.ctx.close();
    });

    test(`${perfil} · administrador de prueba: revisa la foto y el PDF; el archivo viejo bloqueado se reabre sin perderse y se puede borrar`, async () => {
      await sembrar(); const r = await abrir(perfil); await entrar(r, ADMIN); const p = r.p;
      await p.locator('#tabs [data-t="prestamos"]').click();
      await p.locator('[data-open="pr1"]').first().click();
      await p.locator("details[data-docsec] > summary").click();
      const box = p.locator("#pdocs"); await box.getByText("Documentos").first().waitFor();
      const item = (t) => box.locator(".item").filter({ hasText: t });
      // Migración de documentos de antes de la cuenta: el nuevo se pasa; el que choca se conserva en los dos lados y se avisa.
      if (!MIGRA) {
        // Reversión segura (migración apagada): no se mueve ni se borra nada.
        await p.waitForTimeout(3000);
        assert.equal(await p.locator("[data-migr]").count(), 0);
        assert.equal((await leer(`expedientes/p_pr1/archivos/ine_f`))?.mime, "application/pdf");
        assert.equal((await leer(`expedientes/p_pr1/archivos/factura`))?.data, FOTO_JPG, "con la migración apagada el origen se queda");
        assert.equal(await leer(`expedientes/${ids.cli}/archivos/factura`), null);
      } else {
      await p.locator("[data-migr]").waitFor({ timeout: 15000 });
      assert.match(await p.locator("[data-migr]").innerText(), /1 no se pasaron.*ine_f.*sin borrar nada/s);
      assert.equal((await leer(`expedientes/p_pr1/archivos/ine_f`))?.mime, "application/pdf", "el origen en conflicto se conserva");
      assert.equal((await leer(`expedientes/${ids.cli}/archivos/ine_f`))?.mime, "image/jpeg", "el destino no se toca");
      assert.equal(await leer(`expedientes/p_pr1/archivos/factura`), null, "el que sí se pasó ya no está en el origen");
      assert.equal((await leer(`expedientes/${ids.cli}/archivos/factura`))?.data, FOTO_JPG, "y quedó idéntico en la cuenta");
      assert.equal((await leer(`bitacora_migracion/pr1_ine_f_conflicto_20261102120000000`))?.resultado, "conflicto");
      assert.equal((await leer(`bitacora_migracion/pr1_factura_movido_20261102120000000`))?.resultado, "movido");
      assert.equal((await leer(`usuarios/${ids.cli}`))?.docs?.factura, "aprobado", "el estado en la cuenta se movió junto con el documento");
      }
      await item("INE (frente)").getByRole("button", { name: "Ver en grande" }).click();
      assert.ok(await p.locator(".viewer .vbody img").evaluate((i) => i.decode().then(() => i.naturalWidth)) > 0);
      await p.locator(".viewer").getByRole("button", { name: "Cerrar" }).click();
      await item("Constancia").getByRole("button", { name: "Ver en grande" }).click();
      assert.equal(await p.locator(".viewer a[data-abrir-pdf]").count(), 1);
      await p.locator(".viewer").getByRole("button", { name: "Cerrar" }).click();
      // Aprobar un archivo válido funciona
      await item("INE (frente)").getByRole("button", { name: "Aprobar", exact: true }).click();
      await item("INE (frente)").getByText("Aprobado").waitFor();
      assert.equal((await leer(`expedientes/${ids.cli}/archivos/ine_f`)).estado, "aprobado");
      assert.equal((await esperarDoc(`usuarios/${ids.cli}`, (u) => u.docs?.ine_f === "aprobado"))?.docs?.ine_f, "aprobado", "la aprobación se guardó también en la cuenta");
      // Archivo viejo bloqueado: aviso claro, sin Aprobar; Ver en grande no abre nada; Borrar sí funciona
      const dom = item("Comprobante de domicilio");
      assert.match(await dom.innerText(), /BLOQUEADO/i);
      assert.match(await dom.innerText(), /no es una foto ni un PDF válido/);
      assert.equal(await dom.getByRole("button", { name: "Aprobar", exact: true }).count(), 0);
      await dom.scrollIntoViewIfNeeded(); await foto(p, `${perfil.split(" ")[0]}-admin-1-bloqueado`);
      await dom.getByRole("button", { name: "Ver en grande" }).click();
      await p.locator("[data-bloqueado]").first().waitFor();
      assert.equal(await p.locator(".viewer").count(), 0);
      // Reabrir: pide que lo suban otra vez; el archivo se conserva (no se borra) y queda rechazado con motivo.
      await dom.getByRole("button", { name: "Pedir que lo suba otra vez" }).click();
      const reab = await esperarDoc(`expedientes/${ids.cli}/archivos/domicilio`, (d) => d.estado === "rechazado");
      assert.equal(reab.estado, "rechazado"); assert.equal(reab.data, HTML, "el archivo bloqueado se conserva");
      assert.equal((await esperarDoc(`usuarios/${ids.cli}`, (u) => u.docs?.domicilio === "rechazado"))?.docs?.domicilio, "rechazado");
      await p.locator(".notice").filter({ hasText: /Documento rechazado|necesitamos/ }).first().waitFor({ timeout: 5000 }).catch(() => {});
      await p.keyboard.press("Escape").catch(() => {});
      await dom.getByRole("button", { name: "Borrar" }).click();
      await dom.getByRole("button", { name: "Toca otra vez para borrarlo" }).click();
      await box.locator(".item").filter({ hasText: "Comprobante de domicilio" }).getByText("Falta").waitFor();
      assert.equal(await leer(`expedientes/${ids.cli}/archivos/domicilio`), null);
      assert.equal("domicilio" in ((await esperarDoc(`usuarios/${ids.cli}`, (u) => !("domicilio" in (u.docs || {}))))?.docs || {}), false, "al borrarlo también se quita de la cuenta");
      assert.equal(await p.evaluate(() => window.__xss), undefined);
      assert.deepEqual(r.errores, []); sinFuga(r); await r.ctx.close();
    });
  }
}

// ------------------------------- AVISOS SIN DATOS (#44) -------------------------------
if (GRUPOS.includes("avisos")) {
  test("iPhone · alguien crea su cuenta: el aviso sale y no lleva su nombre, correo ni teléfono", async () => {
    await sembrar({ conCuentaCliente: false }); const r = await abrir("iPhone 14"); const p = r.p;
    await p.click("#b-swap");
    await p.fill("#l-nom", "Nueva Persona Ficticia"); await p.fill("#l-tel", "3399998888");
    await p.fill("#l-mail", "nueva.persona@ejemplo.test"); await p.fill("#l-pass", PASS); await p.fill("#l-pass2", PASS);
    await p.click("#b-login");
    await p.waitForFunction(() => true); await r.p.waitForTimeout(300);
    for (let i = 0; i < 40 && !r.avisos.length; i++) await p.waitForTimeout(250);
    assert.equal(r.avisos.length, 1, "debía salir 1 aviso"); avisoSinDatos(r.avisos[0]);
    assert.match(r.avisos[0].body, /cliente|cuenta/i);
    // La cuenta nueva se creó solo con los datos básicos (las reglas no aceptan otros campos al crearla).
    let nueva; await env.withSecurityRulesDisabled(async (c) => { nueva = (await getDocs(collection(c.firestore(), "usuarios"))).docs.map((x) => x.data()).find((u) => u.email === "nueva.persona@ejemplo.test"); });
    assert.ok(nueva, "se creó su cuenta"); assert.equal(nueva.rol, "cliente");
    assert.deepEqual(Object.keys(nueva).sort(), ["creado", "email", "nombre", "rol", "solicita", "telefono"]);
    sinFuga(r); await r.ctx.close();
  });

  test("iPhone · cliente avisa que ya pagó (con foto): el aviso sale sin nombre ni monto, y el comprobante se guarda", async () => {
    await sembrar(); const r = await abrir("iPhone 14"); const p = r.p; await entrar(r, CLI.email);
    await p.getByRole("button", { name: "Avisar que ya pagué" }).first().click();
    const f = p.locator("form[data-avf]");
    await f.locator("[name=m]").fill("7777"); await f.locator("[name=f]").fill("2026-12-01");
    await f.locator("[name=c]").setInputFiles(join(TMP, "foto.png"));
    await f.getByRole("button", { name: "Enviar aviso de pago" }).click();
    for (let i = 0; i < 60 && !r.avisos.length; i++) await p.waitForTimeout(250);
    assert.equal(r.avisos.length, 1); avisoSinDatos(r.avisos[0]);
    const comps = await lista("comprobantes");
    assert.equal(comps.length, 1); assert.equal(comps[0].estado, "por revisar"); assert.match(comps[0].data, /^data:image\/jpeg;base64,\/9j\//);
    assert.deepEqual(r.errores, []); sinFuga(r); await r.ctx.close();
  });

  test("iPhone · cliente pide un préstamo: el aviso sale sin nombre ni monto", async () => {
    await sembrar(); const r = await abrir("iPhone 14"); const p = r.p; await entrar(r, CLI.email);
    await r.ctx.route("https://wa.me/**", (rt) => rt.abort());
    // Esperar a que la app termine de dibujar la pantalla del cliente (si no, el formulario se vuelve a dibujar y se pierde lo escrito).
    await p.locator("#s-monto").waitFor({ state: "visible" }); await p.locator("#docs-box").getByText("Mis documentos").waitFor(); await p.waitForTimeout(1500);
    await p.fill("#s-monto", "12345"); await p.fill("#s-plazo", "6");
    await p.selectOption("#s-gar", { index: 0 }); await p.fill("#s-val", "50000").catch(() => {});
    await p.locator("#s-monto").evaluate((el) => el.form.requestSubmit());
    for (let i = 0; i < 40 && !r.avisos.length; i++) await p.waitForTimeout(250);
    assert.equal(r.avisos.length, 1, "debía salir 1 aviso"); avisoSinDatos(r.avisos[0]);
    sinFuga(r); await r.ctx.close();
  });
}

// --------------- SUBIDAS (sirve también para probar el regreso: app anterior + reglas nuevas) ---------------
if (GRUPOS.includes("subidas")) {
  test("iPhone · cliente de prueba sube foto y PDF válidos (se guardan) y un PDF falso (se rechaza)", async () => {
    await sembrar(); const r = await abrir("iPhone 14"); const p = r.p; await entrar(r, CLI.email);
    const box = p.locator("#docs-box"); await box.getByText("Mis documentos").waitFor();
    const item = (t) => box.locator(".item").filter({ hasText: t });
    await item("INE (reverso)").locator("input[data-up]").setInputFiles(join(TMP, "foto.png"));
    const foto = await esperarDoc(`expedientes/${ids.cli}/archivos/ine_r`, (d) => !!d.data);
    assert.match(foto?.data || "", /^data:image\/jpeg;base64,\/9j\//, "la foto válida no se guardó");
    await env.withSecurityRulesDisabled(async (c) => { const { deleteDoc } = await import("firebase/firestore"); await deleteDoc(doc(c.firestore(), "expedientes", ids.cli, "archivos", "constancia")); });
    await item("Constancia").locator("input[data-up]").setInputFiles(join(TMP, "contrato.pdf"));
    const pdf = await esperarDoc(`expedientes/${ids.cli}/archivos/constancia`, (d) => !!d.data);
    assert.match(pdf?.data || "", /^data:application\/pdf;base64,JVBERi0/, "el PDF válido no se guardó");
    // PDF falso: o la app lo rechaza, o las reglas lo rechazan; nunca se guarda.
    await item("INE (frente)").locator("input[data-up]").setInputFiles({ name: "falso.pdf", mimeType: "application/pdf", buffer: readFileSync(join(TMP, "falso.pdf")) });
    await p.waitForTimeout(2500);
    const ine = await leer(`expedientes/${ids.cli}/archivos/ine_f`);
    assert.equal(ine.data, FOTO_JPG, "el PDF falso reemplazó a la foto");
    assert.equal(await p.evaluate(() => window.__xss), undefined);
    sinFuga(r); await r.ctx.close();
  });
}
