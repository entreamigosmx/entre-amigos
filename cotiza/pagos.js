// Cambios a la lista de pagos de un préstamo (I-6 e I-4).
// Cada función regresa una función (lista actual) => lista nueva. guardarCambio la aplica DENTRO de la transacción,
// sobre la lista que hay en la base en ese momento, nunca sobre la copia que tenía el celular. Así, un pago que entró
// desde otro dispositivo mientras tanto no se pierde.
//
// Cómo se identifica un pago:
// - Por su `reg` (la hora exacta en que se registró, con una terminación cuando se registran varios juntos).
//   No cambia al corregir el pago, y agregaPagos impide que se repita dentro del mismo préstamo.
// - Además se compara con la copia que vio el usuario. Si el pago ya no está igual (otro dispositivo lo corrigió o
//   lo quitó), no se toca nada y se avisa (código "pago-cambio"): nunca se pisa el cambio del otro.
// - Un pago antiguo sin `reg` se identifica por todos sus campos. Si hay dos idénticos, quitar o corregir cualquiera
//   da el mismo resultado; se usa el de la misma posición. Nunca se le agrega ni se le cambia nada a los demás.

const orden = (v) => Array.isArray(v) ? v.map(orden) : v && typeof v === "object" && v.constructor === Object ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, orden(v[k])])) : v;
export const mismoPago = (a, b) => JSON.stringify(orden(a)) === JSON.stringify(orden(b));
export const idPago = (x) => (x && typeof x.reg === "string" && x.reg ? x.reg : "");

const conflicto = (msg) => Object.assign(new Error(msg), { code: "pago-cambio" });

// Posición del pago `ver` (como lo vio el usuario, en la posición `i` de su pantalla) dentro de la lista actual.
export function ubicaPago(lista, ver, i) {
  const L = Array.isArray(lista) ? lista : [];
  const id = idPago(ver);
  const cand = L.map((x, k) => (id ? idPago(x) === id : !idPago(x) && mismoPago(x, ver)) ? k : -1).filter((k) => k >= 0);
  if (!cand.length) throw conflicto("Ese pago ya no está: lo quitaron o lo cambiaron en otro dispositivo.");
  const iguales = cand.filter((k) => mismoPago(L[k], ver));
  if (!iguales.length) throw conflicto("Ese pago lo cambiaron en otro dispositivo.");
  return iguales.includes(i) ? i : iguales[0];
}

// Agrega pagos nuevos al final:
// - uno idéntico a otro que ya está no se repite (reintento o doble toque);
// - uno con el mismo comprobante (`cid`) que otro que ya está no se agrega (confirmación doble);
// - si su `reg` ya lo usa otro pago distinto, se le agrega una terminación para que siga siendo único.
export const agregaPagos = (...nuevos) => (lista) => {
  const r = [...(Array.isArray(lista) ? lista : [])];
  for (const x0 of nuevos) {
    if (!x0) continue;
    if (r.some((y) => mismoPago(y, x0))) continue;
    if (x0.cid && r.some((y) => y.cid === x0.cid)) continue;
    let x = x0;
    if (idPago(x) && r.some((y) => idPago(y) === x.reg)) {
      let n = 2; while (r.some((y) => idPago(y) === x0.reg + "-" + n)) n++;
      x = { ...x0, reg: x0.reg + "-" + n };
    }
    r.push(x);
  }
  return r;
};

// Quitar un pago (botón "Quitar").
export const quitaPago = (ver, i) => (lista) => { const k = ubicaPago(lista, ver, i); return lista.filter((_, j) => j !== k); };

// Deshacer = quitar el ÚLTIMO pago que el usuario veía (no el último que haya en la base: si entró otro, se queda).
export const quitaUltimo = (vista) => {
  if (!vista || !vista.length) return (lista) => lista;
  return quitaPago(vista[vista.length - 1], vista.length - 1);
};

// Corregir un pago (botón "Editar"): `nuevo` es el pago completo ya corregido. Conserva su `reg`.
export const cambiaPago = (ver, i, nuevo) => (lista) => {
  const k = ubicaPago(lista, ver, i), r = [...lista];
  r[k] = idPago(ver) ? { ...nuevo, reg: ver.reg } : nuevo;
  return r;
};

// Repartir un pago ya registrado: se quita de este préstamo y se agregan sus partes.
export const reemplazaPago = (ver, i, nuevos) => (lista) => agregaPagos(...nuevos)(quitaPago(ver, i)(lista));

// Pagos con el mismo monto y la misma fecha (para avisar antes de capturar otro igual; no bloquea).
export const coincidencias = (lista, monto, fecha) => (lista || []).filter((x) => Math.abs((Number(x.monto) || 0) - monto) < 0.005 && x.fecha === fecha);

// Revisión de identificadores de una lista (para las pruebas y el diagnóstico): pagos sin reg y reg repetidos.
export function revisaIds(lista) {
  const L = lista || [], sin = L.filter((x) => !idPago(x)).length, vistos = new Map();
  L.forEach((x) => { const id = idPago(x); if (id) vistos.set(id, (vistos.get(id) || 0) + 1); });
  return { total: L.length, sinReg: sin, repetidos: [...vistos.values()].filter((n) => n > 1).length };
}
