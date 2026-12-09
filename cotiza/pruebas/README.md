# Pruebas de reglas del CRM

Pruebas automáticas de `cotiza/firestore.rules` con el emulador de Firebase.
Solo usan datos ficticios y un proyecto de prueba (`demo-cotiza`); nunca tocan producción.

```
cd cotiza/pruebas
npm install
npm test
```

Requiere Node 20+ y Java 11+.
