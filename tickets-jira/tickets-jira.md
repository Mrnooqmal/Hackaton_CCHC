# Tickets para Jira

## 1. Permitir registrar la fecha histórica de una obra
**Tipo:** Historia · **Prioridad:** Alta · **Etiqueta:** Obras

**Necesidad**
Como administrador quiero cambiar la fecha de la obra para cargar información histórica.

**Situación actual**
El campo "Registrada" del resumen muestra la fecha en que se creó la obra en el sistema (createdAt) y no se edita.

**Criterios de aceptación**
* Se puede ingresar y editar una fecha de inicio de la obra.
* El resumen muestra esa fecha; la de creación en el sistema se conserva para auditoría.
* Se pueden cargar registros con fecha anterior a la creación de la obra en el sistema.

**Por definir**
Qué información histórica se va a cargar (documentos, actividades, incidentes) y si cada una necesita su propia fecha.

## 2. Eliminar el incidente creado en una demostración
**Tipo:** Tarea · **Prioridad:** Alta · **Etiqueta:** Incidentes

**Necesidad**
Quitar de la obra el incidente grave del 3 dic 2026, 15:48, creado al demostrar la funcionalidad.

**Situación actual**
No existe opción para eliminar incidentes; el caso está cerrado.

**Criterios de aceptación**
* El incidente no aparece en el repositorio, en los listados ni en los indicadores de la obra.
* Queda constancia de quién lo eliminó, cuándo y por qué.

**Por definir**
Si basta con borrarlo una vez en la base de datos o si se necesita una función "Anular incidente" con motivo (recomendado: anular).

## 3. Borrar lo cargado en Investigación de accidentes (Art. 71)
**Tipo:** Tarea · **Prioridad:** Alta · **Etiqueta:** Documentos

**Necesidad**
Quitar el procedimiento cargado por error o de prueba en "Investigación de accidentes y enfermedades profesionales".

**Situación actual**
La fila solo ofrece "Ver" y "Publicar nueva versión". El sistema no permite eliminar un documento que ya tiene firmas.

**Criterios de aceptación**
* El requisito vuelve a quedar como pendiente.
* Queda constancia de quién lo quitó y cuándo.

**Por definir**
Si el documento tiene firmas y si en adelante se quiere un botón para quitar una carga equivocada sin firmas.

## 4. Aceptar más formatos de Excel al subir documentos
**Tipo:** Error · **Prioridad:** Alta · **Etiqueta:** Documentos

**Necesidad**
Algunos archivos de Excel no se pueden subir.

**Situación actual**
Se aceptan .xls y .xlsx, pero no .xlsm, .xlsb, .csv ni .ods. La carga masiva de personas solo acepta .xlsx. No todas las pantallas de carga admiten Excel.

**Criterios de aceptación**
* Los formatos acordados se suben desde las pantallas de documentos.
* Un formato no admitido muestra un mensaje que dice cuáles sí se aceptan.

**Por definir**
Pedir el archivo que falló y en qué pantalla. Decidir si se admiten archivos con macros (.xlsm).

## 5. Ver y definir las relaciones de jefatura entre roles
**Tipo:** Historia · **Prioridad:** Media · **Etiqueta:** Personas

**Necesidad**
Como administrador quiero ver quién depende de quién, porque no toda jefatura es de supervisor a trabajador.

**Situación actual**
La asignación a una obra guarda un supervisor y, para supervisores, un prevencionista a cargo.

**Criterios de aceptación**
* Se puede definir la jefatura de una persona aunque no sea supervisor-trabajador.
* Hay una vista de las relaciones de la obra (organigrama o lista jerárquica).

**Por definir**
Qué jefaturas existen realmente y qué permisos o avisos dependen de ellas.

## 6. Configurar qué notificaciones recibe cada persona o rol
**Tipo:** Historia · **Prioridad:** Media · **Etiqueta:** Notificaciones

**Necesidad**
Como administrador quiero asignar a quién le llega cada tipo de alerta.

**Situación actual**
Los destinatarios los define el sistema; no hay una pantalla para configurarlos.

**Criterios de aceptación**
* Existe un listado de los tipos de alerta.
* Por cada tipo se eligen roles o personas destinatarias, por empresa u obra.
* Las alertas se envían según esa configuración.

**Por definir**
Lista de alertas configurables, canales (correo, bandeja) y cuáles son obligatorias por norma.

## 7. Crear nuevas cuadrillas o grupos de trabajo
**Tipo:** Historia · **Prioridad:** Media · **Etiqueta:** Personas

**Necesidad**
Como jefe de obra quiero crear cuadrillas o grupos de trabajo propios.

**Situación actual**
La cuadrilla se forma a partir de un supervisor; no se crea como grupo independiente.

**Criterios de aceptación**
* Se puede crear, renombrar y eliminar un grupo dentro de una obra.
* Se agregan y quitan personas, y se puede indicar quién lo lidera.
* El grupo se puede elegir al convocar una actividad.

**Por definir**
Si una persona puede estar en más de un grupo y si todo grupo debe tener líder.

## 8. Crear actividades individuales
**Tipo:** Historia · **Prioridad:** Media · **Etiqueta:** Actividades

**Necesidad**
Como responsable quiero registrar actividades de una sola persona, por ejemplo la inspección de instrumentos.

**Situación actual**
Las actividades están pensadas con relator y asistentes que firman.

**Criterios de aceptación**
* Se puede crear una actividad con un único responsable y sin asistentes.
* Se cierra con la firma de quien la realizó y permite adjuntar evidencia.
* Queda en el registro de actividades de la obra.

**Por definir**
Tipos de actividad individual. Relacionado con el checklist de inspecciones.

## 9. Editar una actividad antes de cerrar su registro
**Tipo:** Historia · **Prioridad:** Alta · **Etiqueta:** Actividades

**Necesidad**
Como responsable quiero corregir una actividad si me equivoqué al crearla.

**Situación actual**
El servidor ya permite editar título, fecha, horas, ubicación y asistentes mientras no haya firmas, pero la pantalla solo deja completar planificación y permisos de trabajo.

**Criterios de aceptación**
* Hay un botón "Editar" en las actividades sin firmas.
* Con firmas, solo se corrige la descripción y se explica por qué.
* Una actividad cerrada no cambia de estado.

**Por definir**
Qué hacer si el error se detecta cuando ya hay firmas (anular y crear de nuevo).

## 10. Agregar checklists de inspección en Encuestas
**Tipo:** Historia · **Prioridad:** Media · **Etiqueta:** Actividades

**Necesidad**
Como prevencionista quiero hacer inspecciones con checklist.

**Situación actual**
Las encuestas admiten selección múltiple, escala y pregunta abierta.

**Criterios de aceptación**
* Se puede crear una plantilla de checklist con ítems cumple / no cumple / no aplica.
* Cada ítem admite observación y foto.
* El resultado queda guardado con fecha y responsable.

**Por definir**
Conseguir los checklists que usan hoy y si un "no cumple" debe generar un hallazgo.

## 11. Permitir rechazar un hallazgo
**Tipo:** Historia · **Prioridad:** Media · **Etiqueta:** Incidentes

**Necesidad**
Como quien clasifica quiero rechazar un hallazgo que no corresponde.

**Situación actual**
No existe un estado de rechazo.

**Criterios de aceptación**
* Se puede rechazar indicando un motivo obligatorio.
* El hallazgo queda visible como rechazado y no cuenta en los indicadores.
* Quien lo reportó recibe aviso.

**Por definir**
Qué roles pueden rechazar y si se puede revertir.

## 12. Repositorio histórico por persona
**Tipo:** Historia · **Prioridad:** Media · **Etiqueta:** Personas

**Necesidad**
Como administrador quiero ver en un solo lugar todos los documentos de una persona, actuales e históricos.

**Situación actual**
La ficha muestra obras anteriores y firmas. La pestaña "Personal" del Repositorio solo muestra los documentos de quien inició sesión.

**Criterios de aceptación**
* Desde la ficha se ven documentos, firmas, capacitaciones y entregas de EPP de la persona.
* Se puede filtrar por obra, cargo y fecha.
* Sigue disponible después de desvincularla y se puede descargar.

**Por definir**
Quién puede verlo y qué pasa con los datos de salud.

## 13. Registrar y mostrar los cambios de rol y de cargo
**Tipo:** Historia · **Prioridad:** Media · **Etiqueta:** Personas

**Necesidad**
Como administrador quiero ver cuándo cambió el rol o cargo de una persona y qué firmó en cada período.

**Situación actual**
Solo se guarda historial al sacar a la persona de una obra. Si se cambia el cargo, se reemplaza sin dejar registro.

**Criterios de aceptación**
* Cada cambio de rol o cargo guarda fecha, valor anterior, valor nuevo y quién lo hizo.
* La ficha muestra una línea de tiempo.
* Los documentos firmados se pueden ver según el cargo vigente al firmar.

**Por definir**
No hay historial de los cambios hechos antes de esta mejora.

## 14. Cambiar la etiqueta "Código EBCO" en los ítems de cargo
**Tipo:** Tarea · **Prioridad:** Baja · **Etiqueta:** Cargos

**Necesidad**
Al agregar un ítem a un cargo, el campo no debe llamarse "Código EBCO".

**Situación actual**
La etiqueta aparece al editar ítems; "EBCO" también está en los textos para restaurar el catálogo y en el manual.

**Criterios de aceptación**
* El campo tiene un nombre genérico (propuesta: "Código interno").
* No queda "EBCO" en textos visibles ni en el manual.
* Los códigos ya ingresados se conservan.

**Por definir**
Nombre definitivo del campo.

## 15. Clasificar las obras por tipo: obra, faena o centro de trabajo
**Tipo:** Historia · **Prioridad:** Media · **Etiqueta:** Obras

**Necesidad**
Como administrador quiero clasificar cada registro como obra, faena o centro de trabajo.

**Situación actual**
Todos se registran como obra.

**Criterios de aceptación**
* Se elige el tipo al crear y se puede editar.
* El tipo se muestra en el listado y permite filtrar.
* Las obras existentes quedan como "Obra".

**Por definir**
Si el tipo cambia los requisitos DS 44 o la dotación, o es solo una etiqueta.

## 16. Cargar por Excel los requisitos de un cargo
**Tipo:** Historia · **Prioridad:** Media · **Etiqueta:** Cargos

**Necesidad**
Como administrador quiero cargar de una vez los requisitos de un cargo (EPP, documentos, etc.).

**Situación actual**
Los ítems de un cargo se agregan uno por uno.

**Criterios de aceptación**
* Se descarga una plantilla Excel.
* Antes de guardar se ve una vista previa con errores por fila.
* La carga no duplica ítems existentes.

**Por definir**
Conseguir un Excel de ejemplo y definir si la carga reemplaza o agrega.

## 17. Mejorar la ficha de salud y vincular varios exámenes
**Tipo:** Historia · **Prioridad:** Media · **Etiqueta:** Salud

**Necesidad**
Como encargado de salud quiero asociar distintos exámenes a la ficha de una persona.

**Situación actual**
La vigilancia de salud guarda protocolos como texto, una sola fecha de último examen, aptitud y restricciones.

**Criterios de aceptación**
* Se agregan varios exámenes, cada uno con tipo, fecha, vencimiento, resultado y archivo.
* Se avisa antes de que venza un examen.
* Solo acceden los roles autorizados y cada acceso queda registrado.

**Por definir**
Lista de exámenes y quién puede verlos (son datos sensibles).

## 18. Permitir que una persona tenga roles distintos en cada obra
**Tipo:** Historia · **Prioridad:** Media · **Etiqueta:** Personas

**Necesidad**
Como administrador quiero que una persona cumpla papeles distintos según la obra.

**Situación actual**
El cargo se define por obra, pero el rol (y sus permisos) es uno solo para toda la empresa.

**Criterios de aceptación**
* El rol se puede asignar por obra.
* Los permisos y lo que ve cambian según la obra seleccionada.
* Las asignaciones actuales conservan su rol.

**Por definir**
Requiere análisis técnico previo: afecta permisos en todo el sistema.

## 19. Conservar la trazabilidad al salir una persona de una obra
**Tipo:** Historia · **Prioridad:** Alta · **Etiqueta:** Personas

**Necesidad**
Ante una fiscalización quiero ver el movimiento de un trabajador y sus documentos mientras estuvo en la obra.

**Situación actual**
Al salir se guarda la asignación con ingreso, egreso y motivo, y la ficha la muestra en "Obras anteriores".

**Criterios de aceptación**
* Desde la obra se listan las personas que pasaron por ella, con fechas y motivo de salida.
* Se ven los documentos y firmas de cada una durante ese período.
* Se puede exportar para una fiscalización.
* Revisar que ningún vínculo se pierda al salir o reingresar.

**Por definir**
Formato que pide el fiscalizador.
