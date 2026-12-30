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
export const idBorrado = (col, id, ultimo) => `b_${col}_${id}_${ultimo || "0"}`;

// fs = módulo de firestore (doc, collection, runTransaction, serverTimestamp); db = base; uid = quien escribe.
// conBitacora = false mientras las reglas activas sean anteriores a v8 (se guarda igual, sin registro).
// Aun sin bitácora, el cambio se calcula y se guarda DENTRO de una transacción, sobre lo que hay en la base.
export async function guardarCambio(fs, db, col, id, cambios, op) {
  const [r] = await guardarVarios(fs, db, [{ col, id, cambios }], op);
  return r;
}

// Varios cambios en UNA transacción (todos o ninguno), cada documento con su propio registro.
// ops = [{ col, id, cambios }]; `cambios` puede ser un objeto (ver aplicar) o una función (antes) => objeto,
// o null si ya no hay nada que cambiar en ese documento.
// junto = [{ ref, valida(datos), cambios }]: otros documentos (no financieros, p. ej. el comprobante) que se leen y
// actualizan en la misma transacción. `valida` puede lanzar un error para cancelar todo, o regresar false para no
// tocar ese documento.
export async function guardarVarios(fs, db, ops, { uid, conBitacora, junto = [] } = {}) {
  return reintenta(() => fs.runTransaction(db, async (tx) => {
    const refs = ops.map((o) => fs.doc(db, o.col, o.id));
    const snaps = [];
    for (const r of refs) snaps.push(await tx.get(r));
    const jsnaps = [];
    for (const j of junto) jsnaps.push(await tx.get(j.ref));
    const salida = [];
    const escribir = [];
    ops.forEach((o, k) => {
      const s = snaps[k];
      if (!s.exists()) throw Object.assign(new Error("Ese registro ya no existe"), { code: "not-found" });
      const antes = s.data();
      const c = typeof o.cambios === "function" ? o.cambios(antes) : o.cambios;
      if (!c) { salida.push(antes); return; }
      const despues = aplicar(antes, c);
      escribir.push([refs[k], o, antes, despues]);
      salida.push(despues);
    });
    const jesc = [];
    junto.forEach((j, k) => { const d = jsnaps[k].exists() ? jsnaps[k].data() : null; if (j.valida && j.valida(d) === false) return; jesc.push(j); });
    // Todas las lecturas van antes que las escrituras (así lo pide Firestore).
    for (const [ref, o, antes, despues] of escribir) {
      if (conBitacora) {
        const b = idBitacora(o.col, o.id);
        despues.bit = b;
        tx.set(fs.doc(db, "bitacora", b), { col: o.col, doc: o.id, accion: "cambiar", antes, despues, por: uid, fecha: fs.serverTimestamp() });
      }
      tx.set(ref, despues);
    }
    for (const j of jesc) tx.update(j.ref, j.cambios);
    return salida;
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

// Borrar: el registro "b_<col>_<id>_<último registro del documento>" guarda la copia completa (sirve de papelera).
// Lleva el último registro del documento para que, si se restaura y se vuelve a borrar, el nuevo borrado tenga
// su propio registro (la bitácora no se sobrescribe nunca).
export async function borrarRegistro(fs, db, col, id, { uid, conBitacora }) {
  const ref = fs.doc(db, col, id);
  if (!conBitacora) return fs.deleteDoc(ref);
  return reintenta(() => fs.runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists()) return;
    tx.set(fs.doc(db, "bitacora", idBorrado(col, id, s.data().bit)), { col, doc: id, accion: "borrar", antes: s.data(), despues: null, por: uid, fecha: fs.serverTimestamp() });
    tx.delete(ref);
  }));
}

// Restaurar con el MISMO id un documento borrado (p. ej. desde la copia de su registro de borrado).
// Queda como una alta nueva en la bitácora. Si el documento ya existe, no se toca. Sin pantalla en la app:
// es la herramienta del plan de recuperación.
export async function restaurarRegistro(fs, db, col, id, datos, { uid, conBitacora }) {
  const ref = fs.doc(db, col, id);
  return reintenta(() => fs.runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    if (s.exists()) throw Object.assign(new Error("Ese registro ya existe"), { code: "already-exists" });
    const d = { ...datos };
    delete d.bit;
    if (conBitacora) {
      const b = idBitacora(col, id);
      d.bit = b;
      tx.set(fs.doc(db, "bitacora", b), { col, doc: id, accion: "crear", antes: null, despues: d, por: uid, fecha: fs.serverTimestamp() });
    }
    tx.set(ref, d);
    return d;
  }));
}

// Escribe con el modo que crees que aceptan las reglas (o.conBitacora). Si las reglas lo rechazan, prueba UNA vez el
// otro modo: sirve cuando config/reglas no se pudo leer o quedó atrasado (p. ej. se publicaron otras reglas con la
// app abierta). Las reglas deciden: con v8 un cambio financiero sin registro siempre se rechaza. Con v7 un cambio con
// registro se acepta (v7 ya permite crear registros, aunque no los exige ni los protege). Nunca se guarda nada que
// las reglas activas no acepten. aprendido(modo) recibe el modo que funcionó.
export async function conModo(fn, o, aprendido = () => {}) {
  try { const r = await fn(o); aprendido(o.conBitacora); return r; }
  catch (e) {
    if (e?.code !== "permission-denied") throw e;
    const otro = { ...o, conBitacora: !o.conBitacora };
    const r = await fn(otro);
    aprendido(otro.conBitacora);
    return r;
  }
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
