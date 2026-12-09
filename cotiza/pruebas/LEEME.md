# Pruebas del CRM (cotiza/)

Solo datos ficticios. Ninguna prueba usa Firebase de producción.

```
npm install
npm run test:reglas      # reglas de Firestore en el emulador (requiere Java)
npm run test:navegador   # visor de archivos en Chromium con pantalla de iPhone y iPad
```

- `archivos.reglas.test.mjs`: cargas de archivos por rol (cliente, administrador, colaborador, público),
  cargas rechazadas y archivos antiguos que ya no cumplen el formato.
- `archivos.navegador.test.mjs`: visor, galería y lectura de archivos al subir (`cotiza/archivos.js`).
  Si Chromium está en otra ruta: `CHROMIUM=/ruta/chrome npm run test:navegador`.
