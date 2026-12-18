// Archivos ficticios para las pruebas (no son documentos reales).
export const PDF = "data:application/pdf;base64," + Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n").toString("base64");
export const JPG = "data:image/jpeg;base64,/9j/" + "A".repeat(3994) + "==";           // firma JPEG (para reglas)
export const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";
export const WEBP = "data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAA=";
// Archivos maliciosos o falsos que alguien pudo haber guardado ANTES de esta versión.
export const HTML = "data:text/html;base64,PHNjcmlwdD53aW5kb3cuX194c3M9MTwvc2NyaXB0Pg==";
export const SVG = "data:image/svg+xml;base64," + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="window.__xss=1"/>').toString("base64");
export const ROMPE = 'data:image/jpeg;base64,/9j/AA" onerror="window.__xss=1" x="';
export const PDF_FALSO = "data:application/pdf;base64," + Buffer.from("<html><script>window.__xss=1</script></html>").toString("base64");
export const JPG_FALSO = "data:image/jpeg;base64," + Buffer.from('<svg onload="window.__xss=1">').toString("base64");
export const JS_URL = "javascript:window.__xss=1";
export const INVALIDOS = { HTML, SVG, ROMPE, PDF_FALSO, JPG_FALSO, JS_URL };
// Base64 roto (archivo cortado o alterado): la firma es válida pero el contenido no se puede decodificar.
const B = (s) => Buffer.from(s).toString("base64");
const PDF_B64 = PDF.slice(PDF.indexOf(",") + 1);
export const CORRUPTOS = {
  JPG_LARGO_MALO: "data:image/jpeg;base64,/9j/" + "A".repeat(4001),                 // largo no múltiplo de 4
  PDF_IGUAL_EN_MEDIO: "data:application/pdf;base64," + PDF_B64.slice(0, 20) + "=" + PDF_B64.slice(21), // "=" en medio
  PDF_TRES_IGUALES: "data:application/pdf;base64," + PDF_B64.slice(0, PDF_B64.length - 4) + "A===", // "===" al final
  PDF_CORTADO: "data:application/pdf;base64," + PDF_B64.slice(0, PDF_B64.length - 3),  // le faltan caracteres
};
// Dos PDF DIFERENTES con el mismo largo y los mismos últimos 40 caracteres (la llave vieja de blobUrl los confundía).
const cola = "\n" + "%".repeat(40) + "\n%%EOF\n";
export const PDF_A = "data:application/pdf;base64," + B("%PDF-1.4\n% CONTENIDO-A ficticio\n1 0 obj<<>>endobj\ntrailer<<>>" + cola);
export const PDF_B = "data:application/pdf;base64," + B("%PDF-1.4\n% CONTENIDO-B ficticio\n1 0 obj<<>>endobj\ntrailer<<>>" + cola);
