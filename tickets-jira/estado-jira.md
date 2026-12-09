# Estado de tickets al 8 de diciembre

**Listo** = probado en dev, pasa a producción en el próximo despliegue. **En revisión** = hecho, falta revisarlo y probarlo en dev.

## Parte 1: tickets que ya estaban

| N.º | Ticket | Estado | Nota |
|---|---|---|---|
| 1 | Fecha histórica de una obra | En revisión | Fecha de inicio obligatoria al crear y editable. Las obras existentes quedan "Sin registrar". Falta confirmar si además se necesita cargar registros antiguos. |
| 2 | Eliminar el incidente de la demostración (Jira 28) | En revisión | El equipo informa que se reclasifica como hallazgo y queda cerrado. Hay otra solución distinta en la rama `feat/jira-28-anular-incidente` (anular). Falta decidir cuál queda. |
| 11 | Rechazar un hallazgo | En desarrollo | "No corresponde" con comentario e historial, hecho en la rama `feat/jira-28-anular-incidente`, sin subir. |
| 3 | Borrar lo cargado en Investigación de accidentes | Pendiente | |
| 4 | Más formatos de Excel | Pendiente | |
| 5 | Relaciones de jefatura | Pendiente | |
| 6 | Configurar quién recibe cada notificación | Pendiente | Los destinatarios de hallazgos e incidentes se corrigieron, pero siguen sin ser configurables. |
| 7 | Crear cuadrillas o grupos de trabajo | Pendiente | El arreglo de cuadrillas en la carga masiva es otro ticket (el 26). |
| 8 | Actividades individuales | Pendiente | |
| 9 | Editar una actividad | Pendiente | |
| 10 | Checklists de inspección | Pendiente | |
| 12 | Repositorio histórico por persona | Pendiente | |
| 13 | Historial de cambios de rol y cargo | Pendiente | |
| 14 | Etiqueta "Código EBCO" | Pendiente | |
| 15 | Obra, faena o centro de trabajo | Pendiente | |
| 16 | Requisitos de un cargo por Excel | Pendiente | |
| 17 | Ficha de salud | Pendiente | |
| 18 | Roles distintos por obra | Pendiente | |
| 19 | Trazabilidad al salir de una obra | Pendiente | Se relaciona con el ticket 33. |

## Parte 2: tickets nuevos para agregar

### Listos

**20. Aceptar nombres de empresa cortos**
Se necesitaba registrar empresas con nombres cortos. Ahora se aceptan desde 2 caracteres, por ejemplo "LD".

**21. Mostrar cuántas personas hay cargadas**
En Personas ahora se muestra el total cargado y, al filtrar o buscar, cuántas coinciden.

**22. Corregir en bloque la carga masiva**
En la revisión se pueden seleccionar filas (todas, o solo las con error o advertencia), asignarles obra, supervisor, cargo y rol desde las listas de la empresa, y excluirlas o incluirlas. Resuelve también el problema de las plantillas con supervisores y administradores.

**23. Avisar los hallazgos e incidentes**
Los avisos llegan al prevencionista y al supervisor de la obra, y en los incidentes también al jefe de obra. Quedan detalles menores en otros avisos del sistema.

**24. Quitar las evidencias de Mis firmas**
Las evidencias adjuntas, como el examen de altura, ya no aparecen como pendientes de firma.

**25. Avisos de la bandeja sobre documentos ya resueltos**
Al abrir el aviso de un documento firmado o retirado, el sistema lo indica en vez de mostrarlo como pendiente.

### En revisión

**26. Vincular las cuadrillas en la carga masiva**
Se reconoce al supervisor aunque su rol tenga otro nombre, como "Capataz", y al terminar se indica quién quedó sin supervisor y por qué. Corrige las cargas nuevas; para las ya hechas se prepara una reparación.

**27. Mover Catálogos a Mi empresa**
Catálogos pasa a ser una pestaña de Mi empresa.

### En curso

**28. Carga masiva lenta con más de 100 personas**
La carga se queda pegada, algunas quedan en "pendiente" y no se puede ver el avance en segundo plano. La causa está identificada; se medirá en dev con 300 a 500 filas antes de corregir, incluido el tiempo máximo de las lambdas.

### Pendientes

**29. Revisar permisos y reportes de supervisores**
El módulo de permisos se comporta raro, igual que Incidentes cuando reportan los supervisores. Los avisos ya se corrigieron; falta revisar los permisos. Urgente.

**30. Un supervisor pudo asignar un rol al administrador**
Revisar cómo ocurrió y quién debe poder cambiar el rol de quién. Conviene tratarlo con prioridad alta por ser de seguridad.

**31. Encuestas para todos los roles**
Verificar que responder y gestionar encuestas funcione con cada rol.

**32. Atajos de permisos**
Poder ajustar permisos desde los mismos modales o secciones, sin ir a una pantalla aparte.

**33. Definir el traspaso de personas**
Definir qué pasa al desvincular de una obra o de la empresa, al reingresar y al pasar de una obra a otra.

**34. Arreglar Datos personales, Supresión y Auditoría**
Revisar estos tres módulos y corregir lo que no funcione.

**35. Demora del correo al crear una empresa**
El correo de creación de empresa tardó en llegar. Revisar la causa.
