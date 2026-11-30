# Capturas del manual

Todas las imágenes de `Frontend/public/manual-img/` se generan con la app real contra un backend en
memoria, con una empresa y personas inventadas. No usa AWS, dev ni datos de nadie.

## Rehacerlas

Requiere las dependencias de `Backend` y `Frontend` instaladas y los puertos 3011 y 5184 libres.

```powershell
cd Frontend
npm run capturas
```

Deja las imágenes en `Frontend/test-results/capturas`. Para reemplazar las del manual:

```powershell
$env:CAPTURAS_PUBLICAR = '1'; npm run capturas
```

Sin el Chromium de Playwright, usar el navegador instalado: `$env:CAPTURAS_CANAL = 'msedge'`.

## Piezas

| Archivo | Qué hace |
| --- | --- |
| `Backend/scripts/demo-capturas/servidor.js` | Ejecuta los handlers del árbol de trabajo con DynamoDB y S3 en memoria. Toda salida a AWS está bloqueada. |
| `Backend/scripts/demo-capturas/semilla.js` | Crea por la API la empresa, las personas y los datos de ejemplo. Los RUT se generan con dígitos repetidos. |
| `Frontend/tests/capturas/catalogo.mjs` | Una entrada por imagen: quién está en sesión, pantalla, pasos y qué se marca en rojo. |
| `Frontend/tests/capturas/capturas.spec.mjs` | Recorre el catálogo con Playwright. |

El backend en memoria reutiliza los dobles de las pruebas (`Backend/tests/doble-dynamo-tablas.js`,
`expresiones-dynamo.js`, `sin-aws.js`).

## Al cambiar una pantalla

1. Ajustar la entrada del catálogo (y la siembra si la pantalla necesita datos nuevos).
2. Regenerar y **mirar las imágenes**: que la corrida pase no garantiza que la captura sirva.
3. Actualizar el texto de la página del manual.

Para una captura nueva: agregar la entrada al catálogo y su `![pie](/img/...)` en el manual.
`npm test` falla si una imagen no está en el catálogo, no se usa o no existe.

Las fechas de las capturas son las del día en que se generan.
