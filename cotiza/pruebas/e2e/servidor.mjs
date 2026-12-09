// Servidor local de la app para pruebas: sirve cotiza/ tal cual, pero app.js se conecta a los EMULADORES
// (proyecto demo-cotiza) y Firebase se carga desde un archivo local. Nunca contacta producción.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, normalize } from "node:path";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const AQUI = fileURLToPath(new URL(".", import.meta.url));
const TIPOS = { ".js": "text/javascript", ".mjs": "text/javascript", ".html": "text/html; charset=utf-8", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon" };
export const PROYECTO = "demo-cotiza";

let FB;
async function firebaseLocal() {
  if (!FB) FB = (await build({ entryPoints: [join(AQUI, "fb-entrada.mjs")], bundle: true, format: "esm", write: false, logLevel: "silent" })).outputFiles[0].text;
  return FB;
}

// Cambia solo la conexión: CDN -> archivo local, proyecto real -> demo-cotiza, y conecta los emuladores.
export function aEmulador(src) {
  let s = src.replace(/https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\/firebase-(app|auth|firestore)\.js/g, "/__fb.js");
  s = s.replace(/projectId:\s*"[^"]+"/, `projectId: "${PROYECTO}"`).replace(/authDomain:\s*"[^"]+"/, `authDomain: "127.0.0.1"`);
  if (!s.includes("const db = getFirestore(app);")) throw new Error("app.js cambió: no se encontró getFirestore");
  s = s.replace("const db = getFirestore(app);", `const db = getFirestore(app);\nconnectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true }); connectFirestoreEmulator(db, "127.0.0.1", 8080);`);
  return `import { connectAuthEmulator, connectFirestoreEmulator } from "/__fb.js";\n` + s;
}

export async function iniciar(raiz) {
  const srv = http.createServer(async (req, res) => {
    try {
      const ruta = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (ruta === "/__fb.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(await firebaseLocal()); }
      const rel = normalize(ruta === "/" ? "/index.html" : ruta).replace(/^(\.\.[/\\])+/, "");
      let cuerpo = await readFile(join(raiz, rel));
      if (rel.endsWith("app.js")) cuerpo = aEmulador(cuerpo.toString());
      res.writeHead(200, { "content-type": TIPOS[extname(rel)] || "application/octet-stream" }); res.end(cuerpo);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${srv.address().port}`, cerrar: () => srv.close() };
}

// Cuentas de prueba en el emulador de Auth (correo verificado).
export async function cuenta(email, pass, nombre) {
  const r = await (await fetch(`http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: pass, displayName: nombre, returnSecureToken: true }) })).json();
  if (!r.localId) throw new Error("No se creó la cuenta de prueba: " + JSON.stringify(r));
  await fetch(`http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/${PROYECTO}/accounts:update`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer owner" }, body: JSON.stringify({ localId: r.localId, emailVerified: true }) });
  return r.localId;
}
