// Reporte para el contador: arma las hojas del Excel con la información del CRM.
// No cambia ningún cálculo: usa las mismas funciones de calc.js que la app.
import { avance, desglosePagos, vencido, fechaPago, GARANTIAS } from "./calc.js?v=14";

const r2 = (n) => Math.round((n || 0) * 100) / 100;
const isoD = (d) => (d ? d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0") : "");
const TIPOS = { interes: "Solo interés", capfijo: "Interés + abono fijo a capital", garantia: "Pagos mensuales fijos", mensual: "Pagos mensuales fijos", semanal: "Semanal" };
const fmtF = (f) => (f ? f.slice(8, 10) + "/" + f.slice(5, 7) + "/" + f.slice(0, 4) : "");

// Qué se puede elegir. Todo va prendido de inicio.
export const SECCIONES = [
  ["prestamos", "Préstamos", "Cada préstamo: monto, tasa, lo cobrado y lo que falta"],
  ["pagos", "Pagos de clientes", "Cada pago con su interés y su capital"],
  ["clientes", "Clientes", "Totales por cliente"],
  ["inversionistas", "Inversionistas", "Lo que te prestaron, lo que les pagas y lo que les debes"],
  ["empresas", "Empresas con convenio", "Préstamos por empresa"],
  ["solicitudes", "Solicitudes", "Solicitudes de préstamo que llegaron"],
  ["cotizaciones", "Cotizaciones", "Cotizaciones que hiciste"],
];

// Interés de las cuotas que ya estaban pagadas antes de registrar el préstamo en la app ("Último mes pagado").
function corteDesglose(p, a) {
  if (!p.corte || !(a.credito > 0.005)) return null;
  if (p.tipo === "interes") return { monto: r2(a.credito), interes: r2(a.credito), capital: 0 };
  const c = a.corrida, fr = c.total ? c.intereses / c.total : 0;
  const F = c.filas.filter((f) => isoD(fechaPago(p.inicio, f.n, p.tipo)) <= p.corte);
  const interes = r2(F.reduce((s, f) => s + (f.interes ?? r2(f.pago * fr)), 0));
  return { monto: r2(a.credito), interes, capital: r2(a.credito - interes) };
}

/*
  D (datos que pasa la app):
    hoy, PRES, cliKey(p), cliNombre {k: nombre}, persKey(x), persNom(x), INVS (sin pendientes/rechazadas), ENT, REP,
    mensualDe(m), debePorPersona {k: monto}, esInv(k), EMPS, SOLS, COTS
  op: { secciones: {prestamos: true, ...}, anonClientes, anonInv, desde, hasta }
*/
export function armarLibro(D, op = {}) {
  const S = op.secciones || Object.fromEntries(SECCIONES.map(([k]) => [k, true]));
  const enPer = (f) => (!op.desde || (f || "") >= op.desde) && (!op.hasta || (f || "") <= op.hasta);
  const hoy = D.hoy;

  // ---- Préstamos con número fijo (por fecha de alta) ----
  const PR = [...D.PRES].sort((a, b) => ((a.creado || a.inicio || "") < (b.creado || b.inicio || "") ? -1 : 1));
  const NO = {}; PR.forEach((p, i) => (NO[p.id] = "P-" + String(i + 1).padStart(3, "0")));

  // ---- Nombres: reales u ocultos ----
  const cliOrden = []; PR.forEach((p) => { const k = D.cliKey(p); if (!cliOrden.includes(k)) cliOrden.push(k); });
  const CLI_N = {}; cliOrden.forEach((k, i) => (CLI_N[k] = "Cliente " + (i + 1)));
  const nomCli = (p) => (op.anonClientes ? CLI_N[D.cliKey(p)] : (D.cliNombre || {})[D.cliKey(p)] || p.cliente || "Cliente");
  const invOrden = [];
  const addInv = (k) => { if (k && !invOrden.includes(k)) invOrden.push(k); };
  [...D.INVS].filter((m) => m.tipo !== "retiro").sort((a, b) => ((a.fecha || "") < (b.fecha || "") ? -1 : 1)).forEach((m) => addInv(D.persKey(m)));
  PR.forEach((p) => ((D.REP[p.id] || {}).participantes || []).forEach((x) => addInv(D.persKey(x))));
  [...D.ENT].sort((a, b) => ((a.fecha || "") < (b.fecha || "") ? -1 : 1)).forEach((m) => addInv(D.persKey(m)));
  const INV_N = {}; let ni = 0, nc = 0;
  invOrden.forEach((k) => (INV_N[k] = D.esInv(k) ? "Inversionista " + ++ni : "Colaborador " + ++nc));
  const NOMBRE_INV = {};
  const nomInv = (x) => { const k = D.persKey(x); if (op.anonInv) return INV_N[k] || "Inversionista"; return NOMBRE_INV[k] || (NOMBRE_INV[k] = D.persNom(x) || x.nombre || "Inversionista"); };

  // ---- Cálculo por préstamo (mismas funciones que la app) ----
  const pagosRows = [], L = {};
  PR.forEach((p) => {
    let a; try { a = avance(p); } catch (e) { a = null; }
    const z = { p, a, cobrado: 0, interes: 0, capital: 0, atras: 0, liq: !!(a && a.liquidado) };
    try { z.atras = a && !p.pausa ? r2(vencido(p, a, hoy)) : 0; } catch (e) {}
    const cd = a ? corteDesglose(p, a) : null;
    if (cd) {
      z.cobrado += cd.monto; z.interes += cd.interes; z.capital += cd.capital;
      pagosRows.push({ p, fecha: p.corte, monto: cd.monto, interes: cd.interes, capital: cd.capital, concepto: "Cuotas pagadas antes de registrarlo en la app (hasta " + fmtF(p.corte) + ")", debia: "", tarde: 0 });
    }
    let D2 = []; try { D2 = desglosePagos(p); } catch (e) {}
    D2.forEach((x) => {
      if (x.antes) { pagosRows.push({ p, fecha: x.fecha, monto: 0, interes: 0, capital: 0, concepto: "Pago de " + "$" + r2(x.monto).toLocaleString("es-MX") + " ya incluido en las cuotas pagadas antes de registrarlo (no se suma otra vez)", debia: "", tarde: 0 }); return; }
      const monto = r2(x.monto), interes = r2(Math.min(monto, x.interes)), capital = r2(monto - interes);
      z.cobrado += monto; z.interes += interes; z.capital += capital;
      const tarde = x.debia && x.fecha > x.debia ? Math.round((new Date(x.fecha + "T12:00:00") - new Date(x.debia + "T12:00:00")) / 864e5) : 0;
      pagosRows.push({ p, fecha: x.fecha, monto, interes, capital, concepto: x.liq ? "Liquidación" : p.tipo === "interes" && x.tipo === "capital" ? "Abono a capital" : "Pago", debia: x.debia || "", tarde, nota: x.nota || "" });
    });
    z.cobrado = r2(z.cobrado); z.interes = r2(z.interes); z.capital = r2(z.capital);
    z.capPend = z.liq ? 0 : Math.max(0, r2((p.monto || 0) - z.capital));
    z.estado = z.liq ? "Liquidado" : p.pausa ? "Pausado" + (D.motivoDe ? " (" + D.motivoDe(p) + ")" : "") : z.atras > 0.5 ? "Atrasado" : "Al corriente";
    z.fin = z.liq ? (p.pagos || []).map((y) => y.fecha).sort().at(-1) || "" : "";
    L[p.id] = z;
  });
  pagosRows.sort((a, b) => (a.fecha === b.fecha ? (NO[a.p.id] < NO[b.p.id] ? -1 : 1) : a.fecha < b.fecha ? -1 : 1));

  // ---- Quién puso el dinero de cada préstamo y comisiones ----
  const dineroDe = (p) => {
    const N = []; D.INVS.filter((m) => m.tipo !== "retiro" && (m.pids || []).includes(p.id)).forEach((m) => N.push(nomInv(m)));
    ((D.REP[p.id] || {}).participantes || []).filter((x) => x.papel === "fondeo" && !x.migrado).forEach((x) => N.push(nomInv(x)));
    return [...new Set(N)].join(", ");
  };
  const comisionDe = (p) => [...new Set(((D.REP[p.id] || {}).participantes || []).filter((x) => x.papel === "comision").map((x) => nomInv(x)))].join(", ");
  const conInv = !!S.inversionistas;

  const hojas = [];
  const tot = { n: PR.length, prestado: 0, activos: 0, liq: 0, pau: 0, capPend: 0, atras: 0 };
  PR.forEach((p) => { const z = L[p.id]; tot.prestado += p.monto || 0; if (z.liq) tot.liq++; else if (p.pausa) tot.pau++; else tot.activos++; tot.capPend += z.capPend; tot.atras += z.atras; });

  // ---- Préstamos ----
  if (S.prestamos) {
    const cols = [{ h: "No.", w: 8 }, { h: "Cliente", w: 26 }];
    if (!op.anonClientes) cols.push({ h: "Teléfono", w: 13 }, { h: "Correo", w: 24 });
    cols.push({ h: "Tipo", w: 22 }, { h: "Garantía", w: 14 });
    if (!op.anonClientes) cols.push({ h: "Descripción de la garantía", w: 24 });
    cols.push({ h: "Empresa (convenio)", w: 18 }, { h: "Fecha de inicio", w: 12, t: "date" }, { h: "Monto prestado", w: 15, t: "money" }, { h: "Tasa", w: 12 }, { h: "Plazo", w: 10 },
      { h: "Total cobrado", w: 15, t: "money" }, { h: "Interés cobrado", w: 15, t: "money" }, { h: "Capital cobrado", w: 15, t: "money" }, { h: "Capital pendiente", w: 15, t: "money" }, { h: "Atrasado hoy", w: 14, t: "money" },
      { h: "Estado", w: 16 }, { h: "Fecha en que se liquidó", w: 12, t: "date" });
    if (conInv) cols.push({ h: "Dinero de", w: 22 }, { h: "Comisión para", w: 18 });
    const rows = PR.map((p) => {
      const z = L[p.id], r = [NO[p.id], nomCli(p)];
      if (!op.anonClientes) r.push(p.telefono || "", p.clienteEmail || "");
      r.push(TIPOS[p.tipo] || p.tipo || "", GARANTIAS[p.garantia] || p.garantia || "");
      if (!op.anonClientes) r.push(p.desc || "");
      r.push(p.empresaNombre || (D.EMPS.find((e) => e.id === p.empresa) || {}).nombre || "", p.inicio || "", r2(p.monto),
        p.tipo === "semanal" ? "$" + (p.tasa || 0) + " por cada $1,000" : (p.tasa || 0) + "% mensual",
        p.tipo === "interes" ? "Sin plazo" : p.tipo === "capfijo" ? "Abono " + "$" + (p.abono || 0).toLocaleString("es-MX") : (p.plazo || "") + (p.tipo === "semanal" ? " semanas" : " meses"),
        z.cobrado, z.interes, z.capital, z.capPend, z.atras, z.estado, z.fin);
      if (conInv) r.push(dineroDe(p), comisionDe(p));
      return r;
    });
    const idx = (h) => cols.findIndex((c) => c.h === h);
    hojas.push({ name: "Préstamos", cols, rows, freeze: 2, sum: ["Monto prestado", "Total cobrado", "Interés cobrado", "Capital cobrado", "Capital pendiente", "Atrasado hoy"].map(idx) });
  }

  // ---- Pagos de clientes ----
  const PP = pagosRows.filter((x) => enPer(x.fecha));
  const per = { n: PP.filter((x) => x.monto > 0).length, monto: r2(PP.reduce((s, x) => s + x.monto, 0)), interes: r2(PP.reduce((s, x) => s + x.interes, 0)), capital: r2(PP.reduce((s, x) => s + x.capital, 0)) };
  if (S.pagos) {
    const cols = [{ h: "Fecha", w: 12, t: "date" }, { h: "Préstamo", w: 9 }, { h: "Cliente", w: 26 }, { h: "Monto", w: 14, t: "money" }, { h: "Interés", w: 14, t: "money" }, { h: "Capital", w: 14, t: "money" }, { h: "Concepto", w: 40 }, { h: "Cuota que cubrió (vencía)", w: 14, t: "date" }, { h: "Días de atraso", w: 10, t: "int" }];
    hojas.push({ name: "Pagos de clientes", cols, freeze: 1, sum: [3, 4, 5], rows: PP.map((x) => [x.fecha, NO[x.p.id], nomCli(x.p), x.monto, x.interes, x.capital, x.concepto + (x.nota && !op.anonClientes && x.nota !== "Liquidación" ? " · " + x.nota : ""), x.debia, x.tarde || null]) });
  }

  // ---- Clientes ----
  if (S.clientes) {
    const G = {};
    PR.forEach((p) => { const k = D.cliKey(p), z = L[p.id]; const g = (G[k] = G[k] || { p, tel: "", mail: "", n: 0, act: 0, prestado: 0, cobrado: 0, interes: 0, capPend: 0, atras: 0 });
      g.n++; if (!z.liq) g.act++; g.prestado += p.monto || 0; g.cobrado += z.cobrado; g.interes += z.interes; g.capPend += z.capPend; g.atras += z.atras; g.tel = g.tel || p.telefono || ""; g.mail = g.mail || p.clienteEmail || ""; });
    const cols = [{ h: "Cliente", w: 26 }];
    if (!op.anonClientes) cols.push({ h: "Teléfono", w: 13 }, { h: "Correo", w: 24 });
    cols.push({ h: "Préstamos", w: 10, t: "int" }, { h: "Activos", w: 9, t: "int" }, { h: "Total prestado", w: 15, t: "money" }, { h: "Total cobrado", w: 15, t: "money" }, { h: "Interés cobrado", w: 15, t: "money" }, { h: "Capital pendiente", w: 15, t: "money" }, { h: "Atrasado hoy", w: 14, t: "money" });
    const rows = cliOrden.map((k) => { const g = G[k], r = [nomCli(g.p)]; if (!op.anonClientes) r.push(g.tel, g.mail); r.push(g.n, g.act, r2(g.prestado), r2(g.cobrado), r2(g.interes), r2(g.capPend), r2(g.atras)); return r; });
    if (!op.anonClientes) rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const o = op.anonClientes ? 0 : 2;
    hojas.push({ name: "Clientes", cols, rows, freeze: 1, sum: [1, 2, 3, 4, 5, 6, 7].map((i) => i + o) });
  }

  // ---- Inversionistas ----
  const invT = { aportes: 0, retiros: 0, vigente: 0, mensual: 0, pagadoPer: 0, recibidoPer: 0, debe: 0 };
  if (conInv) {
    const contratos = D.INVS.filter((m) => m.tipo !== "retiro").sort((a, b) => ((a.fecha || "") < (b.fecha || "") ? -1 : 1));
    const retiros = (m) => D.INVS.filter((z) => z.tipo === "retiro" && z.aid === m.id);
    const P = {};
    const getP = (x) => { const k = D.persKey(x); return (P[k] = P[k] || { k, x, aportes: 0, retiros: 0, vigente: 0, mensual: 0, pagado: 0, recibido: 0 }); };
    const rowsC = contratos.map((m) => {
      const reg = r2(retiros(m).reduce((s, z) => s + (z.monto || 0), 0)), vig = Math.max(0, r2((m.monto || 0) - reg)), mes = vig > 0.5 ? r2(D.mensualDe(m)) : 0;
      const e = getP(m); e.aportes += m.monto || 0; e.retiros += reg; e.vigente += vig; e.mensual += mes;
      const pres = (m.pids || []).map((id) => D.PRES.find((p) => p.id === id)).filter(Boolean).map((p) => NO[p.id] + " " + nomCli(p)).join(", ");
      return [nomInv(m), m.fecha || "", r2(m.monto), m.tasa || 0, reg, vig, mes, pres || "Sin prestar", vig > 0.5 ? "Vigente" : "Ya se le regresó"];
    });
    D.INVS.filter((z) => z.tipo === "retiro" && !contratos.some((m) => m.id === z.aid)).forEach((z) => { getP(z).retiros += z.monto || 0; });
    D.ENT.forEach((m) => { const e = getP(m); if (m.dir === "de") e.recibido += m.monto || 0; else e.pagado += m.monto || 0; });
    Object.keys(D.debePorPersona || {}).forEach((k) => { if (!P[k]) P[k] = { k, x: { nombre: "" }, aportes: 0, retiros: 0, vigente: 0, mensual: 0, pagado: 0, recibido: 0 }; });
    const orden = (k) => (invOrden.indexOf(k) < 0 ? 9999 : invOrden.indexOf(k));
    const rowsP = Object.values(P).sort((a, b) => orden(a.k) - orden(b.k)).map((e) => {
      const debe = r2((D.debePorPersona || {})[e.k] || 0);
      return [e.x.nombre || e.x.uid ? nomInv(e.x) : INV_N[e.k] || "Inversionista", D.esInv(e.k) ? "Inversionista" : "Comisión", r2(e.aportes), r2(e.retiros), r2(e.vigente), r2(e.mensual), r2(e.pagado), r2(e.recibido), debe];
    });
    if (!op.anonInv) rowsP.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    rowsP.forEach((r) => { invT.aportes += r[2]; invT.retiros += r[3]; invT.vigente += r[4]; invT.mensual += r[5]; invT.debe += r[8]; });
    hojas.push({ name: "Inversionistas", freeze: 1, sum: [2, 3, 4, 5, 6, 7, 8], rows: rowsP, cols: [{ h: "Persona", w: 24 }, { h: "Tipo", w: 13 }, { h: "Te prestó", w: 15, t: "money" }, { h: "Le regresaste capital", w: 15, t: "money" }, { h: "Capital que todavía tienes de él", w: 16, t: "money" }, { h: "Interés que le pagas al mes", w: 15, t: "money" }, { h: "Le has pagado (todo)", w: 15, t: "money" }, { h: "Te entregó cobros", w: 14, t: "money" }, { h: "Le debes hoy", w: 14, t: "money" }] });
    hojas.push({ name: "Inversiones", freeze: 1, sum: [2, 4, 5, 6], rows: rowsC, cols: [{ h: "Inversionista", w: 24 }, { h: "Fecha", w: 12, t: "date" }, { h: "Monto que te prestó", w: 15, t: "money" }, { h: "Tasa mensual", w: 10, t: "pct" }, { h: "Le regresaste", w: 14, t: "money" }, { h: "Vigente", w: 14, t: "money" }, { h: "Interés al mes", w: 14, t: "money" }, { h: "Prestado a", w: 30 }, { h: "Estado", w: 16 }] });
    // Movimientos: cada entrada y salida de dinero con inversionistas, en su columna para que sume bien.
    const M = [];
    contratos.forEach((m) => M.push([m.fecha || "", nomInv(m), "Te prestó", r2(m.monto), null, null, null, "", "", ""]));
    D.INVS.filter((z) => z.tipo === "retiro").forEach((z) => M.push([z.fecha || "", nomInv(contratos.find((m) => m.id === z.aid) || z), "Le regresaste capital", null, r2(z.monto), null, null, z.metodo || "", "", ""]));
    D.ENT.forEach((m) => M.push([m.fecha || "", nomInv(m), m.dir === "de" ? "Te entregó (cobros de clientes)" : "Le pagaste", null, null, m.dir === "de" ? null : r2(m.monto), m.dir === "de" ? r2(m.monto) : null, m.metodo || "", m.ref || "", op.anonInv || op.anonClientes ? "" : m.nota || ""]));
    const MP = M.filter((r) => enPer(r[0])).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    MP.forEach((r) => { invT.pagadoPer += r[5] || 0; invT.recibidoPer += r[6] || 0; });
    hojas.push({ name: "Movimientos inversionistas", freeze: 1, sum: [3, 4, 5, 6], rows: MP, cols: [{ h: "Fecha", w: 12, t: "date" }, { h: "Persona", w: 24 }, { h: "Movimiento", w: 26 }, { h: "Te prestó", w: 14, t: "money" }, { h: "Le regresaste capital", w: 15, t: "money" }, { h: "Le pagaste", w: 14, t: "money" }, { h: "Te entregó", w: 14, t: "money" }, { h: "Cómo", w: 14 }, { h: "Referencia", w: 16 }, { h: "Nota", w: 28 }] });
  }

  // ---- Empresas ----
  if (S.empresas) {
    const rows = D.EMPS.map((e) => {
      const P = PR.filter((p) => p.empresa === e.id); const s = (f) => r2(P.reduce((t, p) => t + f(p), 0));
      return [e.nombre || "", e.codigo || "", P.length, P.filter((p) => !L[p.id].liq).length, s((p) => p.monto || 0), s((p) => L[p.id].cobrado), s((p) => L[p.id].interes), s((p) => L[p.id].capPend), s((p) => L[p.id].atras)];
    });
    hojas.push({ name: "Empresas", freeze: 1, sum: [2, 3, 4, 5, 6, 7, 8], rows, cols: [{ h: "Empresa", w: 24 }, { h: "Código del convenio", w: 14 }, { h: "Préstamos", w: 10, t: "int" }, { h: "Activos", w: 9, t: "int" }, { h: "Total prestado", w: 15, t: "money" }, { h: "Total cobrado", w: 15, t: "money" }, { h: "Interés cobrado", w: 15, t: "money" }, { h: "Capital pendiente", w: 15, t: "money" }, { h: "Atrasado hoy", w: 14, t: "money" }] });
  }

  // ---- Solicitudes y cotizaciones (nombres ocultos = "Solicitante N" / "Prospecto N") ----
  const EST_S = { aprobada: "Aprobada", nueva: "Nueva", cotizada: "Cotizada", invitada: "Invitada a registrarse", negada: "No aprobada", descartada: "Descartada" };
  const EST_C = { borrador: "Borrador", cotizado: "Enviada", aceptado: "Aceptada", negado: "No aprobada", descartado: "Descartada" };
  if (S.solicitudes) {
    const L2 = D.SOLS.filter((x) => enPer((x.fecha || "").slice(0, 10))).sort((a, b) => ((a.fecha || "") < (b.fecha || "") ? -1 : 1));
    const cols = [{ h: "Fecha", w: 12, t: "date" }, { h: "Nombre", w: 24 }];
    if (!op.anonClientes) cols.push({ h: "Teléfono", w: 13 });
    cols.push({ h: "Monto", w: 14, t: "money" }, { h: "Plazo", w: 12 }, { h: "Garantía", w: 18 }, { h: "Origen", w: 12 }, { h: "Empresa", w: 18 }, { h: "Estado", w: 18 });
    const rows = L2.map((x, i) => { const r = [(x.fecha || "").slice(0, 10), op.anonClientes ? "Solicitante " + (i + 1) : x.nombre || ""]; if (!op.anonClientes) r.push(x.telefono || "");
      r.push(r2(x.monto), x.plazo ? x.plazo + " " + (x.unidad === "semanas" ? "semanas" : "meses") : "", x.garantia === "aval" ? "Sin garantía (con aval)" : GARANTIAS[x.garantia] || x.garantia || "", x.origen || "", x.empresaNombre || (D.EMPS.find((e) => e.id === x.empresa) || {}).nombre || "", EST_S[x.estado] || x.estado || ""); return r; });
    hojas.push({ name: "Solicitudes", freeze: 1, rows, cols, sum: [op.anonClientes ? 2 : 3] });
  }
  if (S.cotizaciones) {
    const L2 = D.COTS.filter((x) => enPer((x.fecha || "").slice(0, 10))).sort((a, b) => ((a.fecha || "") < (b.fecha || "") ? -1 : 1));
    const rows = L2.map((c, i) => [(c.fecha || "").slice(0, 10), op.anonClientes ? "Prospecto " + (i + 1) : c.cliente || c.aceptadoNombre || "", c.tipo === "semanal" ? "Semanal" : c.tipo === "auto" ? "Auto" : "Mensual", r2(c.monto),
      c.tipo === "semanal" ? "$" + (c.tasa || 0) + " por cada $1,000" : c.tasa ? c.tasa + "%" + (c.tipo === "auto" ? " anual" : " mensual") : "", c.plazo ? c.plazo + (c.tipo === "semanal" ? " semanas" : " meses") : "", r2(c.pago), EST_C[c.estado] || c.estado || ""]);
    hojas.push({ name: "Cotizaciones", freeze: 1, rows, sum: [], cols: [{ h: "Fecha", w: 12, t: "date" }, { h: "Cliente", w: 24 }, { h: "Tipo", w: 10 }, { h: "Monto", w: 14, t: "money" }, { h: "Tasa", w: 18 }, { h: "Plazo", w: 12 }, { h: "Pago", w: 13, t: "money" }, { h: "Estado", w: 14 }] });
  }

  // ---- Resumen (primera hoja) ----
  const R = [{ titulo: "Reporte de préstamos" }, ["Fecha del reporte", hoy, "date"],
    ["Periodo de pagos y movimientos", op.desde || op.hasta ? (op.desde ? "del " + fmtF(op.desde) : "desde el inicio") + " " + (op.hasta ? "al " + fmtF(op.hasta) : "a hoy") : "Todo"], null];
  if (S.prestamos || S.clientes || S.empresas) {
    R.push({ seccion: "Cartera (saldos al " + fmtF(hoy) + ")" }, ["Préstamos registrados", tot.n, "int"], ["Total prestado", r2(tot.prestado), "money"], ["Activos", tot.activos, "int"], ["Liquidados", tot.liq, "int"]);
    if (tot.pau) R.push(["Pausados", tot.pau, "int"]);
    R.push(["Capital pendiente de cobrar", r2(tot.capPend), "money"], ["Atrasado hoy", r2(tot.atras), "money"]);
    if (S.clientes) R.push(["Clientes", cliOrden.length, "int"]);
    if (S.empresas) R.push(["Empresas con convenio", D.EMPS.length, "int"]);
    R.push(null);
  }
  if (S.pagos || S.prestamos) {
    R.push({ seccion: "Cobrado a clientes en el periodo" }, ["Número de pagos", per.n, "int"], ["Total cobrado", per.monto, "money"], ["De interés", per.interes, "money"], ["De capital", per.capital, "money"], null);
  }
  if (conInv) {
    R.push({ seccion: "Inversionistas" }, ["Te han prestado en total", r2(invT.aportes), "money"], ["Les has regresado de capital", r2(invT.retiros), "money"], ["Capital de inversionistas que tienes hoy", r2(invT.vigente), "money"],
      ["Interés que les pagas al mes", r2(invT.mensual), "money"], ["Les pagaste en el periodo", r2(invT.pagadoPer), "money"]);
    if (invT.recibidoPer > 0.5) R.push(["Te entregaron en el periodo (cobros de clientes)", r2(invT.recibidoPer), "money"]);
    R.push(["Les debes hoy", r2(invT.debe), "money"], null);
  }
  R.push({ nota: "Los montos salen de la app de préstamos con los mismos cálculos que usas tú. Cada hoja tiene su total al final." });
  if (pagosRows.some((x) => x.p.corte)) R.push({ nota: "En préstamos que ya traían pagos antes de registrarse en la app, esos pagos aparecen juntos en un renglón con la fecha del último mes pagado." });
  if (op.anonClientes || op.anonInv) R.push({ nota: "Los nombres se cambiaron por números (" + [op.anonClientes ? "clientes" : "", op.anonInv ? "inversionistas" : ""].filter(Boolean).join(" e ") + ")." });
  hojas.unshift({ name: "Resumen", tipo: "resumen", rows: R });

  return { hojas, totales: { prestamos: tot, cobrado: per, inversionistas: conInv ? invT : null } };
}

// Cuántos renglones lleva cada sección (para mostrarlo junto a cada casilla).
export function conteos(D) {
  return { prestamos: D.PRES.length, pagos: D.PRES.reduce((s, p) => s + (p.pagos || []).length, 0), clientes: new Set(D.PRES.map((p) => D.cliKey(p))).size,
    inversionistas: D.INVS.filter((m) => m.tipo !== "retiro").length, empresas: D.EMPS.length, solicitudes: D.SOLS.length, cotizaciones: D.COTS.length };
}
