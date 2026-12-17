// Caché del navegador: si un script público cambió, la página que lo carga debe pedir una versión nueva (?v=).
// Si no, un celular puede seguir usando el script viejo (por ejemplo, los avisos con datos) hasta borrar su caché.
// Compara contra la rama base (main, o CACHE_BASE=<commit>). Sin dependencias:  node --test cotiza/pruebas/cache.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const RAIZ = new URL("../../", import.meta.url);
const BASE = process.env.CACHE_BASE || "main";
const leer = (p) => readFileSync(new URL(p, RAIZ), "utf8");
const enBase = (p) => { try { return execFileSync("git", ["show", `${BASE}:${p}`], { cwd: RAIZ, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; } };
// [página que carga el script, script, cómo aparece en la página]
const PARES = [
  ["convenio.html", "js/convenio.js", "js/convenio.js"],
  ["vender.html", "js/vender.js", "js/vender.js"],
  ["propuesta/convenio.html", "propuesta/js/convenio.js", "js/convenio.js"],
  ["propuesta/vender.html", "propuesta/js/vender.js", "js/vender.js"],
  ["cotiza/index.html", "cotiza/app.js", "app.js"],
];
const version = (html, ref) => { const m = html.match(new RegExp(ref.replace(/[.]/g, "\\.") + "\\?v=([A-Za-z0-9]+)")); return m && m[1]; };

for (const [pagina, script, ref] of PARES) {
  test(`${script}: si cambió, ${pagina} pide una versión nueva`, (t) => {
    const antes = enBase(script), paginaAntes = enBase(pagina);
    if (antes === null || paginaAntes === null) return t.skip(`no hay ${BASE} en git`);
    const vAhora = version(leer(pagina), ref), vAntes = version(paginaAntes, ref);
    assert.ok(vAhora, `${pagina} debe cargar ${ref} con ?v=`);
    if (leer(script) !== antes) assert.notEqual(vAhora, vAntes, `${script} cambió pero ${pagina} sigue con ?v=${vAhora}`);
  });
}
// prestamos.html lleva su aviso dentro de la misma página: el navegador la vuelve a pedir (Pages la guarda 10 min).
test("prestamos.html: el aviso va dentro de la página (no depende de un script en caché)", () => {
  for (const p of ["prestamos.html", "propuesta/prestamos.html"]) assert.ok(leer(p).includes('fetch("https://ntfy.sh/'), p);
});
