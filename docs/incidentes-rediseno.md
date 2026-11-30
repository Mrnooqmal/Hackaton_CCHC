# Rediseño del módulo de incidentes y hallazgos

Decisiones tomadas el 15 de noviembre de 2026. Rama de trabajo: `incidentes-rediseño`.

Origen: el artefacto "Gestión de Casos SST" (propuesta de diseño de octubre de 2026), aterrizado sobre el código real y ajustado por las decisiones de este documento. Donde el artefacto y este documento se contradicen, manda este documento.

## 1. Enfoque

**El caso es el reporte más sus papeles.**

- La plataforma es un repositorio: guarda los documentos de cada caso, muestra cuáles faltan y ayuda a cumplir con el FUF. La empresa tiene sus papeles a mano.
- **Mutual no interviene en la plataforma.** No hay etapa de validación de Mutual, ni estado "devuelto por Mutual", ni registro de sus respuestas.
- **La DIAT es un archivo que se adjunta al caso.** La plataforma no la tramita ni la envía. Lo mismo vale para la DIEP.
- La prioridad es que **reportar un incidente o un hallazgo funcione de punta a punta**.

## 2. Qué se descartó del artefacto

- La etapa "validación de Mutual" y los retornos por observaciones de Mutual.
- El envío de la DIAT o de cualquier documento a Mutual.
- La DIAT como paso del flujo.
- La ficha del caso firmada con PIN: queda como opcional para más adelante.
- El rol "Mutual" del prototipo.

## 3. Flujo

1. **Reportar** el hallazgo o incidente. Cualquier persona, en terreno.
2. **Clasificar.** El prevencionista confirma el tipo y, si es accidente, la gravedad.
3. **Juntar los papeles** que ese tipo de caso exige.
4. **Cerrar** cuando el caso esté clasificado y sus papeles completos, con un comentario de cierre.

El paso de medidas con responsable y plazo del diseño original ya no existe: se reemplazó por el papel "Plan de medidas correctivas" (ver la sección 10).

### Papeles por tipo de caso

| Tipo | Papeles del caso |
|---|---|
| Hallazgo | Reporte con foto y comentario de cierre (responsable y plazo opcionales) |
| Incidente | Informe de investigación, solo si es de alto potencial |
| Accidente | DIAT, informe de investigación, plan de medidas correctivas (documento) |
| Accidente grave o fatal | Lo anterior, más la constancia del aviso a la Inspección del Trabajo y a la SEREMI de Salud |

No existe el tipo "enfermedad profesional": la DIEP se puede subir, pero no se exige.

El avance del caso son los requisitos cumplidos sobre los que aplican a su tipo (en un hallazgo, la foto y el comentario de cierre).

## 4. Arquitectura

- **Sin tabla ni función nueva.** El stack del backend usa 458 de 500 recursos de CloudFormation (D-16). El módulo de incidentes ya recibe todo `/incidents/*` en una sola Lambda con un enrutador interno: una ruta nueva cuesta 0 recursos.
- **El caso vive dentro del incidente**, en la tabla de incidentes. Los incidentes existentes no se migran: lo que falte se deriva al leerlos.
- **Una sola fuente para las reglas** (papeles por tipo, avance, siguiente paso): un módulo en `Backend/lib` con su espejo en `Frontend/src/utils`, como ya hacen `fuf.js` y `prescripciones.js`.
- **Pantallas nuevas en vez de agrandar `Incidents.tsx`**, que ya tiene más de 1.800 líneas.

## 5. Datos

### Reusar lo que la plataforma ya tiene

- **Persona afectada y responsables:** se eligen desde Personas, no se escriben a mano. Del responsable se guarda el `personaId`; la persona afectada se vincula por el HMAC de su RUT. La plataforma no tiene un paso para elegir investigadores.
- **RUT, sexo y días perdidos del afectado:** el incidente ya los guarda. No se piden de nuevo.
- **Medidas correctivas:** se definen en el papel "Plan de medidas correctivas". El campo `medidasCorrectivas` solo queda en los casos anteriores.
- **Papeles del caso:** el repositorio de documentos de la obra muestra cada caso con su avance; los archivos se ven en la página del caso.

### Reglas de datos personales

- **Lo sensible va aparte y cifrado.** La identidad del afectado y cualquier dato de salud se guardan en el elemento `#traza` (`lib/traza-sensible.js`), para que ningún índice los copie.
- **Quién lee qué.** Sin el permiso `incidentes.historial`, cada persona ve solo lo que reportó. Eso se mantiene.
- **La DIAT y la DIEP traen RUT y datos de salud.** Se guardan en el almacenamiento de incidentes, visibles solo para quien tiene permiso de historial, con la descarga auditada.
- **La plataforma no lee ni interpreta los archivos.** Los guarda con su tipo y su fecha.
- **Retención.** Al vencer la retención de un incidente, sus papeles y los campos nuevos se borran o anonimizan con él. Hay que mantener al día el inventario de datos y la exportación para el titular.
- **Logs.** Solo identificadores: nunca el relato ni el RUT.
- **Sin destinatario nuevo.** Como no se envía nada a Mutual, el aviso de privacidad no cambia.

## 6. Huecos encontrados en el código

Salieron de leer el código el 15 de noviembre. La fase 1 debe confirmarlos antes de corregirlos.

1. **Las fotos de un trabajador probablemente se pierden.** `IncidentReportar.tsx` crea el reporte y después adjunta las fotos con `PUT /incidents/{id}`, que exige `incidentes.reportar`. Un trabajador que reporta un hallazgo no tiene ese permiso. La pantalla no revisa la respuesta y muestra "reportado correctamente".
2. **Después de reportar no hay "qué sigue".** La pantalla vuelve al listado.
3. **La DIAT ya se puede guardar, pero ninguna pantalla lo usa.** Existen `POST` y `GET /incidents/{id}/documents` (tipos `diat` y `diep`). Tampoco se usan desde la interfaz las investigaciones, el reporte rápido ni completar el reporte flash.
4. **El enlace de descarga de esos documentos es una URL directa al bucket**, sin firma.
5. **No hay pantalla para crear medidas correctivas.** Solo se cambia su estado desde la obra.

Aparecieron al implementar la fase 1:

6. **El aviso a prevención no salía.** En `incidents.repository.js`, el mensaje de la bandeja y el de SNS leían `incident.trabajador.nombre`, que no existe en el incidente guardado. El error se atrapaba en silencio. Una prueba lo confirmó.
7. **`POST /incidents/upload-evidence` firmaba una subida para la carpeta de cualquier incidente de la empresa.**
8. **El listado no enlazaba al detalle nuevo.**

Corregidos en la fase 1: los huecos 1, 2, 6, 7 y 8. Los huecos 3 y 4 se corrigieron en la fase 2. El hueco 5 dejó de aplicar: las medidas ya no se crean como datos.

Decisión sobre el aviso a prevención: lleva solo el tipo, la obra, la fecha, la gravedad y el enlace al caso. No lleva el nombre ni el RUT del afectado, ni el relato. No se avisa a quien reportó.

Decididos el 15 de noviembre:

9. **El aviso va solo a personas en estado `activo`.** Quien no terminó de enrolarse no lo recibe. Se queda así.
10. **A quién se avisa: el prevencionista siempre, y además quien tenga el permiso.** Recibe el aviso quien tiene el rol prevencionista o el permiso `incidentes.calificar_accidente`, el de quien clasifica el caso (constantes `ROL_AVISO_SIEMPRE` y `PERMISO_AVISO_REPORTE` en `incidents.repository.js`).
    - No recibe el aviso quien tiene el tratamiento bloqueado por una solicitud sobre sus datos.
    - El prevencionista lo recibe aunque su empresa le haya quitado ese permiso (decisión del 22 de noviembre). Antes, quitarle el permiso lo dejaba sin aviso.
    - Con los roles por defecto lo reciben prevencionista, jefe de obra y admin. No lo reciben supervisor ni trabajador.
    - Un rol personalizado con ese permiso lo recibe. Uno con otro nombre (por ejemplo "prevencionista_senior") no cuenta como prevencionista: solo lo recibe si tiene el permiso.
    - El admin lo recibe siempre, aunque la empresa haya editado sus permisos.
    - Si no se pueden leer los roles de la empresa, se usan los permisos por defecto de cada rol.
11. **El reporte rápido guardaba el `personaId` de quien reporta en el campo del nombre del trabajador.** Dejó de aplicar: el reporte rápido se eliminó (ver "Casos borde").

## 7. Fases

1. **Que reportar funcione de punta a punta.**
   - Corregir el adjunto de fotos.
   - Agregar el campo de medidas inmediatas.
   - Al enviar, llevar al detalle del reporte con su estado.
2. **Carpeta del caso.**
   - Detalle con la lista de papeles según el tipo, y cuáles faltan.
   - Subir DIAT, DIEP, informe de investigación y constancias, reutilizando las rutas que ya existen.
   - Descarga con enlace firmado y auditada.
3. **Clasificación y cierre.**
   - Triaje simple: tipo, alto potencial y gravedad.
   - Cierre que exige los papeles completos.
   - La creación de medidas que se planeó acá se reemplazó por el plan de medidas como documento.
4. **Enlace con el FUF y el repositorio.**
   - Los papeles del caso aparecen en el repositorio de la obra.
   - Alimentan la investigación de accidentes (ítem 66). El ítem 60 no cambió (ver "Pendientes que dejó la fase 4").

Cada fase termina con sus pruebas pasando.

## 8. Cómo se trabaja

- Cada entrega se revisa y se verifica antes de integrarse.
- Las pruebas del backend se corren en Linux (WSL) con finales de línea LF: en Windows fallan por CRLF y por las barras de las rutas.
- Esta rama entra a `pruebas` por pull request revisado y no se despliega sola en dev (ver `docs/flujo-de-trabajo.md`).

## 9. Estado

| Fase | Estado |
|---|---|
| 1. Reportar de punta a punta | Implementada y probada en el navegador (23 de noviembre): reportar con fotos, agregar fotos después, aviso a prevención, vista del trabajador |
| 2. Carpeta del caso | Implementada y probada en el navegador contra el S3 de dev (23 de noviembre): subir los cuatro papeles de un accidente, descarga firmada y vista sin acceso para quien no puede leer el caso. Pendiente: las DIAT de 2025 y 2026 con la clave antigua |
| 3. Clasificación y cierre | Implementada y probada en el navegador (23 de noviembre): clasificar un accidente y un hallazgo, cierre bloqueado hasta tener los papeles, cerrar y reabrir. Pendiente: el cierre desde la obra, que exige un PIN real |
| 4. FUF y repositorio | Implementada y probada en el navegador (23 de noviembre): la sección de casos del repositorio. Pendiente: ver el ítem 66 cambiar en el panel del FUF |

### Decisiones de la fase 2 (22 de noviembre)

- Los papeles del caso viven en `incidente.papeles`, una lista que solo crece. Las reglas de qué papel exige cada tipo de caso están en `Backend/lib/casos.js`, con su espejo en `Frontend/src/utils/casos.ts`.
- La subida es en dos pasos: primero se pide la URL y se sube el archivo, y después se confirma. El backend comprueba que el archivo exista antes de registrarlo.
- Sube papeles quien tiene `incidentes.reportar`. Los ve y descarga quien tiene `incidentes.historial`. La descarga es con enlace firmado de 15 minutos, y la de la DIAT y la DIEP queda en la auditoría de datos de salud.
- Ninguna otra respuesta del módulo entrega los papeles: solo la ruta de papeles. Las rutas genéricas de archivos (`/uploads/*`) y la descarga firmada de documentos responden 404 ante la clave de un papel o de una foto del caso. El informe Art. 71 firmado lo entregan solo con `incidentes.historial`.
- La DIEP se puede subir, pero no se exige (no hay tipo "enfermedad profesional").
- Un caso sin papeles requeridos cuenta como 100 %.

Riesgos conocidos de la fase 2, sin resolver:

- Un archivo que se sube y no se confirma queda en el bucket de evidencia, que no permite borrar durante 5 años. Lo mismo pasa con un archivo de más de 15 MB subido por un cliente que mienta sobre el tamaño. Una alternativa es subir primero al bucket de trabajo y copiar al de evidencia al confirmar.
- El nombre del archivo se guarda en claro en el incidente y puede traer el nombre de una persona. Se borra al anonimizar, pero no está cifrado.

### Decisiones de la fase 3 (22 de noviembre)

- **Alto potencial:** se decide con las dos preguntas de la guía de Mutual: ¿pudo causar un daño mayor o la muerte? y ¿generó un gran susto en los testigos? Basta un sí.
- **Plazos internos:** no se imponen. El hallazgo lleva el plazo que define quien lo asigna.
- **Siguiente paso:** clasificar → papeles → cerrar (desde el 23 de noviembre ya no hay paso de medidas). Lo calcula `siguientePaso` en `lib/casos.js`. El detalle del reporte dice a quién le toca.
- **Clasificar y cerrar** exigen `incidentes.calificar_accidente`. Las medidas ya no se crean como datos: ver "Medidas como documento" más abajo.
- **Cerrar** exige el caso clasificado, los papeles completos (en accidentes, incluido el plan de medidas correctivas) y el comentario de cierre. Cerrar un hallazgo desde la gobernanza exige el mismo permiso (`incidentes.calificar_accidente`), pasa por la misma función de cierre y evalúa los mismos pendientes. Editar el responsable, el plazo o pasar a "en proceso" sigue con `incidentes.reportar`.
- **Un caso cerrado no acepta cambios**, salvo terminar sus medidas y agregar papeles. Los papeles se pueden subir a un caso cerrado para completar su respaldo documental sin reabrirlo (por ejemplo, el informe de un accidente antiguo).
- **Reabrir** existe, con motivo obligatorio.
- **Sin estados nuevos:** se siguen usando `reportado | en_investigacion | cerrado` y `abierto | en_proceso | cerrado`.

Los tres pendientes chicos que dejó la fase 3 se corrigieron en la fase 4: `calificar-accidente` actualiza la clasificación guardada, `PUT /incidents/{id}` rechaza `evidencias`, y los plazos se comparan con la fecha de Chile.

### Decisiones de la fase 4 (22 de noviembre)

- **Ítem 66 del FUF (investigación de accidentes):** además del procedimiento, mira los accidentes de la obra. Si alguno no tiene informe de investigación en su caso, el ítem queda Parcial y dice cuántos faltan. Si no se pudieron leer los casos, también queda Parcial: un fallo de lectura no puede salir en verde. La completitud se calcula en el backend (módulo de estructura), que recibe un resumen de los casos sin datos personales.
- **Repositorio de la obra:** mostraba una sección con los casos y un enlace a cada uno. La reemplazó la carpeta "Incidentes y hallazgos" (ver más abajo). Solo con `incidentes.historial`.
- **`GET /incidents/casos-resumen?obraId=`** exige `incidentes.historial`. No trae nombres, RUT, relato, papeles ni nombres de archivo. Para ordenar y marcar trae además `hora`, `createdAt` y `anonimizadoEl`.

Pendientes que dejó la fase 4, por decidir:

- **Ítem 60:** un ítem 66 Parcial no lo mueve, porque el 60 solo cuenta como faltantes los requisitos Pendiente o Vencido. Si se quiere que los casos incompletos pesen en el registro documental, habría que cambiar `evaluarItem60`, por ejemplo contando los accidentes sin DIAT o sin informe.
- **Ítem 66:** cuenta solo accidentes, no los incidentes de alto potencial. Los accidentes anteriores al rediseño, sin informe subido, figuran como faltantes.
- **Detalle del ítem 66:** el panel de completitud lo ve cualquiera con sesión, así que el número de accidentes sin informe de una obra queda a la vista de quien abre el panel.
- `DocumentsRepository.tsx` quedó con 5 `eslint-disable` sobre `any` que ya existían.

### Revisión independiente y correcciones (22 de noviembre)

Un revisor independiente encontró 17 hallazgos en la rama, y se corrigieron todos. Los que cambian reglas:

- **Fotos:** el cierre de un hallazgo sigue exigiendo una foto, y ahora se pueden agregar desde el detalle del caso (quien reportó y quien gestiona), mientras no esté cerrado. Antes, un hallazgo sin foto no se podía cerrar nunca.
- **Tipo y clasificación:** `PUT /incidents/{id}` ya no los cambia. Se cambian solo con la clasificación (`PUT /incidents/{id}/triaje`).
- **Responsable de un hallazgo:** tiene que ser una persona activa con `incidentes.historial`, para que pueda abrir el caso. El selector solo ofrece a esas personas (`GET /personas?conPermiso=incidentes.historial`). Con `conPermiso` la respuesta es siempre el listado mínimo (identificador, nombre y cargo), aunque quien pide tenga `personas.ver` o vigilancia de salud. Quien tiene el tratamiento bloqueado no puede quedar como responsable.
- **Responsable y plazo** se validan igual en todas las rutas: persona activa de la empresa, nombre leído de su ficha y plazo con fecha real.
- **Al crear un reporte** se ignoran las fotos, las medidas correctivas y la gobernanza que mande el cliente. En un hallazgo la gobernanza la arma el servidor con el responsable y el plazo ya validados.
- **Reabrir un hallazgo** borra su comentario de cierre; el anterior queda en el historial de reaperturas.
- **Subida de fotos:** exige el caso y solo acepta imágenes (jpeg, png, webp, heic, heif).
- **Papeles del contrato anterior** (`documentos.diat` y `documentos.diep`) se leen como papeles válidos, sin migrar datos.
- **Anonimización:** alcanza todos los campos nuevos del caso. Una prueba compara lo que se escribe con el inventario.
- **Concurrencia y lecturas:** todas las escrituras del caso usan bloqueo optimista, la lectura de casos pagina en un solo lugar y las rutas de gestión ya no descifran la traza.

Encontrado en esa revisión:

- `PUT /incidents/{id}/flash-completar` no funcionaba. Se corrigió después (ver "Casos borde").
- El reporte rápido por QR no exigía permiso para crear un accidente. Se eliminó (ver más abajo).
- Sin corregir: el responsable de un hallazgo no recibe aviso.
- `afectadoRutHmac` se conserva al anonimizar, porque es el vínculo que usa la retención.

### Casos borde (22 de noviembre)

Una segunda revisión independiente buscó casos borde y encontró 14; se corrigieron todos. Los que cambian reglas:

- **La clasificación de un reporte se deriva siempre de su tipo.** Una clasificación que no coincide con el tipo se rechaza, y el tipo y la gravedad se validan contra sus listas.
- **El reporte rápido por QR (`POST /incidents/quick-report`) se eliminó.** Ninguna pantalla lo usaba. El inventario sigue descartando el valor `QR-Publico` de `reportadoPor`, por los casos antiguos que lo traigan.
- **Al crear un reporte,** la fecha y la hora se guardan en hora de Chile.
- **Completar un reporte flash** ahora funciona: lee la traza, valida la gravedad y no la cambia si el caso ya está clasificado (para eso está la clasificación).
- **`PUT /incidents/{id}` ya no cambia el estado.** El estado cambia solo al clasificar, cerrar o reabrir.
- **Las rutas antiguas** (editar, calificar accidente, gobernanza, flash, estado de medida, investigación, marcar visto) exigen poder leer el caso, igual que las nuevas. Escriben con bloqueo optimista, salvo marcar visto, que no toca `updatedAt`.
- **Papeles de 2026 con el formato de clave anterior** (`{incidentId}/documents/…`) se leen como papeles válidos, se descargan del bucket de evidencia y entran en la retención.
- **Ítem 66:** un accidente cuenta como investigado si tiene el informe de investigación o una investigación registrada con el flujo anterior. Solo cuentan los accidentes reales, y se mira la historia completa de la obra. El cierre de un accidente sigue exigiendo el informe como papel.
- **Medidas antiguas sin número** se numeran al leerlas. Su texto y su plazo ya no se editan; solo cambia su estado.
- **Si confirmar un papel da conflicto,** se reintenta con el mismo archivo, sin volver a subirlo.

Sin verificar: si las DIAT de 2025 y 2026 siguen en el bucket de evidencia actual o quedaron en el bucket del stack anterior.

### Correcciones tras las pruebas con backend local (26 de noviembre)

Registradas como D-43 en `docs/gobernanza-y-seguridad-de-datos.md`.

- Un papel se anula con motivo, solo en un caso abierto. No se borra; deja de contar. No se anulan el informe firmado ni los papeles del contrato anterior.
- El informe Art. 71 firmado desde la obra se ve y se descarga entre los papeles del caso.
- Un PIN incorrecto al cerrar desde la obra responde 400 y no 500.
- El responsable de un hallazgo tiene que tener `incidentes.historial`.
- Si el caso cambia mientras se firma el informe desde la obra, se relee, se vuelve a validar y se reintenta solo el enlace y cierre con el mismo informe (hasta tres intentos). Si ya no se puede cerrar, responde 409 o 400 según el motivo, y el informe firmado queda en el repositorio sin vincular. El informe refleja el caso tal como estaba al firmar.
- La lista de investigaciones pendientes de la obra dice si el plan de medidas está subido. Los indicadores de `RegistroService` no cambian.
- El registro AT/EP responde igual que el cierre ante un PIN incorrecto y ante una persona que no puede firmar (400, 403 o 409 en vez de 500).
- Tras una revisión independiente: 503 si no se pueden leer los roles, el informe no se entrega en un caso anonimizado, los anulados no ocupan cupo y la lista avisa si no pudo consultar el informe.
- Anterior al rediseño: si falla la escritura del informe en S3, `RegistroService.generarInformeInvestigacion` sigue. Desde la segunda tanda del 29 de noviembre el caso ya no se cierra (ver abajo).

### Correcciones de privacidad y acceso (29 de noviembre)

- **Anonimización:** sigue borrando `gobernanza`, `papeles` e `investigaciones`. Antes deja dos marcadores sin datos personales: `estado = 'cerrado'` si el caso estaba cerrado y `teniaInforme`. Sin ellos, un hallazgo cerrado volvía a verse abierto y el ítem 66 perdía el informe. Un caso con `anonimizadoEl` no admite escrituras ni lista papeles pendientes. Los lotes de supresión propuestos antes del cambio quedan desactualizados y hay que proponerlos de nuevo. Los casos ya anonimizados no recuperan los marcadores.
- **Fotos:** al adjuntar se comprueba en S3 que existan, que sean imagen y que pesen hasta 15 MB. El bucket de evidencia no da `ListBucket`, así que un 403 se trata como archivo ausente.
- **Afectado:** `PUT /incidents/{id}/triaje` acepta `afectadoPersonaId` en accidentes, porque el formulario no ofrece «accidente» y no había dónde registrarlo. Se escribe donde lo hace la creación y queda en la auditoría. El selector pide `GET /personas?minimo=1` (identificador, nombre y cargo; sin bloqueadas). Sin `incidentes.historial`, el listado y el detalle no entregan al afectado, porque quien reportó un hallazgo reclasificado no tiene por qué saber quién es.
- **Claves de otra empresa:** crear o versionar un documento rechaza una clave `tenants/` ajena, y una `general/` que ningún documento propio referencie. Las rutas de descarga tampoco entregan una clave ajena ya guardada. Las plantillas con clave ajena se ignoran. La clave del logo la escribe solo el servidor (el cliente solo puede borrarla).
- **Confirmar una subida:** `POST /uploads/confirm` entregaba un enlace de descarga de cualquier clave de la propia empresa, incluidos los archivos de salud ajenos. Ahora aplica el mismo control que la descarga (permiso, huella y auditoría). Lo recién subido, todavía sin documento, se confirma igual.
- **Pendiente:** «Descargar» y el visor de la obra piden el PDF con anexo de firmas, que falla con el informe Art. 71 porque es HTML. Viene de antes.

### Segunda tanda del 29 de noviembre

- **Plazo de retención:** lo fijan solo el afectado, quien generó el reporte, el responsable del hallazgo y los responsables de medidas antiguas, como antes del rediseño (`personasDePlazo`). Quien clasificó, cerró, reabrió, verificó o subió papeles sigue en la exportación al titular y en el informe de brecha (`personasDe`), pero no alarga el plazo: un prevencionista vigente dejaba el caso sin anonimizar. La retención legal, en cambio, se revisa sobre todas las personas de `personasDe`: si alguna la tiene, el caso y sus archivos se conservan sin fecha y quedan en `conservados` como `retencion_legal`. Las personas del lote, y los titulares que se auditan al ejecutarlo, siguen siendo las que fijan el plazo.
- **Cierre desde la obra:** sin archivo del informe responde 502 y no cierra ni enlaza. El documento y la firma ya quedaron escritos y no se deshacen. Un hallazgo se rechaza antes de firmar. El botón solo aparece con `incidentes.calificar_accidente`.
- **Consulta de documentos en `/uploads`:** lee todas las páginas. Si falla, responde 503 en todas las rutas, incluido el borrado: sin la lista no se sabe si un archivo es de salud o respalda un documento.
- **Claves fuera de `tenants/{empresa}/`:** solo se admiten si un documento propio ya las referencia, también en las plantillas. Las formas antiguas no dicen de qué empresa son.
- **Lotes:** una clave antigua `{incidente}/documents/…` se borra solo si ese incidente está en el lote, porque el borrado salta la retención.
- **Sin `incidentes.historial`:** el detalle y el listado tampoco entregan `reporteFlash.afectados` ni `investigaciones`.
- **Huella de los papeles:** se comprueba al pedir el enlace. Los que no la tienen registrada se entregan.

### Decisiones de implementación

El código va sin comentarios, así que las razones que no se ven en él quedan acá.

**Escrituras y datos antiguos**

- El bloqueo optimista compara `updatedAt`; un elemento sin ese campo usa `attribute_not_exists`.
- Completar un reporte flash escribe primero el elemento (que lleva el bloqueo) y después la traza: quien pierde la carrera no toca la traza.
- Cada ruta lee el elemento sin descifrar la traza; la traza y los enlaces de fotos solo se piden al entregar la ficha.
- `viewedBy` puede venir como lista, como conjunto o faltar; siempre sale como lista.
- La numeración de medidas antiguas parte del mayor número existente y sigue el orden de la lista, para que dé siempre lo mismo.
- Los textos se cortan por caracteres completos, para no partir un emoji.
- Las fechas "de hoy" son las de Chile (Lambda corre en UTC). Un plazo ya vencido se acepta: un hallazgo se puede registrar tarde.
- Un responsable que ya estaba asignado no se vuelve a validar al guardar.

**Evidencia y archivos**

- Subir una foto exige el incidente y solo acepta imágenes: lo que se firma va a un bucket que no deja borrar durante 5 años.
- Una clave de foto solo se adjunta si es de la empresa y del incidente: la ficha firma todo lo que esté en la lista.
- Si el registro de un papel o de fotos falla después de subir, se reintenta con la misma clave, para no dejar archivos huérfanos.
- El papel se descarga con un nombre neutro porque el original suele traer el de una persona y la URL queda en historiales y registros.
- El enlace de un papel se pide al hacer clic: pedirlo es lo que queda auditado.
- Cerrar desde la obra evalúa las reglas antes de firmar, porque el informe firmado no se puede deshacer. Sin comentario del cliente, usa uno fijo.

**Aviso, FUF y gobernanza de datos**

- El aviso nunca hace fallar la creación; escribe en la bandeja con paralelismo acotado y el asunto de SNS es ASCII.
- Si no se pueden leer los casos, el FUF recibe `null` y no una lista vacía.
- La lectura de casos está fuera del repositorio para que el panel del FUF no tenga que construirlo.
- `reportadoPor` guardaba un nombre antes del 15 de septiembre de 2026: la retención lo cuenta como persona solo si tiene forma de id o el caso es posterior.
- Las DIAT y DIEP del contrato anterior entran en la retención solo si la clave es de ese incidente.
- La exportación para el titular usa todas las personas que aparecen en el caso; los días perdidos salen solo si el titular es el afectado.

**Pantallas**

- Las fechas `AAAA-MM-DD` se arman como fecha local: leídas como UTC, en Chile muestran el día anterior.
- El plazo no lleva `min`: impedía reclasificar un hallazgo con el plazo vencido.
- Un tipo o una gravedad que ya no están entre las opciones parten vacíos, para obligar a elegir.
- Un 409 llega con el código `CONFLICTO`, para reintentar sin leer el texto del error.
- El visor de fotos escucha Escape en captura y va por encima del modal, para no cerrar los dos.
- El PIN usa `autocomplete="one-time-code"`: Chrome ignora `off` y rellenaba la contraseña guardada.
- El PIN actual se comprueba en su propio paso al cambiarlo, y ese intento cuenta para el límite.

### Orden de los casos, cierre de hallazgos y aviso desde la obra

- **Orden:** en el listado de gestión y en «Mis reportes» lo que sigue sin cerrar va arriba y lo cerrado o anonimizado abajo, para que lo pendiente no quede enterrado; dentro de cada grupo, por fecha y hora del evento, de lo más reciente a lo más antiguo. Se ordena en la pantalla (`ordenarCasos`, en `utils/incidentes.ts`), porque el listado llega completo, sin paginar.
- **Responsable y plazo de un hallazgo:** son opcionales, como ya decían los formularios. No se exigen para cerrar ni cuentan en el avance; si se indican, se validan igual que antes. El cierre sigue pidiendo foto y comentario.
- **Cerrar desde la obra:** el aviso ya no muestra token ni hash, que no le sirven a quien cierra; ambos se siguen guardando con el informe.

### Carpeta de incidentes y hallazgos en el Repositorio

- **Para qué:** reunir en un lugar los documentos de todos los casos de la obra, sin entrar caso por caso.
- **Carga al desplegar:** al entrar se pide solo el resumen. Los documentos de un caso se piden al abrirlo, para no hacer una petición por caso ni firmar enlaces que nadie va a usar.
- **Fotos:** llegan en `GET /incidents/{id}/documents` como enlaces firmados y nada más. Pedir la ficha completa habría traído al Repositorio el nombre, el RUT y el relato, que ahí no se muestran.
- **Rutas:** los papeles y el informe se bajan por el enlace del módulo, así que la huella y la auditoría de salud son las mismas que en la página del caso. No se usan las rutas genéricas de archivos.
- **Solo lectura:** subir y anular siguen en la página del caso, donde están el avance y las reglas.
- **Buscador y contador:** la carpeta cuenta casos, no documentos, y el buscador mira tipo, gravedad, estado y fecha: contar o buscar archivos exigiría pedir todos los casos o poner nombres en el resumen.
- **Aparece sin casos:** así se distingue "no hay casos" de "no tienes acceso" y se ve el error si el resumen falla.

## 10. Pendientes de decisión

- **Medidas como documento (implementado el 23 de noviembre):** las medidas correctivas ya no se guardan como datos (texto, responsable, plazo y estado). Se definen subiendo el papel "Plan de medidas correctivas" (`plan_medidas`) al caso.
    - Se exige solo en accidentes, en lugar de "Al menos una medida correctiva". En hallazgos e incidentes es un respaldo opcional.
    - Se eliminaron crear y editar medidas, el aviso al responsable y la sección Medidas. El flujo queda clasificar → papeles → cerrar.
    - Las medidas guardadas antes se ven de solo lectura en el caso ("Medidas registradas antes"), y un accidente que las tiene cuenta como cumplido.
    - **Por coordinar con Adrean:** la fase ACTUAR de la obra (`GET /obras/{id}/medidas-correctivas` y el cambio de estado de una medida) y los indicadores de `RegistroService` (medidas implementadas, verificadas y vencidas) siguen leyendo `medidasCorrectivas`, así que solo muestran las medidas antiguas y los casos nuevos no suman. Hay que decidir si pasan a basarse en el plan de medidas o se dejan así.

- Plazos internos para clasificar e investigar y criterio de alto potencial: decididos en la fase 3 (no se imponen plazos; dos preguntas de la guía de Mutual).
- Indicadores por sexo: tocan `RegistroService`, compartido con los ítems 46 y 47. Acordarlo antes de cambiarlo.

## 11. Para retomar (estado al 29 de noviembre)

**Carpeta del Repositorio.** Se despliegan juntos backend y frontend: con un backend anterior, la carpeta no muestra las fotos ni marca los anonimizados. El informe firmado desde la obra sigue apareciendo además en "Documentos de obra", con las acciones genéricas de documentos.

**Dónde va.** El pull request #10 hacia `pruebas` lleva las correcciones de D-43 y las de privacidad y acceso. Pruebas del 29 de noviembre sobre el árbol de trabajo: backend 1852, con 1843 aprobadas y 9 que fallan por el entorno Windows (barras de las rutas, Python y el script de despliegue), corridas en una copia con finales de línea LF; frontend 110 de 110; `npm run build` sin errores; Playwright completo, 93 de 93, con Microsoft Edge y una configuración temporal, porque en este equipo no está Chromium y la configuración del repositorio usa la sintaxis de variables de bash. La prueba de la carpeta fallaba a veces porque volvía a navegar antes de que terminara la descarga; ahora la espera. Las correcciones de la última revisión, la de `/uploads/confirm`, la de retención legal y la del registro de plantillas descartadas se probaron solo con pruebas automáticas, no contra dev.

**Pendiente.**
- Aprobación de otra persona.
- Descripción del pull request: revisar que mencione D-43 y adjuntar capturas.
- Integrar lo que `pruebas` haya avanzado antes de mezclar.
- Base de conocimiento (`okf/`, rama `docs/okf`): agregar D-43 y la anulación de papeles cuando esa rama tenga estos documentos.
- Coordinar con Adrean la fase ACTUAR y los indicadores de `RegistroService`.
- Al sincronizar plantillas, un fallo al leer en S3 la huella del archivo nuevo todavía corta toda la sincronización.
- Si dos documentos referencian el mismo archivo y solo uno es de salud, `/uploads` aplica el resguardo según cuál aparezca primero. Es anterior al rediseño.
- Un documento guardado antes con una clave antigua ajena sigue contando como referencia propia: revisar los datos.
- Editar, gobernanza e investigaciones devuelven el incidente completo a quien puede gestionar sin `incidentes.historial`.
- Sin verificar: las DIAT de 2025 y 2026 con la clave antigua (en dev no hay ninguna), el modo sin señal y el tema oscuro.

**Por decidir.**
- Si falla la escritura del informe en S3, queda en el repositorio un informe firmado sin archivo. Evitarlo toca `RegistroService`.
- Para que un trabajador sea responsable de un hallazgo hay que darle `incidentes.historial`, que abre también las DIAT y DIEP de toda la empresa. Confirmar que es lo que se quiere.
- El lote de retención nombra como personas afectadas, y audita como titulares, solo a quienes fijan el plazo, aunque al anonimizar un caso también se borran los datos de quienes lo gestionaron.
- El lote de una solicitud de supresión no revisa la retención legal de la persona.

**Levantar el entorno en otro computador.**
1. `git switch incidentes-rediseño` y `npm ci` en `Backend/` y en `Frontend/`.
2. Pruebas: `npm test` en las dos carpetas y `npm run build` en `Frontend/`.
3. Playwright: `VITE_API_URL=http://localhost:3001 npm run test:e2e` en `Frontend/` (antes, una vez, `./node_modules/.bin/playwright install chromium`).
4. Backend local contra dev, con credenciales de AWS de la cuenta del proyecto. El servidor se sacó del repositorio a propósito y no debe volver a él: recupéralo fuera de la carpeta con `git show b42d520^:Backend/scripts/servidor-local.js > ../servidor-local.js`, cambia en esa copia `RAIZ` por la ruta absoluta de `Backend/` y córrela con `node`. Escucha en el puerto 3001.
5. Frontend contra ese backend: `VITE_API_URL=http://localhost:3001 npm run dev` en `Frontend/`.
6. Pruebas manuales: cuentas de prevencionista, trabajador y supervisor en la «Obra QA Providencia» de dev. Los usuarios, contraseñas y PIN no van en el repositorio.

Cada página tarda unos segundos porque cada llamada va a AWS, y el primer ingreso puede dar 504 por el arranque en frío: se repite.
