# Arquitectura

Build & Serve registra la evidencia preventiva que exigen el DS 44 y el FUF a las
constructoras: personas y su incorporación, obras, documentos y sus firmas,
actividades y asistencia, encuestas, incidentes y estructura preventiva. Es una
aplicación web instalable (PWA) que habla con una API en AWS. Cada empresa ve solo
lo suyo.

```mermaid
flowchart LR
    U[Navegador o teléfono<br/>PWA] -->|HTTPS| CF[CloudFront<br/>buildandserve.cl]
    CF --> S3F[(Bucket del frontend)]
    U -->|HTTPS + token| API[API Gateway HTTP<br/>api.buildandserve.cl]
    API --> AUT[Autorizador de sesión]
    API --> L[Funciones Lambda<br/>un solo paquete]
    L --> DDB[(DynamoDB<br/>25 tablas)]
    L --> EV[(S3 evidencia<br/>Object Lock)]
    L --> TR[(S3 trabajo)]
    L --> Q[SQS<br/>eventos y cargas]
    Q --> W[trabajadorCola]
    L --> SES[SES<br/>no-responder@]
    SES --> SNS[SNS eventos de correo] --> CE[correoEventos]
    EB[EventBridge<br/>tareas programadas] --> L
    C[Consola<br/>sitio aparte] -->|agregados| API
    KMS[KMS<br/>ClaveDatos, ClaveSobreFirma] -.cifra.- DDB
    KMS -.cifra.- EV
```

## El repositorio

| Carpeta | Qué es |
| --- | --- |
| `Backend/` | API: Node 24, AWS Lambda, Serverless Framework v4. `handlers/` atiende rutas y eventos; `lib/` tiene la lógica, los modelos y los servicios; `tests/` corre sin AWS; `scripts/` son los scripts de operación |
| `Frontend/` | La aplicación: React 19, Vite, TypeScript, PWA. Incluye el manual (`src/manual`) y los recorridos guiados (`src/ayuda`) |
| `Consola/` | Consola de administración de la plataforma: agregados de todas las empresas, en su propio sitio |
| `infra/` | Scripts de despliegue y plantillas de CloudFormation del frontend y la consola |
| `docs/` | Esta guía, la de operación y la documentación de gobernanza y del DS 44 |

Cómo se despliega y se opera: `docs/operations.md`.

## Backend

Un stack de CloudFormation por ambiente (`BuildAndServe-dev` y `BuildAndServe-prod`)
con 487 recursos de un máximo de 500. Todas las funciones comparten un mismo paquete
de código, salvo `corsPreflight`, que tiene uno mínimo. Así se puede verificar
archivo por archivo qué código corre.

**Rutas.** Hay dos formas de atender rutas:

- **Módulos con enrutador** (`personas-module`, `obras-module`, `tenants-module`,
  `incidents-module`, `inbox-module`, `estructura-module`, `uploads`, `surveys`,
  `soporte`): una función atiende muchas subrutas. Agregar una subruta no suma
  recursos.
- **Funciones de una ruta** (documentos, firmas, actividades, solicitudes de
  firma, autenticación y otras): cada una cuesta 5 recursos. Es la causa del techo
  y la deuda principal: ver «Límites conocidos».

**Eventos que no son HTTP:**

| Función | Disparador | Qué hace |
| --- | --- | --- |
| `trabajadorCola` | SQS `EventosQueue` y `CargasQueue` | Procesa eventos diferidos y las cargas masivas de personas en tandas de 10, cinco a la vez. Un mensaje que falla seis veces pasa a `ColaFallidos`, con alarma |
| `correoEventos` | SNS de SES | Registra rebotes y quejas en la tabla de correos suprimidos |
| `checkActivityAlerts` | cada 30 minutos | Avisos de actividades |
| `checkEstructuraAlerts` | diario, 13:00 UTC | Vencimientos de la estructura preventiva |
| `checkDocumentReviewAlerts` | diario, 13:10 UTC | Documentos por revisar |
| `alertasDerechos` | diario, 12:00 UTC | Plazos de solicitudes de derechos (Ley 21.719) |
| `retencionDiaria` | diario, 07:30 UTC | Aplica los plazos de conservación del inventario de datos |
| `agregadosDiarios` | diario, 06:10 UTC | Calcula los agregados por empresa que lee la consola |

**Alarmas.** El tópico `AlertasOperacionTopic` recibe seis alarmas de CloudWatch:
fallos de dependencias, PIN bloqueados, ataque lento al PIN, vales inválidos,
eventos sospechosos y mensajes en la cola de fallidos. El despliegue exige que tenga al menos una
suscripción confirmada.

## Sesión, empresa y permisos

- El ingreso entrega un **token opaco** que viaja en la cabecera `Authorization` y
  se guarda en la tabla de sesiones. El autorizador `sesionUsuario` lo valida con
  60 segundos de caché: un cierre de sesión tarda hasta un minuto en propagarse.
- La empresa (`tenantId`) y la persona (`personaId`) salen siempre de la sesión,
  nunca de lo que manda el cliente. Las pruebas de aislamiento (`tests/aislamiento-*`)
  comprueban que ninguna ruta entregue datos de otra empresa.
- Los permisos son por rol (`lib/permissions.js`); cada empresa tiene su catálogo
  de roles y cada persona guarda el **código** del rol, no su nombre.
- Contraseñas y PIN se guardan con scrypt más una pimienta que vive en SSM, no en
  la tabla.
- La consola usa otro autorizador (`sesionConsola`) y otros usuarios.

## Datos

**DynamoDB**, 25 tablas por ambiente, todas cifradas con la llave propia
`ClaveDatos` (KMS). Las principales:

| Dominio | Tablas |
| --- | --- |
| Empresa y personas | `tenants`, `personas`, `sessions`, `licencias`, `cargas` |
| Obras y cumplimiento | `obras`, `estructura-preventiva`, `epp`, `ausencias` |
| Documentos y firmas | `documents`, `signatures`, `signature-requests`, `vales-firma` |
| Actividades, encuestas, incidentes | `activities`, `surveys`, `incidents` |
| Comunicación y soporte | `inbox`, `soporte`, `sugerencias`, `correos-suprimidos`, `recorridos` |
| Gobernanza | `gobernanza`, `gobernanza-historial`, `auditoria-accesos`, `agregados` |

- El **RUT** no se guarda en claro: va cifrado por campo y con un HMAC para
  buscarlo. Los datos de salud también se cifran por campo.
- La **auditoría de accesos** guarda cada lectura sensible con un sello que permite
  detectar si se alteró.

**S3**, tres buckets por ambiente, solo TLS:

| Bucket | Para qué | Retención |
| --- | --- | --- |
| Evidencia | Documentos firmados y archivos que son evidencia | Object Lock en modo gobernanza, 5 años |
| Trabajo | Archivos de paso (subidas, exportaciones) | Según el uso |
| Dictados | Audios de dictado para transcribir | Se borran al día |

Lo que se firma lleva una **huella canónica** del contenido (`lib/huella.js`), así
que una firma queda atada a exactamente lo que se mostró.

## Firmas

- **Con PIN**, desde el equipo de cada persona (Mis firmas).
- **Asistida**: quien tiene el permiso abre la firma en su equipo y la persona
  ingresa su PIN. Queda registrado quién asistió.
- **Sin conexión**: en terreno, el teléfono guarda la firma en una cola local
  (`hooks/useOfflineSignature.ts`, `utils/colaFirmas.ts`) con un vale de turno
  cifrado y la envía al recuperar señal. El sobre se cifra con `ClaveSobreFirma`.
  Reintentar la misma firma no la duplica.
- Cada firma tiene un **token**. El comprobante en PDF y los PDF sellados lo
  imprimen, y `GET /signatures/verify/{token}` (pública) lo comprueba. Hoy no hay
  pantalla pública de verificación: está como decisión pendiente en el inventario
  de endpoints.

## Papelera y anulación

**Papelera** (pull request #73, diciembre de 2026; detalle en `docs/papelera.md`).
Lo eliminado se oculta sin borrarse y se restaura desde Mi Empresa → Papelera:

- **Incidentes:** quedan marcados como eliminados, con motivo; al restaurar, la
  marca pasa a un historial. Eliminar un caso pide la contraseña. Un accidente
  grave, fatal o con DIAT solo lo elimina o restaura el administrador.
- **Documentos sin firmas:** cambian de partición (`tenantId` pasa a
  `PAPELERA#<tenant>`) para salir de una vez de todos los listados y cálculos.
  Lo que deba alcanzar también lo eliminado (retención, exportación) consulta las
  dos particiones.
- **Encuestas:** marca de eliminación.
- Vive dentro de los módulos con enrutador, así que no suma recursos al stack.
- Nada caduca desde la papelera: conservación y supresión siguen las reglas de
  gobernanza.

**Anulación.** Marcar un registro como creado por error o de prueba, sin
ocultarlo, para que la evidencia siga mostrando que existió. Se implementó para
incidentes en la rama `feat/jira-28-anular-incidente` (`6f2317a`) y se revirtió
el 22 de diciembre de 2026 (`44a4801`) en favor de la papelera, que salió en el
mismo pull request #73. Queda para el futuro. Si vuelve, conviene que:

- conviva con la papelera: anular no oculta, eliminar sí;
- sea un estado del registro con su motivo y su autor en la auditoría, no un
  borrado;
- no requiera rutas nuevas (va en los módulos con enrutador).

## Frontend

React 19 con Vite y TypeScript, instalable como PWA (`vite-plugin-pwa`, se
actualiza sola). Cada build se hace para un ambiente: `VITE_API_URL` apunta a la
API de ese ambiente y `VITE_AMBIENTE` decide si entran los recorridos en
borrador (solo dev). La **CSP está activa**: solo corren los scripts en línea
cuyos hashes autoriza la distribución, y las violaciones se reportan a
`POST /csp/reporte`.

`src/api/` tiene un cliente por dominio; los tipos del contrato están escritos a
mano en `src/api/types.ts`.

## Consola

Sitio estático con su propio stack (`BuildAndServe-consola`), separado del
frontend para no compartir su CSP ni sus 500 recursos. Se entra con el ingreso
propio de la consola en la API; la puerta de CloudFront (función de borde) es una
capa opcional que hoy viene apagada. Lee
los agregados diarios de todas las empresas; los datos nunca van al repositorio.
Detalle en `docs/consola-infra.md` y `docs/consola-login.md`.

## Correo

SES, con remitente `no-responder@buildandserve.cl` y un conjunto de configuración
que publica rebotes y quejas en SNS. Las direcciones que rebotan pasan a la tabla
de suprimidas y no se les vuelve a escribir. Los correos enlazan solo a
`/restablecer-clave` y a `/onboarding?token=…`.

## Gobernanza de datos

El inventario de datos (`lib/gobernanza/inventario.js`) es la fuente del registro
de tratamientos y de los plazos que aplica `retencionDiaria`. Las decisiones del
proyecto se numeran D-1, D-2… y están en la sección 3, «Decisiones tomadas», de
`docs/gobernanza-y-seguridad-de-datos.md`. El plan ante incidentes está en
`docs/plan-respuesta-incidentes.md`.

## Límites conocidos

| Límite | Por qué importa | Qué se propone |
| --- | --- | --- |
| 487 de 500 recursos en el stack | Cada función nueva de una ruta suma 5 | Consolidar las funciones de una ruta en módulos con rutas explícitas; orden y riesgo en el inventario de endpoints |
| Módulos muy grandes (`personas-module` y otros) | Un cambio chico toca un archivo de más de mil líneas | Enrutador delgado y un archivo por caso de uso |
| `serverless.yml` de más de 3.000 líneas | Difícil de revisar | Partirlo por dominio con `${file(...)}` |
| Contrato de la API escrito a mano en los dos lados | Pueden divergir sin aviso | Tipos compartidos |
| Región `us-east-1` provisional (D-1) | Residencia de datos sin decidir | Decisión de producto, no técnica |
