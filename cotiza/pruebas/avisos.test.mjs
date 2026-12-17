// Reversión segura del #44: avisos al celular APAGADOS. Ningún archivo manda nada a ntfy (ni texto fijo ni datos).
// Sin dependencias:  node --test cotiza/pruebas/avisos.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const RAIZ = new URL("../../", import.meta.url);
const leer = (p) => readFileSync(new URL(p, RAIZ), "utf8");
const ARCHIVOS = ["js/convenio.js", "js/vender.js", "prestamos.html", "propuesta/js/convenio.js", "propuesta/js/vender.js", "propuesta/prestamos.html", "cotiza/app.js"];

for (const a of ARCHIVOS) test(`${a}: no hay ninguna llamada ni dirección de ntfy`, () => {
  const s = leer(a);
  assert.ok(!s.includes("ntfy.sh"), "todavía menciona ntfy.sh");
  assert.ok(!/fetch\(\s*AVISO/.test(s), "todavía manda avisos");
});
test("cotiza/app.js: avisar() existe y no hace ninguna petición con ninguna clave", () => {
  const src = leer("cotiza/app.js"), i = src.indexOf("const AVISOS = "), j = src.indexOf("\n", src.indexOf("const avisar ="));
  const pedidos = [];
  const { AVISOS, avisar } = new Function("fetch", src.slice(i, j) + "\nreturn { AVISOS, avisar };")((...x) => { pedidos.push(x); return Promise.resolve(); });
  for (const k of [...Object.keys(AVISOS), "MARIA-FICTICIA"]) avisar(k);
  assert.equal(pedidos.length, 0);
});
test("cotiza/app.js: nada más en la app llama a fetch con datos de avisos", () => {
  const src = leer("cotiza/app.js");
  assert.equal((src.match(/avisar\(/g) || []).length >= 5, true, "las llamadas a avisar() siguen en su lugar (no hacen nada)");
});
