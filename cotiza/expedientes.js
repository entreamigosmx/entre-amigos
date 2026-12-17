// Migración de expedientes: documentos subidos cuando el cliente aún no tenía cuenta (expedientes/p_<préstamo>)
// se pasan a su cuenta (expedientes/<uid>) cuando se liga.
// Cada documento se mueve en UNA transacción de Firestore (todo o nada): se leen el origen, el destino, la cuenta y
// la bitácora, y en el mismo envío se copia al destino, se borra el origen, se actualiza usuarios.docs y se agrega
// el registro de la bitácora. Si algo falla (reglas, red, la app se cierra), no se aplica nada: el origen sigue igual.
// Si otro dispositivo cambia el origen, el destino o la cuenta mientras tanto, Firestore repite la transacción con
// los datos nuevos (o la cancela), así que nunca se borra un origen que no quedó copiado tal cual.
// Reglas de datos:
// - Nunca se borra el origen si en el destino hay un documento DIFERENTE: se conservan los dos y se registra el conflicto.
// - Un archivo viejo que no pasa la validación (bloqueado) no se copia: se queda en el origen y se registra.
// - Ningún error se silencia: cada documento termina en el resumen (movido, ya_estaba, conflicto, bloqueado, error
//   o sin_origen si alguien ya lo había movido o borrado) y en la bitácora bitacora_migracion (solo se agrega; sin
//   nombres ni contenido). Las reglas además comprueban que un registro "movido" o "ya_estaba" diga la verdad.
// fs = funciones de Firestore (las mismas de la app), para poder probarlo contra el emulador.
// Al cambiar este archivo, sube su ?v= en el import de app.js.

const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((y) => [y, x[y]])) : x));
export const mismoDoc = (a, b) => canon(a) === canon(b);

// ¿Se puede copiar tal cual con las reglas v7? (mismo criterio que firestore.rules)
// safeData viene de archivos.js (contenido real de foto o PDF y Base64 bien formado).
export const copiable = (safeData) => (x) => {
  if (!x || typeof x !== "object") return false;
  if (x.estado === "noaplica" && !("data" in x)) return Object.keys(x).every((k) => ["estado", "nota", "fecha", "por"].includes(k));
  return !!safeData(x.data) && typeof x.mime === "string" && ["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(x.mime) && x.data.startsWith("data:" + x.mime + ";base64,");
};

const MOTIVO = {
  movido: "",
  ya_estaba: "la cuenta ya tenía una copia idéntica",
  conflicto: "en la cuenta ya hay otro documento de este tipo; se conservan los dos",
  bloqueado: "archivo no válido: se queda en el origen",
};

// Si otro dispositivo cambió algo mientras tanto, Firestore (o las reglas, que comparan la copia con el origen
// actual) rechaza el envío completo; se vuelve a intentar desde cero con los datos nuevos, hasta 3 veces.
async function reintenta(fn, veces = 3) {
  for (let i = 1; ; i++) {
    try { return await fn(); }
    catch (e) { if (i >= veces || !["aborted", "failed-precondition", "permission-denied", "unavailable"].includes(e.code)) throw e; }
  }
}

export async function migrarExpediente(fs, db, pid, uid, opts = {}) {
  const { collection, doc, getDocs, getDoc, runTransaction, deleteField } = fs;
  const ahora = opts.ahora || (() => new Date().toISOString());
  const valido = opts.valido || (() => true);
  const res = { movido: [], ya_estaba: [], conflicto: [], bloqueado: [], error: [], sin_origen: [] };
  // Un registro por documento y resultado (si se abre la ficha otra vez no se repite); sello = fecha del documento.
  const sello = (src) => String((src && src.fecha) || "").replace(/[^0-9]/g, "").slice(0, 20) || "0";
  const bitRef = (tipo, resultado, src) => doc(db, "bitacora_migracion", `${pid}_${tipo}_${resultado}_${sello(src)}`);
  const registro = (tipo, resultado, motivo) => ({ pid, uid, tipo, resultado, motivo: String(motivo).slice(0, 120), fecha: ahora() });
  let lista;
  try { lista = await getDocs(collection(db, "expedientes", "p_" + pid, "archivos")); }
  catch (e) { res.error.push({ tipo: "*", motivo: "no se pudo leer el origen: " + (e.code || e.message) }); return res; }
  const userRef = doc(db, "usuarios", uid);
  for (const d of lista.docs) {
    const tipo = d.id, srcRef = d.ref, destRef = doc(db, "expedientes", uid, "archivos", tipo);
    let r;
    try {
      r = await reintenta(() => runTransaction(db, async (t) => {
        // Primero todas las lecturas (regla de las transacciones), luego todas las escrituras.
        const s = await t.get(srcRef);
        if (!s.exists()) return { resultado: "sin_origen" };
        const src = s.data(), dest = await t.get(destRef), u = await t.get(userRef);
        const resultado = dest.exists() ? (mismoDoc(dest.data(), src) ? "ya_estaba" : "conflicto") : valido(src) ? "movido" : "bloqueado";
        const b = bitRef(tipo, resultado, src), yaReg = (await t.get(b)).exists();
        if (resultado === "movido") t.set(destRef, src);
        if (resultado === "movido" || resultado === "ya_estaba") {
          t.delete(srcRef);
          if (u.exists()) t.update(userRef, { ["docs." + tipo]: src.estado === undefined ? deleteField() : src.estado });
        }
        if (!yaReg) t.set(b, registro(tipo, resultado, MOTIVO[resultado]));
        return { resultado, src };
      }));
    } catch (e) {
      // La transacción es todo o nada: no se copió, no se borró y no se cambió la cuenta. Se deja constancia del error.
      const motivo = "no se movió (no se cambió nada): " + (e.code || e.message || "error");
      res.error.push({ tipo, motivo });
      try {
        await runTransaction(db, async (t) => { const b = bitRef(tipo, "error", d.data()); if (!(await t.get(b)).exists()) t.set(b, registro(tipo, "error", motivo)); });
      } catch (e2) { res.error.push({ tipo, motivo: "no se pudo registrar en la bitácora: " + (e2.code || e2.message) }); }
      continue;
    }
    if (r.resultado === "sin_origen") { res.sin_origen.push({ tipo, motivo: "ya no estaba en el origen (otro dispositivo lo movió o se borró)" }); continue; }
    res[r.resultado].push({ tipo, motivo: MOTIVO[r.resultado] });
    // Comprobación posterior (la transacción ya lo garantiza; esto deja evidencia si algo raro pasara).
    if (r.resultado === "movido") {
      try {
        const c = await getDoc(destRef);
        if (!c.exists() || !mismoDoc(c.data(), r.src)) res.error.push({ tipo, motivo: "después de moverlo, la copia en la cuenta ya no es igual: revisar" });
      } catch (e) { res.error.push({ tipo, motivo: "movido, pero no se pudo comprobar la copia: " + (e.code || e.message) }); }
    }
  }
  return res;
}
