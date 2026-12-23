// Bitácora de cambios financieros (préstamos con sus pagos, inversiones y pagos a inversionistas).
// Cada alta, cambio o borrado se guarda en UNA transacción junto con su registro en `bitacora`:
// las reglas (v8) rechazan cualquier cambio financiero que no traiga su registro exacto (antes y después),
// y nadie, ni el administrador, puede editar o borrar un registro desde la app.
// La transacción lee el documento justo antes de cambiarlo, así "antes" siempre es lo que había en la base.

export const FINANCIERAS = ["prestamos", "inversiones", "entregas"];
export const QUITAR = Object.freeze({ __quitar: true }); // equivale a deleteField()

// Agrega elementos al final de una lista, igual que arrayUnion: uno idéntico que ya esté no se repite
// (así un reintento nunca duplica un pago). Se calcula aquí para saber exactamente cómo queda.
const igual = (x, y) => JSON.stringify(orden(x)) === JSON.stringify(orden(y));
const orden = (v) => Array.isArray(v) ? v.map(orden) : v && typeof v === "object" && v.constructor === Object ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, orden(v[k])])) : v;
export const junta = (...xs) => (a) => { const r = [...(Array.isArray(a) ? a : [])]; for (const x of xs) if (!r.some((y) => igual(x, y))) r.push(x); return r; };

// Si otro cambio al mismo documento ganó la carrera, se vuelve a leer y a intentar (hasta 6 veces, con una espera
// corta al azar para que no choquen otra vez). Solo cuando es seguro que no se guardó nada; "unavailable"
// (sin internet) no se reintenta aquí.
async function reintenta(fn, veces = 6) {
  for (let i = 1; ; i++) {
    try { return await fn(); }
    catch (e) {
      if (i >= veces || !["aborted", "failed-precondition", "permission-denied"].includes(e.code)) throw e;
      await new Promise((r) => setTimeout(r, 40 * i + Math.random() * 120));
    }
  }
}

// Aplica los cambios a una copia del documento: valor nuevo, QUITAR, o función (valor anterior) => valor nuevo.
export function aplicar(antes, cambios) {
  const d = { ...(antes || {}) };
  for (const [k, v] of Object.entries(cambios || {})) {
    // "a.b" cambia el campo b dentro de a (como updateDoc).
    const ruta = k.split("."), ult = ruta.pop();
    let o = d;
    for (const r of ruta) { o[r] = o[r] && typeof o[r] === "object" && !Array.isArray(o[r]) ? { ...o[r] } : {}; o = o[r]; }
    if (v === QUITAR) delete o[ult];
    else if (typeof v === "function") o[ult] = v(o[ult]);
    else o[ult] = v;
  }
  return d;
}

const rnd = () => Math.random().toString(36).slice(2, 8);
export const idBitacora = (col, id, ahora = Date.now()) => `${col}_${id}_${ahora.toString(36)}${rnd()}`;
export const idBorrado = (col, id) => `b_${col}_${id}`;

// fs = módulo de firestore (doc, collection, runTransaction, serverTimestamp); db = base; uid = quien escribe.
// conBitacora = false mientras las reglas activas sean anteriores a v8 (se guarda igual, sin registro).
export async function guardarCambio(fs, db, col, id, cambios, { uid, conBitacora }) {
  const ref = fs.doc(db, col, id);
  return reintenta(() => fs.runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists()) throw Object.assign(new Error("Ese registro ya no existe"), { code: "not-found" });
    const antes = s.data();
    const despues = aplicar(antes, cambios);
    if (!conBitacora) { tx.set(ref, despues); return despues; }
    const b = idBitacora(col, id);
    despues.bit = b;
    tx.set(ref, despues);
    tx.set(fs.doc(db, "bitacora", b), { col, doc: id, accion: "cambiar", antes, despues, por: uid, fecha: fs.serverTimestamp() });
    return despues;
  }));
}

export async function crearRegistro(fs, db, col, datos, { uid, conBitacora }) {
  const ref = fs.doc(fs.collection(db, col));
  const d = { ...datos };
  if (!conBitacora) { await fs.setDoc(ref, d); return ref; }
  const b = idBitacora(col, ref.id);
  d.bit = b;
  const batch = fs.writeBatch(db);
  batch.set(ref, d);
  batch.set(fs.doc(db, "bitacora", b), { col, doc: ref.id, accion: "crear", antes: null, despues: d, por: uid, fecha: fs.serverTimestamp() });
  await batch.commit();
  return ref;
}

// Borrar: el registro "b_<col>_<id>" guarda la copia completa (sirve también de papelera).
export async function borrarRegistro(fs, db, col, id, { uid, conBitacora }) {
  const ref = fs.doc(db, col, id);
  if (!conBitacora) return fs.deleteDoc(ref);
  return reintenta(() => fs.runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists()) return;
    tx.set(fs.doc(db, "bitacora", idBorrado(col, id)), { col, doc: id, accion: "borrar", antes: s.data(), despues: null, por: uid, fecha: fs.serverTimestamp() });
    tx.delete(ref);
  }));
}

// Texto corto de qué cambió, para la lista del administrador.
export function resumenCambio(e) {
  if (e.accion === "crear") return "Alta";
  if (e.accion === "borrar") return "Borrado (la copia queda aquí)";
  const a = e.antes || {}, d = e.despues || {};
  const ks = [...new Set([...Object.keys(a), ...Object.keys(d)])].filter((k) => k !== "bit" && JSON.stringify(a[k]) !== JSON.stringify(d[k]));
  const pa = (a.pagos || []).length, pd = (d.pagos || []).length;
  const extra = pd > pa ? ` (+${pd - pa} pago${pd - pa > 1 ? "s" : ""})` : pd < pa ? ` (${pd - pa} pago${pa - pd > 1 ? "s" : ""})` : "";
  return (ks.length ? "Cambió: " + ks.join(", ") : "Sin cambios visibles") + extra;
}
