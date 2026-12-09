// Pruebas de los avisos al celular (ntfy): ningún aviso puede llevar datos de clientes, montos ni identificadores.
// Sin dependencias:  node --test cotiza/pruebas/avisos.test.mjs
// 1) Revisa cada llamada a ntfy en la app, la página pública y propuesta/.
// 2) Ejecuta cada aviso con datos ficticios "centinela" y verifica que ninguno aparece en título, cuerpo, enlace o encabezados.
// 3) Manda cada aviso a un servidor ntfy simulado local y verifica que llega con el formato correcto.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";

const RAIZ = new URL("../../", import.meta.url);
const leer = (p) => readFileSync(new URL(p, RAIZ), "utf8");
const PUBLICOS = ["js/convenio.js", "js/vender.js", "prestamos.html", "propuesta/js/convenio.js", "propuesta/js/vender.js", "propuesta/prestamos.html"];
const CLICK = "https://ventaentreamigos.com/cotiza/";
// Datos ficticios que NO deben aparecer en ningún aviso.
const CENTINELAS = ["MARIA-FICTICIA", "EMPRESA-FICTICIA", "987654", "3399999999", "PRESTAMO-ID-FICTICIO", "MARCA-FICTICIA", "123456 km"];

// Extrae la sentencia completa fetch("https://ntfy.sh/...", {...}).catch(...);
function llamadasNtfy(src) {
  const out = []; let i = 0;
  while ((i = src.indexOf('fetch("https://ntfy.sh/', i)) >= 0) {
    let depth = 0, j = i;
    for (; j < src.length; j++) { const c = src[j]; if (c === "(") depth++; else if (c === ")") { depth--; if (depth === 0) break; } }
    const fin = src.indexOf(";", j); out.push(src.slice(i, fin + 1)); i = fin;
  }
  return out;
}
function capturar(sentencia) {
  const pedidos = [];
  const fetchFalso = (url, opt) => { pedidos.push({ url, ...opt }); return Promise.resolve(); };
  const v = () => "MARIA-FICTICIA", mxn = (x) => "$" + x;
  const fn = new Function("fetch", "v", "CV", "mxn", "monto", "PL", "auto", "lista", "n", "uni", "g", "GAR", sentencia);
  fn(fetchFalso, v, { nombre: "EMPRESA-FICTICIA" }, mxn, 987654, 14, "MARCA-FICTICIA 2024", [1, 2], 12, "meses", "auto", { auto: "auto" });
  return pedidos;
}
function catalogoApp() {
  const src = leer("cotiza/app.js");
  const i = src.indexOf("const AVISO = "), j = src.indexOf("\n", src.indexOf("const avisar ="));
  const pedidos = [];
  const fn = new Function("fetch", src.slice(i, j) + "\nreturn { AVISOS, avisar };");
  const { AVISOS, avisar } = fn((url, opt) => { pedidos.push({ url, ...opt }); return Promise.resolve(); });
  return { src, AVISOS, avisar, pedidos };
}
const sinDatos = (p) => {
  const todo = JSON.stringify(p);
  for (const c of CENTINELAS) assert.ok(!todo.includes(c), `el aviso contiene "${c}": ${todo}`);
  assert.ok(!/\d{3,}/.test(p.body + p.headers.Title), `el aviso contiene números: ${p.body}`);
  assert.equal(p.headers.Click, CLICK, "el enlace debe ser la app, sin ID");
  assert.deepEqual(Object.keys(p.headers).sort(), ["Click", "Tags", "Title"]);
  assert.equal(p.method, "POST");
};

for (const archivo of PUBLICOS) {
  test(`${archivo}: cada aviso es un texto fijo sin datos`, () => {
    const ll = llamadasNtfy(leer(archivo));
    assert.equal(ll.length, 1, "se esperaba 1 aviso");
    for (const s of ll) {
      assert.ok(!/body:\s*[`(]|body:\s*"[^"]*"\s*\+|\$\{/.test(s), `el cuerpo no es texto fijo: ${s}`);
      const pedidos = capturar(s); assert.equal(pedidos.length, 1); sinDatos(pedidos[0]);
    }
  });
}
test("cotiza/app.js: la única llamada a ntfy es la del catálogo", () => {
  const { src } = catalogoApp();
  assert.equal(llamadasNtfy(src).length, 0, "no debe haber fetch directo a ntfy fuera de avisar()");
  assert.equal((src.match(/fetch\(AVISO/g) || []).length, 1);
});
test("cotiza/app.js: avisar() solo se llama con claves fijas del catálogo", () => {
  const { src, AVISOS } = catalogoApp();
  const llamadas = [...src.matchAll(/avisar\(([^)]*)\)/g)].map((m) => m[1]).filter((x) => x !== "clave" && x !== ""); // "" = la mención en el comentario
  assert.ok(llamadas.length >= 5);
  for (const arg of llamadas) {
    const claves = [...arg.replace(/[=!]==\s*"[^"]*"/g, "").matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
    assert.ok(claves.length > 0, `avisar() con algo que no es una clave fija: ${arg}`);
    assert.ok(!/[`+]|\$\{/.test(arg), `avisar() con texto armado: ${arg}`);
    for (const k of claves) assert.ok(k in AVISOS, `clave desconocida: ${k}`);
  }
});
test("cotiza/app.js: cada aviso del catálogo sale sin datos", () => {
  const { AVISOS, avisar, pedidos } = catalogoApp();
  for (const k of Object.keys(AVISOS)) avisar(k);
  avisar("MARIA-FICTICIA"); // clave inventada: no manda nada
  assert.equal(pedidos.length, Object.keys(AVISOS).length);
  pedidos.forEach(sinDatos);
});
test("Ningún archivo del sitio llama a ntfy con plantillas", () => {
  for (const archivo of [...PUBLICOS, "cotiza/app.js"]) for (const s of llamadasNtfy(leer(archivo))) assert.ok(!s.includes("${"), archivo);
});
test("Llegada: cada aviso llega a un servidor ntfy simulado con título, cuerpo y enlace correctos", async () => {
  const recibidos = [];
  const srv = http.createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { recibidos.push({ method: req.method, path: req.url, title: req.headers.title, click: req.headers.click, tags: req.headers.tags, body: b }); res.end("{}"); }); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const enviados = [...PUBLICOS.flatMap((a) => llamadasNtfy(leer(a)).flatMap(capturar))];
  const { AVISOS, avisar, pedidos } = catalogoApp(); Object.keys(AVISOS).forEach((k) => avisar(k)); enviados.push(...pedidos);
  for (const p of enviados) {
    const tema = new URL(p.url).pathname;
    const r = await fetch(base + tema, { method: p.method, body: p.body, headers: Object.fromEntries(Object.entries(p.headers).map(([k, v]) => [k, encodeURIComponent(v)])) });
    assert.equal(r.status, 200);
  }
  srv.close();
  assert.equal(recibidos.length, enviados.length);
  for (const r of recibidos) {
    assert.equal(r.method, "POST"); assert.equal(r.path, "/entreamigos-avisos-7q4k9x2m");
    assert.ok(r.body.length > 10 && decodeURIComponent(r.title).length > 5);
    assert.equal(decodeURIComponent(r.click), CLICK);
    for (const c of CENTINELAS) assert.ok(!JSON.stringify(r).includes(c));
  }
  console.log("Avisos verificados:", recibidos.map((r) => decodeURIComponent(r.title) + " | " + r.body).join("\n  "));
});
