# Datos de la consola

Esta carpeta queda VACÍA en el repositorio, a propósito.

La consola lee dos archivos de acá:

| Archivo | Lo genera |
|---|---|
| `salud.json` | `cd Backend && node scripts/salud-sistema.js --json > ../Consola/public/datos/salud.json` |
| `agregados.json` | El proceso nocturno `agregadosDiarios`, volcado desde `AGREGADOS_TABLE` |

**Ninguno de los dos se commitea ni se publica mientras la consola no tenga
autenticación.** Están en `.gitignore` por eso: una consola sin login con los
datos de todas las constructoras adentro es exactamente lo que este diseño
evita. Ver `docs/consola-app.md`.

Sin estos archivos la consola funciona y lo dice: cada pantalla explica qué
falta y cómo se genera.
