// Escritor mínimo de Excel (.xlsx) sin librerías externas: arma el ZIP con las hojas en XML.
// Hoja: { name, cols: [{ h, w, t }], rows: [[...]], sum: [índices de columnas a sumar], freeze, filtro, tipo: "tabla" | "resumen" }
// Tipos de columna (t): "text", "money", "date" (ISO AAAA-MM-DD), "pct" (5 = 5%), "int", "num".
// En hojas "resumen" cada renglón es [etiqueta, valor, tipo] o { titulo } o { seccion } o { nota }.

const enc = new TextEncoder();
const xe = (s) => String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const colL = (i) => { let s = "", n = i + 1; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const serial = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ""); return m ? (Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 864e5 : null; };

// Estilos: 0 normal, 1 encabezado, 2 dinero, 3 fecha, 4 porcentaje, 5 entero, 6 negrita, 7 dinero negrita, 8 título, 9 nota, 10 sección, 11 número, 12 entero negrita
const ST = { text: 0, money: 2, date: 3, pct: 4, int: 5, num: 11 };
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/><numFmt numFmtId="166" formatCode="0.00&quot;%&quot;"/></numFmts>
<fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF666666"/><name val="Calibri"/></font><font><b/><sz val="12"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFB6E21F"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEEEEE"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top style="thin"/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="13">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
<xf numFmtId="0" fontId="4" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="1" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function cell(ref, v, t, s) {
  if (v === null || v === undefined || v === "") return s ? `<c r="${ref}" s="${s}"/>` : "";
  if (t === "date") { const n = serial(v); if (n !== null) return `<c r="${ref}" s="${s ?? 3}"><v>${n}</v></c>`; }
  if (typeof v === "number" && isFinite(v)) return `<c r="${ref}"${s ? ` s="${s}"` : ""}><v>${Math.round(v * 100) / 100}</v></c>`;
  return `<c r="${ref}" t="inlineStr"${s ? ` s="${s}"` : ""}><is><t xml:space="preserve">${xe(v)}</t></is></c>`;
}

function hojaTabla(h) {
  const cols = h.cols, R = [];
  R.push(`<row r="1">${cols.map((c, i) => cell(colL(i) + 1, c.h, "text", 1)).join("")}</row>`);
  h.rows.forEach((row, k) => { const r = k + 2; R.push(`<row r="${r}">${cols.map((c, i) => cell(colL(i) + r, row[i], c.t, ST[c.t] || 0)).join("")}</row>`); });
  const last = h.rows.length + 1;
  if ((h.sum || []).length) {
    const r = last + 1;
    R.push(`<row r="${r}">${cols.map((c, i) => {
      const ref = colL(i) + r;
      if (i === 0) return cell(ref, "Total", "text", 6);
      if (!h.sum.includes(i)) return `<c r="${ref}" s="6"/>`;
      const tot = h.rows.reduce((s, row) => s + (typeof row[i] === "number" ? row[i] : 0), 0);
      const f = h.rows.length ? `SUM(${colL(i)}2:${colL(i)}${last})` : "0";
      return `<c r="${ref}" s="${c.t === "int" ? 12 : 7}"><f>${f}</f><v>${Math.round(tot * 100) / 100}</v></c>`;
    }).join("")}</row>`);
  }
  const anchos = `<cols>${cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.w || 14}" customWidth="1"/>`).join("")}</cols>`;
  const vista = `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" xSplit="${h.freeze || 0}" topLeftCell="${colL(h.freeze || 0)}2" activePane="${h.freeze ? "bottomRight" : "bottomLeft"}" state="frozen"/></sheetView></sheetViews>`;
  const filtro = h.rows.length ? `<autoFilter ref="A1:${colL(cols.length - 1)}${last}"/>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${vista}${anchos}<sheetData>${R.join("")}</sheetData>${filtro}</worksheet>`;
}

function hojaResumen(h) {
  const R = [];
  h.rows.forEach((x, k) => {
    const r = k + 1;
    if (!x) R.push(`<row r="${r}"/>`);
    else if (x.titulo) R.push(`<row r="${r}" ht="22" customHeight="1">${cell("A" + r, x.titulo, "text", 8)}</row>`);
    else if (x.seccion) R.push(`<row r="${r}">${cell("A" + r, x.seccion, "text", 10)}${cell("B" + r, "", "text", 10) || `<c r="B${r}" s="10"/>`}</row>`);
    else if (x.nota) R.push(`<row r="${r}">${cell("A" + r, x.nota, "text", 9)}</row>`);
    else { const [lbl, v, t] = x; R.push(`<row r="${r}">${cell("A" + r, lbl, "text", 0)}${cell("B" + r, v, t, ST[t] || 0)}</row>`); }
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="1" width="48" customWidth="1"/><col min="2" max="2" width="22" customWidth="1"/></cols><sheetData>${R.join("")}</sheetData></worksheet>`;
}

const nombreHoja = (s, usados) => {
  let n = String(s).replace(/[\[\]:*?\/\\]/g, " ").slice(0, 31).trim() || "Hoja";
  let k = 2; const base = n; while (usados.has(n.toLowerCase())) n = base.slice(0, 28) + " " + k++;
  usados.add(n.toLowerCase()); return n;
};

// ZIP sin compresión (suficiente para estos archivos).
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const parts = [], central = []; let off = 0;
  const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff, dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
  files.forEach(([name, text]) => {
    const nb = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true); h.setUint16(10, dt, true); h.setUint16(12, dd, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nb.length, true); h.setUint16(28, 0, true);
    parts.push(new Uint8Array(h.buffer), nb, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true); c.setUint16(12, dt, true); c.setUint16(14, dd, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nb.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), nb);
    off += 30 + nb.length + data.length;
  });
  const cs = central.reduce((s, b) => s + b.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(e.buffer)], out = new Uint8Array(all.reduce((s, b) => s + b.length, 0));
  let p = 0; all.forEach((b) => { out.set(b, p); p += b.length; });
  return out;
}

// Devuelve los bytes del archivo .xlsx.
export function libroXLSX(hojas) {
  const usados = new Set(), H = hojas.map((h) => ({ ...h, name: nombreHoja(h.name, usados) }));
  const files = [
    ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${H.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${H.map((h, i) => `<sheet name="${xe(h.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>${H.some((h) => h.tipo !== "resumen" && h.rows.length) ? `<definedNames>${H.map((h, i) => (h.tipo !== "resumen" && h.rows.length ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xe(h.name.replace(/'/g, "''"))}'!$A$1:$${colL(h.cols.length - 1)}$${h.rows.length + 1}</definedName>` : "")).join("")}</definedNames>` : ""}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${H.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${H.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", STYLES],
    ...H.map((h, i) => [`xl/worksheets/sheet${i + 1}.xml`, h.tipo === "resumen" ? hojaResumen(h) : hojaTabla(h)]),
  ];
  return zip(files);
}
