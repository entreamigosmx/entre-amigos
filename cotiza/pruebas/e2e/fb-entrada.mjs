// Firebase local para las pruebas (en lugar del CDN de gstatic). Mismo API que usa app.js.
export * from "firebase/app";
export * from "firebase/auth";
export * from "firebase/firestore";
import { onSnapshot as onSnapshotReal } from "firebase/firestore";
// Solo pruebas: con globalThis.__sordo = true la pantalla deja de enterarse de cambios hechos en otros dispositivos
// (como un celular con señal mala). Las lecturas y escrituras siguen yendo a la base.
export function onSnapshot(q, ...args) {
  const i = args.findIndex((a) => typeof a === "function" || (a && typeof a.next === "function"));
  if (i >= 0) {
    const f = args[i], next = typeof f === "function" ? f : f.next.bind(f);
    const envuelto = (s) => { if (!globalThis.__sordo) next(s); };
    args[i] = typeof f === "function" ? envuelto : { ...f, next: envuelto };
  }
  return onSnapshotReal(q, ...args);
}
