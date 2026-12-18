// Archivos guardados como texto (data URL): validación, visor y lectura al subir.
// Seguridad: solo se aceptan y se muestran fotos JPEG/PNG/WebP y PDF cuyo CONTENIDO real (primeros bytes) coincide
// con el tipo declarado. Cualquier otra cosa (HTML, SVG, scripts, texto que rompe etiquetas) se bloquea, aunque ya
// esté guardada desde antes. Los PDF no se incrustan en la app: se abren aparte en el visor del sistema.
// Al cambiar este archivo, sube su ?v= en el import de app.js.

// Firma real: JPEG FFD8FF (/9j/), PNG 89504E470D0A1A0A (iVBORw0KGgo), WebP RIFF....WEBP, PDF %PDF- (JVBERi0).
export const DATA_OK = /^data:(image\/jpeg;base64,\/9j\/|image\/png;base64,iVBORw0KGgo|image\/webp;base64,UklGR[A-Za-z0-9+/]{6}XRUJQ|application\/pdf;base64,JVBERi0)[A-Za-z0-9+/]*=*$/;
// Base64 bien formado: solo letras, números, + y /, largo múltiplo de 4 y a lo más dos "=" al final.
// Un archivo con Base64 roto (cortado, con caracteres de más o "=" en medio) se bloquea igual que uno malicioso.
export const b64Ok = (d) => { const i = typeof d === "string" ? d.indexOf(",") : -1, b = i >= 0 ? d.slice(i + 1) : ""; return b.length > 0 && b.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(b); };
export const safeData = (d) => (typeof d === "string" && DATA_OK.test(d) && b64Ok(d) ? d : "");
export const tipoDe = (d) => { const s = safeData(d); return s ? s.slice(5, s.indexOf(";")) : ""; };
export const esPdf = (d) => tipoDe(d) === "application/pdf";
const escA = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// URL temporal (blob:) de un archivo válido. El tipo sale del contenido validado, nunca del archivo.
// Se guarda por el contenido COMPLETO (no por largo y final), así dos archivos distintos nunca comparten URL.
// Si el contenido no se puede decodificar, devuelve "" (quien llama muestra "archivo bloqueado").
const BLOBS = new Map();
export function blobUrl(dataUrl) {
  const d = safeData(dataUrl); if (!d) return "";
  if (BLOBS.has(d)) return BLOBS.get(d);
  let arr;
  try { const bin = atob(d.slice(d.indexOf(",") + 1)); arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i); }
  catch (e) { return ""; }
  const u = URL.createObjectURL(new Blob([arr], { type: tipoDe(d) })); BLOBS.set(d, u); return u;
}

// Aviso corto cuando un archivo guardado no es válido (no rompe la pantalla).
export function avisoBloqueado(doc = document) {
  const t = doc.createElement("div"); t.className = "card notice"; t.setAttribute("role", "alert"); t.dataset.bloqueado = "1";
  t.textContent = "Este archivo no es una foto ni un PDF válido y no se abrió por seguridad.";
  doc.body.appendChild(t); setTimeout(() => t.remove(), 4000);
}

// Visor a pantalla completa (se puede hacer zoom con los dedos). Decide por el contenido real, no por f.mime.
export function verDoc(f, titulo, doc = document) {
  if (!f || !safeData(f.data)) { if (f && f.data) avisoBloqueado(doc); return null; }
  const pdf = esPdf(f.data), url = pdf ? blobUrl(f.data) : "";
  if (pdf && !url) { avisoBloqueado(doc); return null; } // PDF que no se pudo decodificar: bloqueado, sin romper la pantalla
  const ov = doc.createElement("div"); ov.className = "viewer";
  ov.innerHTML = `<div class="vbar"><b>${escA(titulo || "Documento")}</b><span>${pdf ? `<a class="btn sm" data-abrir-pdf href="${escA(url)}" target="_blank" rel="noopener noreferrer">Abrir PDF</a> ` : ""}<button class="btn sm primary" type="button">Cerrar</button></span></div>
    <div class="vbody">${pdf ? `<p class="muted" style="padding:16px">Es un PDF. Tócalo en "Abrir PDF" para verlo.</p>` : `<img src="${escA(safeData(f.data))}" alt="${escA(titulo || "")}">`}</div>`;
  ov.querySelector("button").onclick = () => ov.remove();
  doc.body.appendChild(ov);
  return ov;
}

// Miniatura segura para galerías: foto válida o un recuadro "Archivo bloqueado".
export function miniaturaHTML(data, etiqueta) {
  const d = safeData(data);
  return d && !esPdf(d)
    ? `<a href="#" data-vimg><img src="${escA(d)}" alt="${escA(etiqueta)}" loading="lazy"><span>${escA(etiqueta)}</span></a>`
    : `<a href="#" data-bloqueado aria-disabled="true"><span>${escA(etiqueta)}: archivo bloqueado</span></a>`;
}

// Lee un archivo elegido por el usuario. Fotos: se re-codifican a JPEG en un canvas (eso elimina cualquier contenido
// extra). PDF: hasta 650 KB y debe empezar con %PDF-.
export function fileToData(file) {
  return new Promise((ok, bad) => {
    if (file.type === "application/pdf") {
      if (file.size > 650000) return bad(new Error("El PDF pesa más de 650 KB. Mejor tómale una foto o captura de pantalla."));
      const fr = new FileReader();
      fr.onload = () => (esPdf(fr.result) ? ok({ data: fr.result, mime: "application/pdf" }) : bad(new Error("Ese archivo no parece un PDF válido. Mejor tómale una foto o captura de pantalla.")));
      fr.onerror = () => bad(new Error("No se pudo leer el archivo.")); fr.readAsDataURL(file); return;
    }
    if (!file.type.startsWith("image/") || file.type === "image/svg+xml") return bad(new Error("Sube una foto o un PDF."));
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const tryq = (max, q) => {
        const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement("canvas");
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        return c.toDataURL("image/jpeg", q);
      };
      let d = tryq(1800, 0.75); if (d.length > 850000) d = tryq(1400, 0.65); if (d.length > 850000) d = tryq(1100, 0.6);
      d.length > 900000 ? bad(new Error("La foto es demasiado pesada. Intenta con otra.")) : !safeData(d) ? bad(new Error("No se pudo procesar la foto.")) : ok({ data: d, mime: "image/jpeg" });
    };
    img.onerror = () => { URL.revokeObjectURL(url); bad(new Error("No se pudo abrir la foto.")); };
    img.src = url;
  });
}
