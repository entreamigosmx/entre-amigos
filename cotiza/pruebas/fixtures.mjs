// Archivos ficticios para las pruebas (no son documentos reales).
export const PDF = "data:application/pdf;base64," + Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n").toString("base64");
export const JPG = "data:image/jpeg;base64,/9j/" + "A".repeat(3996) + "==";           // firma JPEG (para reglas)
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
