// Migración de expedientes: documentos subidos cuando el cliente aún no tenía cuenta (expedientes/p_<préstamo>)
// se pasan a su cuenta (expedientes/<uid>) cuando se liga.
// Reglas de seguridad de datos:
// - Nunca se borra el origen si en el destino hay un documento DIFERENTE: se conservan los dos y se registra el conflicto.
// - Si el destino no existe, se copia, se vuelve a leer y solo si la copia es idéntica se borra el origen.
// - Un archivo viejo que no pasa la validación (bloqueado) no se puede copiar: se queda en el origen y se registra.
// - Ningún error se silencia: cada documento termina en el resumen (movido, ya_estaba, conflicto, bloqueado o error)
//   y en la bitácora bitacora_migracion (solo se agrega; sin nombres ni contenido).
// fs = funciones de Firestore (las mismas de la app), para poder probarlo contra el emulador.
// Al cambiar este archivo, sube su ?v= en el import de app.js.

const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((y) => [y, x[y]])) : x));
export const mismoDoc = (a, b) => canon(a) === canon(b);

export async function migrarExpediente(fs, db, pid, uid, ahora = () => new Date().toISOString()) {
  const { collection, doc, getDocs, getDoc, setDoc, deleteDoc, updateDoc } = fs;
  const res = { movido: [], ya_estaba: [], conflicto: [], bloqueado: [], error: [] };
  const anota = async (tipo, resultado, motivo = "") => {
    res[resultado].push({ tipo, motivo });
    const id = `${pid}_${tipo}_${resultado}`;
    try {
      const r = doc(db, "bitacora_migracion", id);
      if (!(await getDoc(r)).exists()) await setDoc(r, { pid, uid, tipo, resultado, motivo: String(motivo).slice(0, 120), fecha: ahora() });
    } catch (e) { res.error.push({ tipo, motivo: "no se pudo registrar en la bitácora: " + (e.code || e.message) }); }
  };
  let origen;
  try { origen = await getDocs(collection(db, "expedientes", "p_" + pid, "archivos")); }
  catch (e) { res.error.push({ tipo: "*", motivo: "no se pudo leer el origen: " + (e.code || e.message) }); return res; }
  for (const d of origen.docs) {
    const tipo = d.id, src = d.data(), destRef = doc(db, "expedientes", uid, "archivos", tipo);
    try {
      const dest = await getDoc(destRef);
      if (dest.exists()) {
        if (!mismoDoc(dest.data(), src)) { await anota(tipo, "conflicto", "en la cuenta ya hay otro documento de este tipo; se conservan los dos"); continue; }
        await deleteDoc(d.ref); await anota(tipo, "ya_estaba"); continue; // copia idéntica ya verificada: el origen sobra
      }
      try { await setDoc(destRef, src); }
      catch (e) { await anota(tipo, e.code === "permission-denied" ? "bloqueado" : "error", e.code === "permission-denied" ? "archivo no válido: se queda en el origen" : "no se pudo copiar: " + (e.code || e.message)); continue; }
      const copia = await getDoc(destRef);
      if (!copia.exists() || !mismoDoc(copia.data(), src)) { await anota(tipo, "error", "la copia no quedó idéntica; no se borra el origen"); continue; }
      await deleteDoc(d.ref);
      try { await updateDoc(doc(db, "usuarios", uid), { ["docs." + tipo]: src.estado }); }
      catch (e) { res.error.push({ tipo, motivo: "copiado, pero no se actualizó el estado en la cuenta: " + (e.code || e.message) }); }
      await anota(tipo, "movido");
    } catch (e) { await anota(tipo, "error", (e.code || e.message || "error").toString()); }
  }
  return res;
}
