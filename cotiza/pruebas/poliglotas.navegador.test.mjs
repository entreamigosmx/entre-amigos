// Archivos "políglotas": empiezan con la firma válida de foto o PDF (pasan las reglas y safeData) pero llevan HTML/JS dentro.
// Se comprueba en Chromium con pantalla de iPhone y iPad que NUNCA se ejecutan en la app:
// - la foto se muestra solo dentro de <img>;
// - el PDF se abre aparte (pestaña nueva, blob: application/pdf) y no corre ningún script, ni ahí ni en la app.
// La prueba FALLA si el PDF no se abre, si no es application/pdf, si su contenido no es el original, o si el control
// (el mismo contenido como HTML) NO se ejecuta: eso demostraría que la prueba no está detectando nada.
// Solo datos ficticios. Correr: npm run test:navegador (o node --test poliglotas.navegador.test.mjs)
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, devices } from "playwright";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
const EXE = process.env.CHROMIUM || "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome";
const PAG = `<!doctype html><meta charset="utf-8"><body><script type="module">import * as A from "/archivos.js"; window.A = A; window.listo = true;</script></body>`;
const CARGA = "<html><body><script>try{window.__xss=1;(window.opener||{}).__xss=1}catch(e){};document.title='EJECUTO'</script><img src=x onerror=\"document.title='EJECUTO'\"></body></html>";
let srv, base, nav;
test.before(async () => {
  srv = http.createServer(async (q, r) => {
    if (q.url === "/archivos.js") { r.writeHead(200, { "content-type": "text/javascript" }); return r.end(await readFile(join(RAIZ, "archivos.js"))); }
    r.writeHead(200, { "content-type": "text/html" }); r.end(PAG);
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${srv.address().port}`;
  nav = await chromium.launch({ executablePath: EXE });
});
test.after(async () => { await nav?.close(); srv?.close(); });

async function abrirEnPestana(ctx, p, selector) {
  const [nueva] = await Promise.all([ctx.waitForEvent("page", { timeout: 8000 }), p.click(selector)]);
  await nueva.waitForLoadState("load"); await nueva.waitForTimeout(800);
  return { url: nueva.url(), tipo: await nueva.evaluate(() => document.contentType), titulo: await nueva.title(),
    xss: await nueva.evaluate(() => window.__xss === undefined ? "no" : "SI"), cerrar: () => nueva.close() };
}

for (const perfil of ["iPhone 14", "iPad Pro 11"]) {
  test(`${perfil}: foto y PDF políglotas pasan la validación (limitación conocida) pero no ejecutan nada`, async () => {
    const ctx = await nav.newContext({ ...devices[perfil] }); const p = await ctx.newPage();
    const errores = []; p.on("pageerror", (e) => errores.push(String(e)));
    await p.goto(base + "/"); await p.waitForFunction(() => window.listo === true);
    const r = await p.evaluate(async (carga) => {
      const pdf = "data:application/pdf;base64," + btoa("%PDF-1.4\n" + carga);
      const jpg = "data:image/jpeg;base64," + btoa("\xFF\xD8\xFF\xE0" + carga);
      window.POLI = { pdf };
      const out = { pdfPasa: !!window.A.safeData(pdf), jpgPasa: !!window.A.safeData(jpg) };
      const ov = window.A.verDoc({ data: jpg, mime: "text/html" }, "x"); await new Promise((s) => setTimeout(s, 300));
      out.jpgSoloImg = !!ov.querySelector(".vbody img") && !ov.querySelector("iframe,script,object,embed"); ov.remove();
      const ov2 = window.A.verDoc({ data: pdf, mime: "text/html" }, "x");
      const a = ov2.querySelector("a[data-abrir-pdf]"); a.id = "abrir";
      out.pdfNoIncrustado = !ov2.querySelector("iframe,embed,object");
      const bytes = new Uint8Array(await (await fetch(a.href)).arrayBuffer());
      out.contenidoOriginal = String.fromCharCode(...bytes) === atob(pdf.split(",")[1]);
      return out;
    }, CARGA);
    assert.deepEqual(r, { pdfPasa: true, jpgPasa: true, jpgSoloImg: true, pdfNoIncrustado: true, contenidoOriginal: true });
    const t = await abrirEnPestana(ctx, p, "#abrir");
    assert.ok(t.url.startsWith("blob:"), "el PDF debe abrirse desde su URL blob:");
    assert.equal(t.tipo, "application/pdf", "la pestaña nueva debe ser un PDF");
    assert.notEqual(t.titulo, "EJECUTO", "el PDF ejecutó código");
    assert.equal(t.xss, "no", "el PDF ejecutó código en su pestaña");
    assert.equal(await p.evaluate(() => window.__xss === undefined ? "no" : "SI"), "no", "el PDF tocó la app");
    assert.notEqual(await p.title(), "EJECUTO"); await t.cerrar();
    // Control: el MISMO contenido como HTML sí se ejecuta en esta prueba. Si no, la prueba no detectaría nada.
    await p.evaluate((carga) => { const a = document.createElement("a"); a.id = "control"; a.textContent = "control"; a.target = "_blank"; a.rel = "noopener noreferrer";
      a.href = URL.createObjectURL(new Blob(["%PDF-1.4\n" + carga], { type: "text/html" })); document.body.append(a); }, CARGA);
    const c = await abrirEnPestana(ctx, p, "#control");
    assert.equal(c.titulo, "EJECUTO", "el control debía ejecutarse: la prueba no está detectando la ejecución");
    assert.equal(await p.evaluate(() => window.__xss === undefined ? "no" : "SI"), "no", "noopener: ni el control alcanza la app");
    await c.cerrar();
    assert.deepEqual(errores, []); await ctx.close();
  });
}
