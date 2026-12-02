# Datos de la consola

Esta carpeta queda VACÍA en el repositorio, a propósito.

La consola lee dos archivos de acá:

| Archivo | Lo genera |
|---|---|
| `agregados.json` | `node Backend/scripts/volcar-agregados.js --stage dev` |
| `salud.json` | `cd Backend && node scripts/salud-sistema.js --json > ../Consola/public/datos/salud.json` |

**Ninguno de los dos se commitea.** Están en `.gitignore` y una prueba exige que
sigan fuera (`tests/forma-datos.test.mjs`): los números de todas las
constructoras no entran al repositorio, ni siquiera por comodidad al mirarlos en
local.

Para publicarlos no se copian acá: se pasan a `infra/publicar-consola.sh` con
`--datos <carpeta>`, que los sube detrás de la puerta de la consola. Ese script
**se niega a subir datos** si la consola no exige clave (`docs/consola-infra.md`
§8), porque un sitio estático sin puerta entrega `datos/agregados.json` a
cualquiera que pida ese archivo.

En local sí se pueden dejar acá para verlos con `npm run dev`: quedan ignorados.

Sin estos archivos la consola funciona y lo dice: cada pantalla explica qué
falta y cómo se genera.
