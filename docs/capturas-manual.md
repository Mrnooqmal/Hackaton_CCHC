# Capturas del manual

Todas las imágenes de `Frontend/public/manual-img/` se generan con la app real contra un backend en
memoria, con una empresa y personas inventadas. No usa AWS, dev ni datos de nadie.

## Rehacerlas

Requiere las dependencias de `Backend` y `Frontend` instaladas y los puertos 3011 (API) y 5184 (frontend) libres. El de la API se cambia con `DEMO_PUERTO`.

```powershell
cd Frontend
npm run capturas
```

Deja las imágenes en `Frontend/test-results/capturas`. Para reemplazar las del manual:

```powershell
$env:CAPTURAS_PUBLICAR = '1'; npm run capturas
```

En bash o WSL: `CAPTURAS_PUBLICAR=1 npm run capturas`.

Sin el Chromium de Playwright, usar el navegador instalado: `$env:CAPTURAS_CANAL = 'msedge'` (en bash, `CAPTURAS_CANAL=msedge`).

Las imágenes salen solo de escritorio (1440 x 900, tema claro). Ya no se generan versiones de 360 px: ninguna página del manual las usa.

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

## El catálogo

Cada entrada de `Frontend/tests/capturas/catalogo.mjs` lleva:

| Campo | Qué es |
| --- | --- |
| `archivo` | Ruta bajo `manual-img`, sin extensión. |
| `quien` | Clave de la persona de la siembra que está en sesión; `null` si no hay sesión. |
| `ambito` | `obra` (por omisión) o `empresa`. |
| `ruta` | La pantalla: un texto o una función que recibe el estado de la siembra. |
| `pasos` | Cómo llegar a lo que se muestra. |
| `ver` | Texto que tiene que estar visible antes de capturar. |
| `marcar` | Elemento que se encierra en rojo. |
| `ultima` | La captura cambia a una persona de la siembra, así que corre al final. |

## Cosas que cuidar

- El círculo rojo se dibuja suelto sobre la página, no como borde del elemento: así ningún contenedor lo recorta.
- Los recorridos guiados se marcan como vistos para que no se abran encima de la captura.
- El menú de una persona del equipo se cierra si la página se desplaza: la captura centra la tarjeta antes de abrirlo y reintenta.
- La zona horaria es la de Chile; las fechas que se ven son las del día en que se generan.
