// Pruebas del visor de archivos (cotiza/archivos.js) en un navegador real, con pantallas de iPhone y iPad emuladas.
// Solo datos ficticios. No usan Firebase ni producción: se sirve cotiza/ en un servidor local.
// Nota: aquí el motor es Chromium con la pantalla, toque y user agent de Safari de iPhone/iPad. Falta correrlo en
// WebKit/Safari real (ver la página de prueba manual en la documentación del PR).
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, devices } from "playwright";
import { PDF, INVALIDOS, CORRUPTOS, PDF_A, PDF_B } from "./fixtures.mjs";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
const TIPOS = { ".js": "text/javascript", ".html": "text/html", ".css": "text/css" };
const PRUEBA = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/app.css"><body><div id="galeria"></div>
<script type="module">import * as A from "/archivos.js"; window.A = A; window.listo = true;</script></body>`;
const EXE = process.env.CHROMIUM || "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome";
const PERFILES = { iPhone: devices["iPhone 14"], iPad: devices["iPad Pro 11"] };

let srv, base, navegador;
test.before(async () => {
  srv = http.createServer(async (req, res) => {
    const ruta = new URL(req.url, "http://x").pathname;
    if (ruta === "/prueba.html") { res.writeHead(200, { "content-type": "text/html" }); return res.end(PRUEBA); }
    if (!/^\/(archivos\.js|app\.css)$/.test(ruta)) { res.writeHead(404); return res.end(); }
    try { res.writeHead(200, { "content-type": TIPOS[extname(ruta)] }); res.end(await readFile(join(RAIZ, ruta))); }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${srv.address().port}`;
  navegador = await chromium.launch({ executablePath: EXE });
});
test.after(async () => { await navegador?.close(); srv?.close(); });

async function pagina(perfil) {
  const ctx = await navegador.newContext({ ...PERFILES[perfil] });
  const p = await ctx.newPage();
  const errores = [];
  p.on("pageerror", (e) => errores.push(String(e)));
  p.on("dialog", (d) => { errores.push("dialogo: " + d.message()); d.dismiss(); });
  await p.goto(base + "/prueba.html");
  await p.waitForFunction(() => window.listo === true);
  // Fotos reales generadas en el navegador (JPEG, PNG, WebP) para comprobar que se ven.
  await p.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 40; c.height = 30;
    const g = c.getContext("2d"); g.fillStyle = "#b6e21f"; g.fillRect(0, 0, 40, 30); g.fillStyle = "#000"; g.fillRect(5, 5, 10, 10);
    window.FOTOS = { jpeg: c.toDataURL("image/jpeg", 0.8), png: c.toDataURL("image/png"), webp: c.toDataURL("image/webp", 0.8) };
  });
  return { p, ctx, errores };
}

for (const perfil of Object.keys(PERFILES)) {
  test(`${perfil}: fotos válidas (JPEG, PNG, WebP) se ven en el visor y se cierran`, async () => {
    const { p, ctx, errores } = await pagina(perfil);
    for (const tipo of ["jpeg", "png", "webp"]) {
      const r = await p.evaluate(async (tipo) => {
        const d = window.FOTOS[tipo];
        if (!window.A.safeData(d)) return { valido: false };
        const ov = window.A.verDoc({ data: d, mime: "image/" + tipo }, "INE de Cliente Ficticio");
        const img = ov.querySelector(".vbody img"); await img.decode();
        const r = { valido: true, ancho: img.naturalWidth, iframes: document.querySelectorAll("iframe").length, src: img.src === d };
        ov.querySelector("button").click(); r.cerrado = !document.querySelector(".viewer"); return r;
      }, tipo);
      assert.deepEqual(r, { valido: true, ancho: 40, iframes: 0, src: true, cerrado: true }, tipo);
    }
    assert.deepEqual(errores, []); await ctx.close();
  });

  test(`${perfil}: PDF válido no se incrusta; se abre aparte como application/pdf`, async () => {
    const { p, ctx, errores } = await pagina(perfil);
    const r = await p.evaluate(async (pdf) => {
      const ov = window.A.verDoc({ data: pdf, mime: "application/pdf" }, "Contrato ficticio");
      const a = ov.querySelector("a[data-abrir-pdf]");
      const blob = await (await fetch(a.href)).blob();
      const head = new TextDecoder().decode((await blob.arrayBuffer()).slice(0, 5));
      return { iframes: document.querySelectorAll("iframe,embed,object").length, blob: a.href.startsWith("blob:"), tipo: blob.type,
        head, target: a.target, rel: a.rel };
    }, PDF);
    assert.deepEqual(r, { iframes: 0, blob: true, tipo: "application/pdf", head: "%PDF-", target: "_blank", rel: "noopener noreferrer" });
    assert.deepEqual(errores, []); await ctx.close();
  });

  test(`${perfil}: archivos antiguos inválidos se bloquean sin ejecutar nada y el visor sigue funcionando`, async () => {
    const { p, ctx, errores } = await pagina(perfil);
    for (const [nombre, data] of Object.entries(INVALIDOS)) {
      for (const mime of ["image/jpeg", "application/pdf", "text/html", undefined]) {
        const r = await p.evaluate(async ({ data, mime }) => {
          const ov = window.A.verDoc({ data, mime }, 'Doc "><img src=x onerror=window.__xss=1>');
          await new Promise((ok) => setTimeout(ok, 50));
          return { ov: ov === null, aviso: !!document.querySelector("[data-bloqueado]"), blob: window.A.blobUrl(data),
            xss: window.__xss === undefined, visores: document.querySelectorAll(".viewer").length };
        }, { data, mime });
        assert.deepEqual(r, { ov: true, aviso: true, blob: "", xss: true, visores: 0 }, `${nombre} ${mime}`);
      }
    }
    // Después de los bloqueos, un archivo válido se sigue abriendo y el título con etiquetas sale como texto.
    const r = await p.evaluate(async () => {
      const ov = window.A.verDoc({ data: window.FOTOS.jpeg, mime: "text/html" }, '<img src=x onerror="window.__xss=1">');
      await ov.querySelector(".vbody img").decode(); await new Promise((ok) => setTimeout(ok, 50));
      return { titulo: ov.querySelector(".vbar b").textContent, imgs: ov.querySelectorAll("img").length, xss: window.__xss === undefined };
    });
    assert.deepEqual(r, { titulo: '<img src=x onerror="window.__xss=1">', imgs: 1, xss: true });
    assert.deepEqual(errores, []); await ctx.close();
  });

  test(`${perfil}: galería muestra fotos válidas y recuadro "archivo bloqueado" para las demás`, async () => {
    const { p, ctx, errores } = await pagina(perfil);
    const r = await p.evaluate(async ({ invalidos, pdf }) => {
      const g = document.getElementById("galeria");
      const lista = [["INE frente", window.FOTOS.jpeg], ["Comprobante", window.FOTOS.png], ["Contrato", pdf], ...Object.entries(invalidos)];
      g.innerHTML = lista.map(([e, d]) => window.A.miniaturaHTML(d, e)).join("");
      await Promise.all([...g.querySelectorAll("img")].map((i) => i.decode()));
      await new Promise((ok) => setTimeout(ok, 50));
      return { fotos: g.querySelectorAll("[data-vimg] img").length, bloqueados: g.querySelectorAll("[data-bloqueado]").length,
        xss: window.__xss === undefined, otros: g.querySelectorAll("script,iframe,svg,object,embed").length };
    }, { invalidos: INVALIDOS, pdf: PDF });
    assert.deepEqual(r, { fotos: 2, bloqueados: 1 + Object.keys(INVALIDOS).length, xss: true, otros: 0 });
    assert.deepEqual(errores, []); await ctx.close();
  });

  test(`${perfil}: al subir, se aceptan fotos y PDF reales y se rechazan SVG, PDF falso, PDF pesado y otros`, async () => {
    const { p, ctx, errores } = await pagina(perfil);
    const r = await p.evaluate(async (pdf) => {
      const intenta = (f) => window.A.fileToData(f).then((x) => ({ ok: true, mime: x.mime, valido: !!window.A.safeData(x.data) }), (e) => ({ ok: false, msg: e.message }));
      const deData = (d) => Uint8Array.from(atob(d.split(",")[1]), (c) => c.charCodeAt(0));
      const png = new File([deData(window.FOTOS.png)], "foto.png", { type: "image/png" });
      const webp = new File([deData(window.FOTOS.webp)], "foto.webp", { type: "image/webp" });
      const pdfOk = new File([deData(pdf)], "contrato.pdf", { type: "application/pdf" });
      const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg" onload="window.__xss=1"/>'], "x.svg", { type: "image/svg+xml" });
      const pdfFalso = new File(["<html><script>window.__xss=1</script></html>"], "x.pdf", { type: "application/pdf" });
      const pdfPesado = new File([new Uint8Array(700000).fill(37)], "grande.pdf", { type: "application/pdf" });
      const html = new File(["<script>window.__xss=1</script>"], "x.html", { type: "text/html" });
      const fotoRota = new File(["no es foto"], "x.jpg", { type: "image/jpeg" });
      const res = {};
      for (const [k, f] of Object.entries({ png, webp, pdfOk, svg, pdfFalso, pdfPesado, html, fotoRota })) res[k] = await intenta(f);
      res.xss = window.__xss === undefined; return res;
    }, PDF);
    assert.deepEqual(r.png, { ok: true, mime: "image/jpeg", valido: true });   // re-codificada a JPEG
    assert.deepEqual(r.webp, { ok: true, mime: "image/jpeg", valido: true });
    assert.deepEqual(r.pdfOk, { ok: true, mime: "application/pdf", valido: true });
    for (const k of ["svg", "pdfFalso", "pdfPesado", "html", "fotoRota"]) assert.equal(r[k].ok, false, k);
    assert.match(r.svg.msg, /foto o un PDF/); assert.match(r.pdfFalso.msg, /no parece un PDF/); assert.match(r.pdfPesado.msg, /650 KB/);
    assert.equal(r.xss, true);
    assert.deepEqual(errores, []); await ctx.close();
  });
  test(`${perfil}: dos PDF distintos con el mismo largo y el mismo final abren cada uno su propio contenido`, async () => {
    const { p, ctx, errores } = await pagina(perfil);
    const r = await p.evaluate(async ({ a, b }) => {
      const abrir = async (d) => { const ov = window.A.verDoc({ data: d, mime: "application/pdf" }, "PDF"); const h = ov.querySelector("a[data-abrir-pdf]").href; ov.remove(); return { h, txt: await (await fetch(h)).text() }; };
      const ra = await abrir(a), rb = await abrir(b), ra2 = await abrir(a);
      return { llaveViejaIgual: a.length + a.slice(-40) === b.length + b.slice(-40), distintas: ra.h !== rb.h, mismaParaA: ra.h === ra2.h,
        a: ra.txt.includes("CONTENIDO-A") && !ra.txt.includes("CONTENIDO-B"), b: rb.txt.includes("CONTENIDO-B") && !rb.txt.includes("CONTENIDO-A"),
        exactoA: ra.txt === atob(a.split(",")[1]), exactoB: rb.txt === atob(b.split(",")[1]) };
    }, { a: PDF_A, b: PDF_B });
    assert.deepEqual(r, { llaveViejaIgual: true, distintas: true, mismaParaA: true, a: true, b: true, exactoA: true, exactoB: true });
    assert.deepEqual(errores, []); await ctx.close();
  });

  test(`${perfil}: archivo con Base64 roto queda bloqueado sin romper la pantalla`, async () => {
    const { p, ctx, errores } = await pagina(perfil);
    const r = await p.evaluate(async (corruptos) => {
      const out = {};
      for (const [k, d] of Object.entries(corruptos)) {
        let error = "";
        try {
          const ov = window.A.verDoc({ data: d, mime: d.startsWith("data:application/pdf") ? "application/pdf" : "image/jpeg" }, "x");
          const g = document.getElementById("galeria"); g.innerHTML = window.A.miniaturaHTML(d, "x");
          out[k] = { valido: !!window.A.safeData(d), visor: ov === null, aviso: !!document.querySelector("[data-bloqueado]"), blob: window.A.blobUrl(d), mini: !!g.querySelector("[data-bloqueado]") };
        } catch (e) { error = String(e); }
        if (error) out[k] = { error };
      }
      const ov = window.A.verDoc({ data: window.FOTOS.jpeg, mime: "image/jpeg" }, "despues"); await ov.querySelector("img").decode();
      out.sigueFuncionando = !!ov; ov.remove(); return out;
    }, CORRUPTOS);
    for (const k of Object.keys(CORRUPTOS)) assert.deepEqual(r[k], { valido: false, visor: true, aviso: true, blob: "", mini: true }, k);
    assert.equal(r.sigueFuncionando, true);
    assert.deepEqual(errores, []); await ctx.close();
  });
}
