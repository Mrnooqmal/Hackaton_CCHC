# Papelera de la empresa

Lo eliminado (incidentes, documentos sin firmas y encuestas) se oculta sin borrarse, y se ve y restaura en **Mi Empresa → Papelera**.

## Cómo se guarda

| Elemento | Marca | Dónde se atiende |
|---|---|---|
| Incidente | `eliminado`, `motivoEliminacion`; al restaurar pasa a `historialPapelera` | `/incidents/...` (`incidents-module/papelera.js`) |
| Documento | `tenantId` pasa a `PAPELERA#<tenant>` y suma `eliminado` | `/tenants/papelera/...` (`tenants-module/papelera.js`) |
| Encuesta | `eliminadaEn`, `eliminadaPor` | `/tenants/papelera/...` |

- El documento cambia de partición para salir de una vez de todos los listados, descargas y cálculos, que consultan por la de la empresa. Lo que deba alcanzar también lo eliminado (retención, exportación, permisos de archivos) tiene que consultar las dos.
- `/tenants/papelera` cuelga del módulo de empresa para no sumar rutas ni funciones al stack (D-16). `papelera` no es un id de empresa: se atiende antes de comparar el tenant de la ruta.
- Nada caduca ni se purga desde la papelera: la conservación y la supresión siguen las reglas de `gobernanza-y-seguridad-de-datos.md`.

## Permisos

Ver y restaurar pide **Ver Mi Empresa** y además el permiso de eliminar ese tipo. Los incidentes piden también ver historial, y un accidente que es o fue grave o fatal, o con DIAT, solo lo elimina o restaura el administrador. Eliminar un caso pide la contraseña de la cuenta.

## Privacidad

- El informe de investigación de un caso eliminado se marca con `casoEliminado` y no se muestra en ninguna parte, tampoco en la papelera.
- De una encuesta eliminada, los resultados van sin nombres y solo para quien la gestiona; los de la ficha de salud no se muestran.
- Los documentos de salud mantienen su resguardo y quedan en la auditoría al verlos.
- Quien eliminó un documento entra en el inventario de datos solo si el documento ya tiene personas: por sí solo no puede fijarle un plazo de conservación a un documento de empresa.

## Límites conocidos

- Un documento restaurado vuelve como estaba: no recibe lo que cambió mientras tanto (representante legal, plantilla, versión corporativa).
- No se restaura un documento de onboarding que la plataforma ya volvió a generar para la misma persona.
- Las solicitudes de firma abiertas sobre un documento eliminado no se listan ni se cuentan; no se cancelan, así que vuelven al restaurarlo.
