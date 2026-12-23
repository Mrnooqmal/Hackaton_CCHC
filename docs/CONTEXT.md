# Contexto del Proyecto — Build & Serve (Gestión SST / DS 44)

> **Propósito de este documento:** dar a otro modelo (o desarrollador) todo el
> contexto necesario para trabajar en este repositorio sin tener que re-explorar
> todo el código. Refleja el **estado real del código** (rama `pruebas`,
> septiembre 2026; lo de incidentes, §4.10, la rama `incidentes-rediseño` al 29 de
> noviembre de 2026), que ha evolucionado más allá de lo descrito en `README.md` y
> `ARCHITECTURE.md`. **Ante discrepancias, este documento y el código mandan
> sobre el README.**

---

## 1. Qué es el proyecto

**Build & Serve** es una plataforma **SaaS multi-tenant** para digitalizar la
**Seguridad y Salud en el Trabajo (SST)** en obras de construcción chilenas,
eliminando el papeleo físico y automatizando el cumplimiento del **Supremo
Decreto 44 (DS 44)**.

- **Cliente / dominio:** Cámara Chilena de la Construcción (CCHC). PoC modelado
  sobre los procedimientos de la constructora **EBCO** (códigos `PR-PO-*`,
  `PR-FR-*`, `RI 76`, etc.).
- **Equipo:** "The Code Cookers" (Hackathon CChC 2025).
- **Objetivo central:** que una obra pueda demostrar cumplimiento DS 44
  (documentos obligatorios firmados por fase/cargo) con trazabilidad digital
  inmutable, reemplazando carpetas físicas de firmas.

### El DS 44 en una frase
Reglamento chileno sobre gestión preventiva de riesgos laborales que obliga a
las empresas a identificar riesgos por cargo, informar al trabajador (IRL),
capacitar (Art. 16), entregar EPP con evidencia (Art. 13), mantener
procedimientos de trabajo seguro y reglamento interno, y documentar todo. La
plataforma convierte esas obligaciones en **kits de onboarding por cargo** y
documentos firmables con trazabilidad.

---

## 2. Stack tecnológico (real)

### Frontend — `Frontend/`
- **React 19** + **TypeScript ~5.9** + **Vite 7**
- **React Router v7** (`react-router-dom` ^7.11) — rutas en `src/App.tsx`
- **axios** para llamadas API (`src/api/*.api.ts`, cliente en `src/api/client.ts`)
- Estado global vía Context API: `AuthContext`, `BrandContext` (theming por
  tenant), `LayoutContext`, `ObraContext` (obra activa), `ToastContext`
- Firma **offline**: vales de un solo uso emitidos con red al inicio del turno
  (`src/hooks/useOfflineSignature.ts`, `localStorage.offlineVales`). El flujo
  anterior —IndexedDB con el PIN en claro y sincronización en lote— se eliminó;
  `src/services/purgaOffline.ts` borra esa base en los equipos que la tengan.
- CSS plano con variables (no framework de UI pesado), en `src/css/`. Los globales se
  importan desde `App.tsx` en un orden que **importa** (con igual especificidad gana el
  último): `index` (tokens) → `layout` → `ds44` → `base` → `encuestas` → `responsive` →
  `utilidades` → `incidentes` → `firmas` → `components` (piezas de `components/ui`) →
  `dashboard`. Hasta el 29-09-2026 casi todo vivía en un `App.css` de 4.700 líneas, un
  tercio sin uso; se partió conservando el orden de la cascada, verificado regla a regla.
  Estilos nuevos de una pantalla: en su archivo de módulo, o uno nuevo importado desde
  `App.tsx` en el lugar que le corresponda. Importarlo desde la página lo deja **antes**
  de los globales en el bundle (Vite ordena por el grafo de imports), así que sus reglas
  pierden contra `base`/`utilidades` a igual especificidad — por eso `obra.css` y
  `repositorio-ds44.css` son la excepción, no el patrón.
- Manual de usuario embebido: VitePress en `Frontend/manual-src/`, build a
  `Frontend/public/manual/` (se sirve desde `/manual/` en producción)

### Backend — `Backend/`
- **Serverless Framework v3** sobre **AWS Lambda** (Node.js 18)
- Config única: `Backend/serverless.yml` (~1000 líneas: functions + resources)
- Ruteo interno: los módulos grandes usan **itty-router** con `{proxy+}` (un
  Lambda por módulo); los módulos chicos exponen funciones por endpoint
- **DynamoDB** (todas las tablas `PAY_PER_REQUEST`)
- **S3** para archivos (documentos, evidencias, firmas de enrolamiento)
- **Auth:** JWT + Bcrypt; firma digital por **PIN** (hash con `personaId`)
- **IA:** Amazon Transcribe (`lib/ai/transcribe.js`), solo para transcribir audio
  al reportar un incidente
- **Notificaciones:** email e inbox interno (el SMS se abandonó el 2026-09-29)
- **EventBus** interno (`lib/events/EventBus.js`) para notificaciones
  desacopladas (p.ej. `document.assigned` → mensaje en inbox)

### Despliegue
- Ver `Backend/DEPLOY.md`. Stages parametrizados (`dev` / `prod`). En prod las
  tablas usan `DeletionPolicy: Retain`.

---

## 3. Estructura del repositorio

```
Hackaton_CCHC/
├── README.md               # Descripción (parcialmente desactualizada)
├── ARCHITECTURE.md         # Modelo de datos DynamoDB (base, algo desactualizado)
├── DOCS_AGENT_PROMPT.md    # Prompt para generar el manual VitePress
├── SETUP_GUIDE.md / REFACTOR.md
├── docs/
│   ├── CONTEXT.md          # ESTE archivo
│   └── superpowers/        # plans/ y specs/ de rediseño de interfaces
├── Backend/
│   ├── serverless.yml      # Infra + rutas (fuente de verdad de endpoints)
│   ├── handlers/           # 1 carpeta por módulo (ver §5)
│   ├── lib/
│   │   ├── clients/        # dynamodb.js, s3.js
│   │   ├── models/         # Tenant.js, Obra.js, Persona.js
│   │   ├── services/       # Lógica de negocio (ver §6)
│   │   ├── ai/             # transcribe.js (transcripción de audio)
│   │   ├── events/         # EventBus.js
│   │   ├── ds44.js         # ★ Catálogo de cargos + kits DS44 (núcleo del dominio)
│   │   ├── ptp.js          # ★ Plazo del Art. 8 + aprobación (espejo de utils/ptp.ts)
│   │   ├── permissions.js  # ★ Catálogo de permisos y presets por rol
│   │   ├── casos.js        # ★ Reglas del caso de incidentes (espejo de utils/casos.ts, §4.10)
│   │   ├── casos-servidor.js  # Lo del caso que solo usa el servidor (§4.10)
│   │   └── utils/          # response.js, validation.js
│   └── scripts/
└── Frontend/
    ├── src/
    │   ├── pages/          # ~36 páginas (una por vista)
    │   ├── components/     # UI reutilizable (SignaturePad, PinInput, modales…)
    │   ├── api/            # clientes axios por dominio
    │   ├── context/        # Auth, Brand, Layout, Obra, Toast
    │   ├── utils/ds44.ts   # ★ ESPEJO de Backend/lib/ds44.js (mantener sync)
    │   ├── utils/ptp.ts    # ★ ESPEJO de Backend/lib/ptp.js
    │   ├── utils/casos.ts  # ★ ESPEJO de Backend/lib/casos.js
    │   ├── utils/versionarDocumento.ts  # publicar versión = nuevaVersion + SignatureRequest
    │   ├── utils/vigenciaDocumento.ts   # caducidad por defecto + "hace 3 meses"
    │   └── permissions.ts  # ★ ESPEJO de Backend/lib/permissions.js
    └── manual-src/         # Manual VitePress (build → public/manual/)
```

> **⚠️ Los catálogos de fase NO son espejo.** `DS44_PLAN_DOCS`, `DS44_DO_PROCEDIMIENTOS`,
> `DS44_DO_REGISTROS_EJECUCION` y `DS44_DO_EVENTOS` viven **solo** en
> `Frontend/src/utils/ds44.ts`; el `ds44.js` del backend tiene únicamente cargos, matriz
> EPP y kits. Lo que sí hay que sincronizar al agregar un tipo documental es
> `DOCUMENT_TYPES` en `Backend/handlers/documents/handler.js`, que **valida y rechaza**
> cualquier tipo no registrado.
>
> **⚠️ Archivos espejo críticos:** `Backend/lib/ds44.js` ↔ `Frontend/src/utils/ds44.ts`,
> `Backend/lib/permissions.js` ↔ `Frontend/src/permissions.ts` y
> `Backend/lib/ptp.js` ↔ `Frontend/src/utils/ptp.ts` y
> `Backend/lib/casos.js` ↔ `Frontend/src/utils/casos.ts`. Si cambias uno, cambia el
> otro. Están marcados como "ESPEJO — mantener sincronizados".
>
> Las pruebas de espejo viven en el backend (`tests/cargar-ts.js` carga el TypeScript del
> frontend; para los casos, `tests/casos.test.js`). El frontend tiene además sus propias
> pruebas (`node --test "tests/*.test.mjs"`) y Playwright (`tests/e2e`).

---

## 4. Modelo de dominio y conceptos clave

### 4.1 Multi-tenant
- Toda tabla operacional lleva `tenantId`. El `tenantId` **se extrae siempre del
  JWT**, nunca del body (previene fuga de datos entre clientes).
- `tenant-0` reservado para superadmin cross-tenant.
- Jerarquía: `Tenant > Obra > (Documentos, Actividades, Incidentes)` y
  `Tenant > Persona > (Firmas, Asignaciones)`.
- Un tenant tiene `reglas.cargos` (catálogo de cargos editable con sus kits DS44),
  `roles` (definiciones de rol con permisos), `settings.modulosActivos`,
  branding (colores, logo).

### 4.2 Persona (identidad unificada)
Una sola entidad `Persona` reemplaza las antiguas tablas `Users` y `Workers`.
Un `personaId`, un solo `pinHash` (hasheado con `personaId`). Campos:
`rol`, `cargo`, `obraIds` (lista — puede estar en varias obras), `tieneAccesoWeb`
(si puede login web → `passwordHash`), `pinHash` (para firmar en terreno aunque
no tenga acceso web), `habilitado` (completó enrolamiento), `estado`.

### 4.3 Roles y permisos (`lib/permissions.js`)
- **5 roles:** `admin`, `jefe_obra`, `supervisor`, `prevencionista`,
  `trabajador`/`colaborador`.
- `admin` siempre tiene **todos** los permisos.
- Los permisos son **granulares** (ej. `obras.crear`, `firmas.crear`,
  `persona.epp`, `incidentes.calificar_accidente`, `empresa.roles`…) y se
  resuelven dinámicamente por tenant vía `resolvePersonaPermisos(persona, tenant)`.
- El tenant puede redefinir los permisos de cada rol (`tenant.roles[].permisos`);
  hay presets por defecto (`DEFAULT_ROLE_PRESETS`). `trabajador`/`colaborador`
  siempre reciben el mínimo (`actividades.ver`) unido a su rol.
- En el frontend, `ProtectedRoute` usa `requiredPermission` (ver rutas en §7).

### 4.3.1 Representante legal (`tenant.reglas.representanteLegal`)
Persona designada en *Mi Empresa → Identidad* que aprueba el PTP (Art. 8 inc. 1) y
firma la Política SST. Es **uno por empresa**, no por obra. `PUT /tenants/{id}`
mergea `reglas` con las existentes (igual que `preferencias`), porque
`updateConfig` reemplaza el objeto entero y guardar solo este campo borraría
`fasesObligatorias` y `limiteObras`.

**La firma del representante se sincroniza sola** (`lib/services/FirmaRepresentanteService.js`,
espejo de la lista en `Frontend/src/utils/firmaRepresentante.ts`). El único documento
que el DS 44 le exige firmar es el **Programa de Trabajo Preventivo** (ítem 9); la
Política SST quedó con firma opcional (D5). La asignación con `rol: 'representante_legal'`
se crea o se mueve en tres momentos: al **designar o cambiar** al representante (todos
los programas del tenant; al anterior se le quita la pendiente, lo firmado no se toca),
al **crear** un programa con archivo y al **cargarle el archivo** a uno precreado. Le llega
aviso al inbox y lo ve en "Mis firmas", que lista TODO lo pendiente de la persona y no
solo lo `diario`. `documents.assign` no duplica a quien ya tiene la firma pendiente (solo
vuelve a avisar) y marca el rol si se asigna al representante a mano.

### 4.4 DS 44: cargos, kits y alcances (`lib/ds44.js` — núcleo)
Este es el corazón del dominio. Conceptos:

- **Catálogo de cargos** (`DS44_CARGOS`): CARPINTERO, JORNAL_ASEO,
  MAESTRO_TERMINACIONES, MAESTRO_ALBANIL, TRAZADOR (modelados con kit real EBCO)
  + cargos `legacy` (OPERARIO, SOLDADOR, etc.) que caen al kit genérico.
- **Kit por cargo** = lista de ítems documentales que el DS 44 exige a ese cargo.
  Cada ítem tiene:
  - `tipo`/`key`: IRL, POLITICA_SSO, REGLAMENTO_INTERNO, ENTREGA_EPP,
    CAPACITACION_SST, PR_PO_08 (Trabajos en Altura), EXAMEN_ALTURA, etc.
  - `accion`: `DIFUSION_FIRMA` | `CAPACITACION_EVALUACION` (con `notaMinima`
    70/90) | `ENTREGA_EPP` | `EVIDENCIA_EXTERNA` | `INGRESO_VIGILANCIA` | `ENCUESTA`
  - `alcancePlantilla` — **de dónde sale el archivo/plantilla**:
    - `tenant`: PDF corporativo único para todas las obras (Reglamento, Política, IRL de cargo)
    - `obra`: derivado del MIPER de esa obra (IRL, Plan de Emergencias)
    - `persona`: evidencia individual del trabajador (EPP, examen, encuesta)
  - `bloqueante`: si su ausencia bloquea el onboarding (ej. `EXAMEN_ALTURA`)
  - `requiereFirmaRelator`: la capacitación necesita firma del relator además del trabajador
  - `matrizEpp`: para ENTREGA_EPP, lista de EPP por cargo (algunos `critico: true`)
- **Matriz EPP por cargo** (`DS44_EPP_MATRIZ`, código `PR-FR-85`): qué EPP recibe
  cada cargo; ítems críticos (arnés, doble cabo de vida, respirador) marcados.
- **Trabajador multi-cargo:** `resolveKitUnion(catalog, cargos)` une kits de
  varios cargos, deduplica por `key` y se queda con lo **más estricto**
  (bloqueante OR, notaMinima MAX, firma relator OR), guardando `cargosOrigen`
  para auditoría.
- **Evidencia reutilizable** (`esEvidenciaReutilizable`): examen de altura,
  certificados externos, ingreso a vigilancia MINSAL — no se re-piden por obra,
  se reusa la evidencia vigente de la persona.
- El catálogo se **siembra** por tenant (`buildDefaultCargoCatalog`) y luego es
  **editable** por el tenant (persistido en `Tenant.reglas.cargos`); se sanea con
  `sanitizeCargoCatalog` en el PUT.
- **Cambio de cargo** (`personas-module/handler.js`): al reasignar a una persona
  con cargos distintos, `runOnboardingForObra` es idempotente **por cargo** y
  `reconcileCargoDocs` **archiva** los documentos de onboarding **no firmados**
  que pertenecían solo al cargo anterior; los del cargo nuevo se generan. Se
  **preservan** los firmados (auditoría) y los transversales (`alcance=tenant`,
  sin `cargosOrigen`). Los ítems de evidencia (`EVIDENCIA_EXTERNA`,
  `INGRESO_VIGILANCIA`) y los reutilizados **no** emiten `document.assigned`
  (no son documentos a firmar).

### 4.5 Obra: fases físicas + ciclo Deming (`lib/services/ObraService.js`)
Dos dimensiones distintas:
- **Etapa constructiva (física):** `excavacion → obra_gruesa → terminaciones →
  entrega` (`etapaConstructivaActual`, `fasesConfig`). Informativa.
- **Ciclo Deming (normativo DS44):** `plan → hacer → verificar → actuar`
  (`faseDeming`, `cumplimientoDS44`). `avanzarFaseDeming()` marca timestamps de
  cumplimiento. Esta es la dimensión que rige el cumplimiento DS 44.

### 4.6 Documentos: clasificaciones
- **`obra`**: obligatorios por fase/DS44, precreados al crear la obra según
  `fasesConfig`/kit. Documentos de referencia que deben existir y estar firmados.
- **`diario`**: se crean y **asignan a personas** específicas → EventBus emite
  `document.assigned` → mensaje en inbox → firma individual (PIN o presencial) →
  estado de asignación `firmado`. Tienen fecha límite opcional (→ `vencido`).
- **`empresa`**: documentos corporativos transversales asignados a la persona
  (ej. Reglamento Interno, Política SST). Se cuentan en el cumplimiento/resumen
  de firmas junto con los demás asignados (`MisFirmasResumen` lista por
  `asignadoA`, no solo `diario`).
- Estado de asignación por persona en `doc.asignaciones[]` (`personaId`,
  `estado`, `fechaFirma`). El botón "Asignar" en el frontend requiere el permiso
  de subir documentos.

### 4.6.1 Versionado de procedimientos + notificación (`POST /documents/{id}/nueva-version`)
Los **procedimientos** de obra (tipos en `TIPOS_PROCEDIMIENTO`: `PROCEDIMIENTO_TRABAJO`,
`OPERACION_MAQUINAS`, `PROCEDIMIENTO_EPP`, `PLAN_EMERGENCIAS`, `GESTION_CAMBIOS`,
`COORDINACION_ENTIDADES`, etc. — espejo `esProcedimiento` back/front) soportan
**versionado con re-firma y notificación automática a la línea de mando**:
- Reemplazar el archivo de un procedimiento **que ya tenía uno** publica una
  **nueva versión** (`handler.nuevaVersion`): archiva la versión anterior en
  `doc.versiones[]` (snapshot con `s3Key`, `motivo`, quién/cuándo y sus firmas),
  sube `doc.version`, resetea las `asignaciones` a `pendiente` (**re-firma
  obligatoria**), limpia `firmas` e invalida el PDF estampado cacheado
  (`documentoFirmadoS3Key`). Exige `motivo`; control de concurrencia por
  `versionEsperada`. La primera subida a un doc sin archivo es actualización
  normal (sigue v1), no genera versión.
- Emite el evento **`document.version.updated`** → `EventBus.onDocumentVersionUpdated`:
  avisa por **inbox** con prioridad `high` a la **línea de mando** del tenant
  (`resolverLineaMando`: roles `admin`, `jefe_obra`, `supervisor`, `prevencionista`)
  y una **tarea de re-firma** (`normal`) a los firmantes previos (sin duplicar a
  quien ya es mando; excluye al que publicó).
- **Frontend** (`components/obra/NuevaVersion.tsx`): panel "Publicar nueva
  versión" con archivo, `motivo` obligatorio, fecha y participantes de la revisión
  (FUF 51) y caducidad. Se abre desde la fila del requisito en la obra
  (`Ds44Fases`: acción principal si la revisión está vencida, "Publicar nueva
  versión" si no) y desde la ficha del documento en el repositorio
  (`RepositorioDs44`, que muestra el historial con descarga por versión). Los
  tipos versionables viven en `TIPOS_VERSIONABLES` (`utils/versionarDocumento.ts`),
  espejo de `TIPOS_PROCEDIMIENTO` del backend.
  En `SignaturesTable` las firmas no se borran, pero las de la versión anterior
  pasan a `superada` (con `supersededAt`): `FirmaService` es idempotente sobre las
  firmas `valida` y, sin esto, volver a firmar devolvía la firma antigua. En
  `versiones[]` queda además el snapshot para auditoría.
- **Reemplazar sin publicar versión** (`handler.update`): la misma regla. Si el
  documento tenía un archivo y firmas, se archivan con esa versión (firmas,
  asignaciones y relator), todo vuelve a `pendiente` y se avisa a quienes habían
  firmado. La primera subida a un documento sin archivo no reabre nada. Las firmas
  se marcan antes de escribir el documento: si fallan, no se escribe. Con solo
  `persona.onboarding` no se reemplaza un documento firmado que no sea la copia de
  una sola persona. La ficha, el equipo de obra y la carga masiva de onboarding
  solo escriben en copias individuales; la carga masiva omite las ya firmadas.
- **Plantillas de obra** (`PUT /obras/{id}` con `plantillasOnboarding`): se crea lo
  que falte a quienes ya están en la obra con ese cargo. Corre dentro de la
  petición y es repetible: si algo queda pendiente, la respuesta lo dice y volver a
  guardar lo reintenta. Cambiar una plantilla **no** actualiza documentos que ya
  existen.
- **Re-firma visible en "Mis Firmas":** además de resetear `asignaciones` a
  `pendiente`, al publicar la nueva versión el frontend crea una **`SignatureRequest`**
  (`referenciaId = documentId`, versión en el título) para los firmantes previos.
  Sin esto la re-firma solo aparecería en el inbox: "Mis Firmas" lee de
  `signatureRequestsApi.getPendingByWorker` + docs `clasificacion:'diario'`, y los
  procedimientos son `clasificacion:'obra'`. El módulo **Documentos** (`Documents.tsx`)
  categoriza por `tipo` (normativos/diarios/repositorio) y **no** lista los
  procedimientos de obra: éstos se firman desde "Mis Firmas" y el detalle de obra.

> **La MIPER también se versiona.** `MIPER` y su alias histórico `MATRIZ_MIPPER`
> entraron a `TIPOS_PROCEDIMIENTO` aunque sean documentos de la fase PLAN, no
> procedimientos del HACER: el Art. 7 inc. 9 les exige el mismo ciclo (re-informar
> y re-firmar al revisarlas). ⚠️ El espejo del frontend (`ObraDetalle.tsx`) deriva
> ese Set de `DS44_DO_PROCEDIMIENTOS`, así que los tipos de PLAN van listados a
> mano: si agregas otro, hay que tocar los dos lados.
>
> El camino de guardado de la fase PLAN (`handleSaveDs44Changes`) ramifica a
> `nuevaVersion` con la misma condición que el del HACER, y ambos usan
> `utils/versionarDocumento.ts` — publicar una versión son SIEMPRE dos llamadas
> (`nueva-version` + `SignatureRequest`), porque "Mis Firmas" no lee documentos de
> obra y sin la segunda el trabajador no tiene dónde firmar la re-firma.

### 4.6.2 Vigencia y trazabilidad de documentos (`utils/vigenciaDocumento.ts`)
- **Caducidad por defecto a 12 meses** (`caducidadPorDefecto`): el campo llega
  precargado y se aplica si nadie elige otra fecha. Antes guardar sin fecha se
  bloqueaba, lo que empujaba a apagar la caducidad con tal de subir el archivo.
- **`tiempoRelativo`** muestra "Revisado hace 3 meses" en vez de la fecha absoluta,
  que es como el DS 44 razona la antigüedad. Los meses se cuentan por calendario,
  no dividiendo días por 30.
- El **historial de cambios** se ofrece desde la v1 (no desde la v2): es donde se
  ve quién subió el archivo vigente y cuándo.

### 4.6.3 Programa de Trabajo Preventivo (`lib/ptp.js` ↔ `utils/ptp.ts`)
El PTP (Art. 8) es **un documento normativo más del repositorio**: lo redacta la
empresa y se sube como el 6º ítem de `DS44_PLAN_DOCS`
(`PROGRAMA_TRABAJO_PREVENTIVO`, `estadoFirma: 'Representante Legal'`). La
plataforma **no lo genera**; solo deriva los dos hechos que puede verificar sin
leer el PDF:

- **`estadoPtp(ptpDoc, miperDoc)`** — el plazo de 30 días del Art. 8 inc. 1. Se
  calcula comparando las FECHAS de ambos documentos (`sin_miper` | `faltante` |
  `desactualizado` | `vigente`, más `vencido`). No hay campo "deriva de la MIPER
  vX": el sistema no puede leer el PDF para verificarlo y un campo así se
  desincroniza al publicar una MIPER desde otra pantalla.
- **`aprobadoPorRepresentanteLegal(ptpDoc, tenant.reglas.representanteLegal)`** —
  la aprobación es la **firma real** del representante legal sobre el documento
  (`SignaturesTable`), no una declaración.

⚠️ `Backend/lib/ptp.js` **no tiene consumidor en el backend** (el estado se deriva
en el cliente). Existe como la única implementación con tests y como base de las
alertas programadas de vencimiento cuando se construyan. Si esa idea se descarta,
el archivo y su test deberían borrarse.

> **Decisión de producto (2026-09-07): la plataforma no genera documentos
> normativos.** MIPER, PTP, Política SST, Reglamento y procedimientos los redacta
> la empresa; el sistema los custodia, asigna y hace firmar. Sí genera **registros
> de lo ocurrido dentro de la plataforma** — el acta de una actividad
> (`reporteActividadPdf.ts`), el Registro Art. 72 y el Informe Art. 71
> (`RegistroService`) —, porque nadie más puede producirlos.

### 4.6.4 Registros de ejecución (`DS44_DO_REGISTROS_EJECUCION`)
Cuarta categoría de la fase HACER, distinta de las tres que ya existían: los
**procedimientos** son el texto que la empresa redacta una vez, los **registros de
gestión** son read-models derivados de datos del sistema, los **eventos
sobrevinientes** ocurren solo ante el hecho — y esto es la **evidencia documental de
que algo se ejecutó**, que solo puede llegar subida por la obra.

Cubre los ítems 28, 29, 53 y 25 del FUF: acta del ensayo del plan de emergencias
(Art. 19), registro de reuniones de coordinación (Art. 20), evidencia de publicación
del mapa de riesgos (Art. 62) y registro de consulta a los representantes (Art. 17).
En los cuatro casos el *procedimiento* ya existía; lo que faltaba era el acta.

- Son `multiple`: el hecho se repite (un ensayo por año) y cada ocurrencia se
  acumula, no reemplaza a la anterior. La fila despliega el historial completo.
- `vigenciaMeses` marca la caducidad de la evidencia y se mide contra
  **`doc.fecha`** (cuándo ocurrió el hecho), no contra `createdAt`: un acta de un
  simulacro del año pasado subida hoy no renueva nada. Un registro vencido **no
  cuenta** en el % de cumplimiento HACER.
- El campo `fecha` se agregó al documento en `documents/handler.js` (create +
  `allowedFields`) y el modal lo pide como "Fecha del hecho" solo para estos tipos
  (`esRegistroEjecucion`).
- El ítem 56 (autorización a exámenes, Art. 68) NO va acá: es de alcance **persona**
  y se resolvió como un tipo más de `WorkerEvidencias`, que ya era un mecanismo
  genérico de evidencias reutilizables entre obras.

⚠️ El backend valida `DOCUMENT_TYPES` (`documents/handler.js`) y rechaza cualquier
tipo que no esté ahí. **Ese es el espejo real de los tipos documentales**, no
`lib/ds44.js`: los catálogos de fase (`DS44_PLAN_DOCS`, `DS44_DO_*`) viven **solo en
el frontend**.

### 4.6.5 Constancia de difusión (`utils/difusion.ts` + `EventBus`)
El DS 44 no se conforma con que el documento exista: obliga a informarlo a los
**representantes de las personas trabajadoras** — comité paritario, delegado,
dirigentes sindicales (Art. 7 inc. 9 para la MIPER, Art. 8 inc. 3 para el PTP,
Art. 57 inc. 2 para el Reglamento). Ninguno de esos es un `rol` de PersonasTable:
son cargos electos que viven en la estructura preventiva.

- **`EventBus.resolverRepresentantesSST(tenantId, obraId)`** devuelve los
  `personaId` de los integrantes activos de los órganos **vigentes**. Consulta dos
  ámbitos —los de la empresa aplican a todas las obras, los de la obra son propios
  de ella— porque el conteo del Art. 23 es por lugar de trabajo. Un órgano vencido
  no notifica. Nunca bloquea la publicación: si la estructura falla, el aviso sale
  igual a la línea de mando.
- `onDocumentVersionUpdated` pasó a tener **tres** grupos: línea de mando (gestión),
  representantes (información, no se les pide firmar) y firmantes previos
  (re-firma), con deduplicación en cascada.
- **`EventBus.registrarDifusion`** escribe `doc.difusiones[]` con a quién se informó
  y cuándo. Va en el documento y no en tabla aparte porque la constancia solo tiene
  sentido junto a la versión que se difundió. El fiscalizador pide la prueba, no la
  capacidad de notificar.
- En la UI, los tipos de `DS44_REQUIEREN_DIFUSION` muestran `Sin constancia de
  difusión` / **`Difundido sin representantes`** / `Informado a N el DD/MM`. El del
  medio es exactamente el incumplimiento parcial que el FUF marca en los ítems 4 y 11.
- `estadoPlazoReglamento` (Art. 57 inc. 2, 30 días de anticipación) **está escrita
  pero sin conectar**: falta un campo de fecha de entrada en vigencia. El ítem 50
  queda a medias a propósito — destinatarios sí, plazo no.

### 4.6.6 Versionado de documentos corporativos (FUF 51) — sin UI todavía
`REGLAMENTO_INTERNO` y `POLITICA_SSO` **no son documentos de obra**. En
`ObraDetalle.tsx`, `TENANT_LEVEL_PLAN_KEYS` los renderiza como un **espejo de solo
lectura** (`tenantLevel: true`, sin `documentId`), y su archivo maestro es una
plantilla del catálogo de cargos del tenant — ni siquiera un Document.
`createOnboardingDocument` reparte **una copia por persona** (`clasificacion:
'empresa'`).

Por eso no hay un `documentId` único al que versionar, y `POST
/documents/corporativo/nueva-version` versiona **las N copias a la vez**: archiva
cada versión anterior, resetea todas las asignaciones a `pendiente` (la re-firma del
Art. 57 inc. 5) y emite **una sola** notificación consolidada — el hecho que se
comunica es que cambió el Reglamento, no que cambiaron N archivos.

⚠️ **El endpoint no tiene punto de entrada en la UI.** El lugar natural es
`/cargos-onboarding`, donde se sube la plantilla maestra. Hasta que se agregue, el
ítem 51 no está cerrado.

### 4.6.7 Requisitos con firmas pendientes: "Pendiente de firma"
El motor de completitud (`lib/completitud.js`, `evaluarCompletitud`) aplica una regla
común a todas las definiciones: si el documento vigente que acredita un requisito tiene
firmantes asignados que no han firmado, un requisito que la definición daba por
**Cumplido** pasa a **Parcial** con `pendienteFirma: true`, `cargar: null` y la acción
`recordar_firmas` (de quién falta). Las firmas asignadas son la constancia (que se
informó, que se asistió): sin ellas el documento no acredita lo que dice.

- Pesa medio punto, como cualquier Parcial, y frena el auto-avance de fase.
- Un documento **sin** firmantes asignados no cambia: sigue Cumplido con el archivo.
- Un Parcial por **otra** causa (p. ej. ítem 53 sin evidencia de publicación) no se
  marca `pendienteFirma` aunque el documento tenga firmas por recoger.
- Los ítems 9 (representante ya solicitado) y 19 (asistentes que no firman) lo marcan
  desde su propia definición.
- La etiqueta "Pendiente de firma" es la misma en pantalla (`etiquetaRequisito`,
  `utils/etiquetaEstado.ts`) y en el FUF exportado (`completitud-export.js`); las
  listas tienen un filtro aparte para él, fuera de "Incompleto".

### 4.7 Firmas digitales (`lib/services/FirmaService.js`) — Strategy Pattern
4 estrategias de validación:
- **PIN**: verifica PIN contra `pinHash` (hasheado con `personaId`). Método principal.
- **OFFLINE**: valida `timestampLocal` + `offlineToken`; capturada sin red
  (IndexedDB en frontend) y sincronizada al reconectar.
- **PRESENCIAL**: registrada por un tercero (relator/supervisor).
- **BIOMETRICO**: stub, **no implementado**.

Cada firma se registra **inmutable** en `SignaturesTable` con `token`,
`personaId`, `tenantId`, RUT/nombre, `tipoFirma`, `referenciaId`, fecha/horario/
`timestamp`, `ipAddress`, `metodoValidacion`, `estado` (`valida`|`disputada`|
`anulada`). Verificable por token (`GET /signatures/verify/{token}`).

> **⚖️ Consulta legal PENDIENTE (no tocar):** La validez jurídica del PIN como
> firma electrónica ante un fiscalizador DS 44 está en evaluación con la Dirección
> del Trabajo (acuerdo reunión CChC 2026-06-10). **No modificar la implementación
> de `FirmaService`** (PIN + token + IP + timestamp en `SignaturesTable`) hasta
> tener respuesta oficial. Aplica a firmas de documentos, firma asistida, firma
> cruzada de relator (CAPACITACION_SST) y validación de entregas de EPP.

### 4.8 Entrega de EPP (`lib/services/EppService.js`) — Art. 13
**Decisión reunión 2026-06-10:** la entrega de EPP **no** puede ser autodeclarada
por el trabajador. Flujo obligatorio:
1. Un **validador** (bodega/supervisor/prevencionista) crea la entrega.
2. Confirma la capacitación de uso (Art. 13, mín. 1 hora).
3. Valida la entrega (`validacion.estado = 'validado'`).
4. Recién entonces el trabajador **firma la recepción con PIN** (bloqueado hasta
   el paso 3, guard en `documents sign`/`sign-assisted`).
Historial dinámico de EPP por trabajador (insumo de investigaciones de accidentes).
Motivos de reposición: desgaste, pérdida, accidente, cambio_talla, otro.

### 4.9 Actividades: asistencia, cierre, atraso y alertas (§3 y §6 del checklist)
Sobre el módulo de actividades (`handlers/activities/handler.js` + `Frontend/src/pages/Activities.tsx`):

- **Estados:** `borrador → programada → completada | cancelada`. **No se usa `en_curso`.**
  `borrador` lo crea `POST /activities/plan` (esqueleto mensual); `completada` es un
  **cierre explícito**, no un efecto de firmar.
- **Firmar todo el día, sin corte por hora:** `registerAttendance` **no** cierra la
  actividad ni sobrescribe `horaFin`. Se puede firmar durante todo el día de la
  actividad, incluso **después de cerrada** (rezagados); solo se bloquea `cancelada`/
  `borrador` y el tramo previo a `horaInicio` (frontend `esFirmable`).
- **Cierre explícito** vía `PATCH /activities/{id}` con `estado:'completada'` y guardas:
  exige **≥1 firma** y un **registro con contenido** (`registroTieneContenido`); fija
  `horaFin` = hora de cierre. Editar `planificacion`/`permisosTrabajo` sigue permitido
  aun cerrada (registro post-charla).
- **Reasignación de relator (reemplazos):** el `PATCH` acepta `relatorId` mientras la
  actividad **no tenga firmas** (con firmas → 409: el relator ya es parte del acta).
  Valida que la persona sea del tenant, mantiene el invariante `responsables[0] ===
  relatorId` (el saliente deja de ser responsable) y, si el borrador venía del plan,
  guarda **`relatorPlanificadoId`** = a quién lo asignaba originalmente. Ese campo es
  el que sostiene la trazabilidad del reemplazo y además **lo usa la idempotencia de
  `/activities/plan`** (`yaPlanificadas` indexa por `relatorPlanificadoId || relatorId`),
  para que re-generar el mes no recree el borrador del responsable original.
  El selector de relator vive en el modal "Nueva actividad" **y** en "Completar
  actividad planificada"; ambos se llenan con las personas de la obra, sin filtro por rol.
- **Atraso:** cada asistente guarda `atraso`/`minutosAtraso` = firma posterior a
  `horaInicio`. ⚠️ **Zona horaria:** `FirmaService` (no se toca) guarda `firma.horario`
  en **UTC**; el atraso y la "hora de firma" del reporte se calculan/muestran
  convirtiendo `firma.timestamp` a **America/Santiago** (`utils/reporteActividad.ts`),
  y el backend calcula el atraso con hora local de Chile.
  ⚠️ Por lo mismo, en el frontend **el "día de hoy" se calcula con `hoyISO()`**
  (`utils/seguimientoActividad.ts`), nunca con `new Date().toISOString().split('T')[0]`:
  en UTC el día salta ~20:00 hora de Chile y las charlas del día dejan de ser firmables.
- **Evaluación de aprendizaje (Art. 13.4 / 16):** una `CAPACITACION` puede llevar el
  bloque `evaluacion = { exigida, notaMinima: 70|90, escala, respaldo }`. El Art. 13.4
  no se conforma con que la capacitación se dicte: exige el registro de las
  evaluaciones, y hasta acá el `notaMinima` del kit se escribía en el catálogo y en el
  documento de onboarding (`personas-module/handler.js:288`) **sin que nadie lo leyera**.
  - ⚠️ **La plataforma NO toma la evaluación ni guarda notas por persona.** La rinde y
    la corrige el relator fuera del sistema; acá se custodia **un solo documento** con
    las evaluaciones de esa capacitación (`evaluacion.respaldo`: `fileKey`, `nombre`,
    `subidoPor`, `subidoEn`), subido con el presigned URL de S3 (`uploadsApi.uploadFile`,
    categoría `evaluaciones`) igual que las evidencias de incidentes. Es la misma
    decisión de producto del 2026-09-07 y el mismo criterio del PTP: el sistema no lee
    el archivo, solo afirma lo verificable sin abrirlo — que la capacitación exige
    evaluación, con qué nota mínima, y si el respaldo está cargado o falta.
  - Los valores de `notaMinima` son los dos del catálogo (`sanitizeCargoCatalog`): 70%
    general, 90% altura/SPDC. La actividad guarda el suyo en vez de ir a buscarlo al
    kit, así el acta dice contra qué exigencia se midió aunque el catálogo cambie
    después — y no hay que tocar los espejos `ds44.js`/`ds44.ts`.
  - La exigencia se declara **al crear** la capacitación; el respaldo se adjunta después
    por **`PATCH /activities/{id}`** con el bloque `evaluacion`. El PATCH escribe solo
    `evaluacion` y `updatedAt`: no toca asistentes ni firmas.
  - A diferencia del resto del contenido, la evaluación **no se congela con las firmas
    ni con el cierre**: la capacitación se corrige fuera del sistema y el documento
    llega días después. Omitir `respaldo` en el PATCH conserva el archivo actual;
    mandarlo en `null` lo quita. **No** se puede apagar `exigida` con un respaldo
    cargado (409): dejaría huérfano el documento que prueba la evaluación.
  - **Frontend:** `estadoEvaluacion(activity)` (`utils/reporteActividad.ts`) deriva
    exigencia + `tieneRespaldo`. El panel `components/actividades/EvaluacionActividad.tsx`
    vive en el modal de detalle (solo si `evaluacion.exigida`) y el acta PDF deja
    constancia de la exigencia y de si el respaldo está. ⚠️ El panel usa
    `puedeAdjuntarEval` (`canManage || relator`), **no** `puedeGestionar`: éste excluye
    el historial (`fecha < today`), lo que dejaría el respaldo sin forma de entrar al
    día siguiente de la charla.
- **Duración de capacitaciones (FUF 18 y 23):** el DS 44 le fija un piso de horas —
  1 hora para el uso de EPP (Art. 13 inc. 3) y 8 horas para prevención de riesgos
  (Art. 16 inc. 1 letra d)—. Hasta acá esos mínimos vivían en el **título** del ítem
  del kit ("Capacitación SST 8 horas") sin que nadie los verificara.
  - Bloque `duracion = { minimaMin, declaradaMin, respaldo }`, espejo exacto de
    `evaluacion`. `minimaMin` se deriva del subtipo (`DURACIONES_MINIMAS`) y se
    guarda **en la actividad**, no se busca en el catálogo, para que el acta diga
    contra qué mínimo se midió aunque el catálogo cambie después.
  - ⚠️ **La duración NO se deriva del reloj.** Se intentó primero con
    `horaFin - horaInicio` y estaba mal por dos razones: al cerrar una actividad el
    backend **sobrescribe `horaFin` con la hora del cierre**, así que el reloj mide
    cuánto tardaron en apretar el botón; y una capacitación dictada por un OAL
    externo no pasa por la plataforma y habría quedado marcada como incumplida.
    Se declara lo que dice el certificado y se custodia el certificado — el mismo
    criterio del PTP y de la evaluación.
  - Como la evaluación, **no se congela con las firmas ni con el cierre**: el
    certificado llega días después. Corregir las horas no borra el respaldo.
  - En el cumplimiento DS44 una capacitación sin horas declaradas **no cuenta como
    completa**. Retrocompatible: las actividades anteriores no tienen el bloque y
    `estadoDuracion` devuelve `null`; a esas no se les exige nada.
- **Semáforo/vencidas (§6, ítems 1 y 6):** `Frontend/src/utils/seguimientoActividad.ts`
  → `estadoSeguimiento(actividad)` = verde/amarillo/rojo (rojo = **vencida**: no
  completada/cancelada con `fecha < hoy`). Derivado en cliente (no cambia estado en DB);
  aplicado en calendario (anillo rojo), tarjeta de hoy e historial.
- **Pendientes de firmar + ausencias (§6, ítems 3, 4, 5):** panel en Activities que
  cruza convocados × firmados de las charlas de hoy (`construirFilasAsistencia`) y lista
  quién falta. Los **ausentes** (`AusenciasTable`, ver §8) se excluyen del rojo. UI para
  marcar/quitar ausente con motivo (permiso/licencia/falta/vacaciones/otro).
- **Alertas programadas (§6, ítems 2 y 4-push):** `handlers/scheduler/handler.js`
  (`checkActivityAlerts`, EventBridge `rate(30 minutes)`) avisa **al inbox** de los
  responsables (`senderRol='system'` + prioridad `normal`) cuando una charla
  superó su `horaFin` sin cerrarse, y a mediodía (12:00–12:30 Chile) si aún hay
  convocados sin firmar (excluye ausentes). **Idempotente** por día (flags en
  `activity.alertas.{horaLimiteAvisada,mediodiaAvisada}`).

### 4.10 Incidentes y hallazgos (el caso)

El caso es el reporte más sus papeles y vive dentro del incidente (tabla `Incidents`).
Las decisiones y su historia están en `docs/incidentes-rediseno.md`.

**Piezas.**

- `Backend/lib/casos.js` ↔ `Frontend/src/utils/casos.ts` (**espejo**): tipos, gravedades,
  topes, papeles que exige cada tipo, avance, pendientes de cierre y siguiente paso.
  `Backend/tests/casos.test.js` corre los dos con los mismos casos.
- `Backend/lib/casos-servidor.js` (sin espejo): lectura de datos antiguos (medidas sin
  número, `viewedBy` como conjunto), resumen sin datos personales y reglas de cierre.
- `Backend/lib/incidentes-lectura.js`: lectura paginada de los casos de una empresa; la
  usan el repositorio de incidentes y el módulo de estructura (ítem 66 del FUF).
- `Backend/lib/auth/permisos-empresa.js`: permisos efectivos según los roles de la empresa.
  `tenantParaPermisos` cae a los permisos por defecto si no puede leerla (aviso de un
  reporte nuevo); `tenantParaPermisosEstricto` responde 503 (decidir quién puede quedar a
  cargo).

**Ciclo.** Reportar → clasificar → juntar papeles → cerrar (y reabrir con motivo).

- Un incidente o accidente usa `estado`: `reportado` → `en_investigacion` (al clasificar)
  → `cerrado`.
- Un hallazgo usa `gobernanza.estadoCierre`: `abierto` → `en_proceso` → `cerrado`.
- La clasificación se deriva del tipo. Se cambia con `triaje` o `calificar-accidente`.
- Cerrar exige el caso clasificado, los papeles que exige su tipo y un comentario.
- Un caso cerrado solo admite: reabrirlo, subir papeles y marcar como completada o
  verificada una medida antigua. Uno anonimizado (`anonimizadoEl`) no admite escrituras.
- Las escrituras del caso llevan bloqueo optimista sobre `updatedAt` (409 si cambió).
  Marcar como visto no toca `updatedAt`.

**Rutas** (`/incidents/{proxy+}`, una sola Lambda). «Leer el caso» = tener
`incidentes.historial` o ser quien lo reportó; quien no puede leerlo recibe 404.

| Ruta | Quién |
|---|---|
| `POST /incidents` | Sesión (hallazgo); incidente o accidente, `incidentes.reportar` |
| `GET /incidents`, `GET /incidents/{id}` | Leer el caso. Sin historial: solo lo propio y sin los datos del afectado |
| `POST /incidents/{id}/viewed` | Leer el caso |
| `GET /incidents/stats`, `GET /incidents/analytics` | Sesión (el permiso `incidentes.estadisticas` lo aplica la interfaz) |
| `POST /incidents/upload-evidence`, `POST /incidents/{id}/evidencias` | Quien reportó o `incidentes.reportar`; caso abierto |
| `PUT /incidents/{id}`, `/gobernanza`, `/flash-completar`, `POST /investigations` | Leer el caso y `incidentes.reportar`; caso abierto. Cerrar por gobernanza exige además `incidentes.calificar_accidente` |
| `PUT /incidents/{id}/medidas/{numero}` | Leer el caso y `incidentes.reportar` (solo medidas antiguas) |
| `PUT /incidents/{id}/calificar-accidente`, `/triaje`, `/cerrar`, `/reabrir` | Leer el caso y `incidentes.calificar_accidente` |
| `POST /incidents/{id}/documents` y `/documents/confirmar` | Leer el caso y `incidentes.reportar` (también en un caso cerrado) |
| `GET /incidents/{id}/documents` y `/documents/{papelId}/enlace` | Leer el caso y `incidentes.historial` |
| `PUT /incidents/{id}/documents/{papelId}/anular` | `incidentes.reportar` e `incidentes.historial`; caso abierto |
| `GET /incidents/casos-resumen?obraId=` | `incidentes.historial`; sin nombres, relato ni archivos |

**Repositorio.** La carpeta «Incidentes y hallazgos» (`components/repositorio/`, solo con
`incidentes.historial`) lista los casos con `casos-resumen` y, al desplegar uno, pide
`GET /incidents/{id}/documents` (papeles, informe firmado y `fotos` como enlaces firmados).
Se descarga por `…/documents/{papelId}/enlace`. Reutiliza `ListaPapeles` y `VisorDeFotos`.

Fuera del módulo: `POST /obras/{id}/investigaciones/{incidentId}/cerrar` (informe Art. 71
firmado con PIN; `incidentes.calificar_accidente`, mismas reglas de cierre),
`GET /obras/{id}/medidas-correctivas` (solo medidas antiguas),
`GET /personas?conPermiso=incidentes.historial` (quién puede quedar a cargo) y
`GET /personas?minimo=1` (elegir al afectado). El reporte rápido por QR
(`POST /incidents/quick-report`) ya no existe.

Ninguna respuesta del módulo incluye `papeles` ni `documentos` del incidente: se quitan al
serializar. La lista de papeles sale solo por `GET /incidents/{id}/documents`.

**Acceso a archivos.**

| Archivo | Clave | Cómo se entrega |
|---|---|---|
| Fotos del caso | `tenants/{t}/incidentes/{id}/{uuid}.{ext}` | Enlaces firmados en `GET /incidents/{id}` y en `GET /incidents/{id}/documents` |
| Papeles | `tenants/{t}/incidentes/{id}/papeles/…` (y `{id}/documents/…` los antiguos) | `…/documents/{papelId}/enlace`, 15 minutos; DIAT y DIEP quedan en la auditoría de salud |
| Informe Art. 71 | `tenants/{t}/registros/{obraId}/investigaciones/{documentId}.html` | Desde el caso (auditado); también por documentos y `/uploads`, solo con `incidentes.historial` |

- `/uploads/download-url`, `/uploads/batch-download-urls`, `/uploads/lectura` y
  `/uploads/confirm` aplican el mismo control (`puedeLeerClave`): 404 para fotos y papeles
  de casos, para claves de otra empresa y para archivos de salud ajenos sin
  `persona.vigilancia_salud`; una clave sin el prefijo de la empresa solo si un documento
  propio la referencia. Un archivo que no coincide con su huella responde 409 (en el lote,
  queda sin enlace). Un archivo recién subido, todavía sin documento, se puede confirmar.
- `/uploads/confirm` además nunca confirma un informe de investigación: lo escribe el
  servidor.
- La descarga firmada de documentos responde 404 ante fotos, papeles, claves de otra
  empresa y el informe sin `incidentes.historial`.
- Crear, editar o versionar un documento rechaza una clave `tenants/` de otra empresa y una
  `general/` que ningún documento propio referencie.

---

## 5. Módulos backend (`Backend/handlers/`)

| Carpeta | Estilo | Responsabilidad |
|---|---|---|
| `tenants-module/` | itty-router `{proxy+}` | Onboarding tenant, roles, cargos, branding, config |
| `obras-module/` | itty-router | CRUD obras, fases, asignación de equipo, plantillas onboarding |
| `personas-module/` | itty-router | CRUD personas, carga masiva, enrolamiento, transferencia entre obras, currículum/historial |
| `auth/` | por-endpoint | login, change/forgot/reset-password, logout, me, validate-token |
| `documents/` | por-endpoint | CRUD, **nueva-version** (versionado de procedimientos + notificación a la línea de mando, §4.6.1), **corporativo/nueva-version** (versiona las N copias del Reglamento/Política, §4.6.6), assign, sign, sign-bulk, sign-assisted, download-firmado, stamp |
| `signatures/` | por-endpoint | crear firma, enrolamiento, verify por token, disputas/resolución |
| `signature-requests/` | por-endpoint | solicitudes de firma, pendientes/historial por worker, stats |
| `activities/` | por-endpoint | charlas, capacitaciones; planificación mensual (`plan`), edición/cierre/**reasignación de relator** (`patch`), registro de asistencia, respaldo de **evaluaciones** (vía `patch`), stats (ver §4.9) |
| `ausencias/` | por-endpoint | permisos/ausencias del día por obra/fecha (control de asistencia §6): `POST/GET/DELETE /ausencias` |
| `scheduler/` | schedule (EventBridge) | Lambda programada (cada 30 min) de alertas de asistencia al inbox: charla vencida sin cerrar y pendientes de firmar a mediodía (ver §4.9) |
| `incidents-module/` | itty-router `{proxy+}` | reporte, clasificación, papeles, cierre y estadísticas de incidentes y hallazgos (§4.10) |
| `surveys/` | por-endpoint | encuestas, respuestas |
| `inbox-module/` | itty-router | mensajería interna + notificaciones |
| `uploads/` | una Lambda con enrutador (`enrutar`) | presigned URLs S3 (upload/download/batch), confirm, delete, lectura en voz alta; control de acceso en §4.10 |
| `ai/` | por-endpoint | transcripción de audio (dictado del relato de un incidente) |
| `suggestions/` | por-endpoint | buzón de sugerencias |
| `notifications/` | por-endpoint | envío de emails (welcome, test) |

### Endpoint de IA
`POST /ai/transcribe` (audio → texto) es el **único** que queda: se usa para dictar
el relato al reportar un incidente. El asistente de IA —chat, MIPER, matriz de
riesgo, plan de prevención, charla diaria y análisis de incidentes— se descartó
como proyecto y se retiró en el commit `e9b0d89`.

> **La fuente de verdad de los endpoints es `Backend/serverless.yml`.** Ahí están
> todas las rutas con su método HTTP y handler.

---

## 6. Servicios de negocio (`Backend/lib/services/`)

- **`TenantService.js`** — onboarding, config, roles, cargos del tenant.
- **`PersonaService.js`** — gestión de personas, enrolamiento, asignaciones.
- **`ObraService.js`** — obras, fases físicas + ciclo Deming, cumplimiento DS44.
- **`FirmaService.js`** — firmas (Strategy Pattern PIN/OFFLINE/PRESENCIAL/BIO). *No tocar (consulta legal).*
- **`EppService.js`** — entrega EPP validada Art. 13 (flujo de 4 pasos).
- **`RegistroService.js`** — registros/trazabilidad.
- **`PdfStampingService.js`** — estampado de firmas en PDF (pie de firma).
- Modelos: `lib/models/{Tenant,Obra,Persona}.js` (entidades con métodos de dominio,
  p.ej. `obra.getFaseSiguiente()`).
- `lib/health/healthSurvey.js` — encuesta de salud.

---

## 7. Frontend — páginas y rutas (`Frontend/src/App.tsx`)

Rutas públicas: `/login`, `/recuperar-clave`, `/restablecer-clave`,
`/register-admin`, `/onboarding` (TenantOnboarding), `/unauthorized`, `/equipo`,
`/about`.

Rutas protegidas (con `ProtectedRoute` + `requiredPermission`):
- `/` Dashboard
- `/personas`, `/personas/nueva`, `/personas/carga-masiva`, `/personas/:rut` (WorkerDetail)
  — `/workers` y `/users` redirigen a `/personas` (legacy)
- `/obras`, `/obras/nueva`, `/obras/:obraId` (detalle), `/obras/:obraId/equipo`
- `/cargos-onboarding` (CargosOnboarding — editor de kits DS44 por cargo)
- `/documents`, `/documents-repository`
- `/surveys`, `/incidents`, `/incidents/reportar`, `/incidents/:id` (página del caso), `/activities`
- `/signature-requests`, `/my-signatures`
  — `/offline-signatures` se eliminó el 19 de septiembre de 2026 junto con
    `POST /signature-requests/offline-batch`: recolectaba PIN en claro en el
    dispositivo y los mandaba en lote. Lo reemplaza el vale de un solo uso.
- `/inbox`
- `/mi-empresa` (config empresa: roles, cargos, identidad/branding)
- `/enroll-me` (auto-enrolamiento), `/crear`, `/settings`, `/change-password`

Componentes de dominio destacados: `SignaturePad`, `PinInput`, `SignatureModal`,
`FirmaAsistidaModal`, `RiskMatrixVisual`, `MIPERVisual`, `ObraProgressCard`,
`ObraAplicabilidadKit`, `ObraPlantillasOnboarding`, `WorkerEvidencias`.

> `ObraAplicabilidadKit` y `ObraPlantillasOnboarding` estuvieron **huérfanos** entre
> los commits `370f20d` y `38894d3`: el backend seguía leyendo
> `obra.aplicabilidadKit` y `obra.plantillasOnboarding` en `runOnboardingForObra`,
> pero ninguna pantalla los escribía. Se remontaron al inicio de la fase HACER de
> `ObraDetalle`. Las obras creadas en ese lapso los tienen vacíos.

---

## 8. Datos: tablas DynamoDB (según `serverless.yml`)

Todas `PAY_PER_REQUEST`. Nombre real: `${service}-{tabla}-${stage}`.

| Tabla | PK / SK | GSIs | Notas |
|---|---|---|---|
| **Tenants** | `PK=TENANT#{id}` / `SK=METADATA#{id}` | slug-index, status-index | Empresas cliente |
| **Obras** | `PK=TENANT#{id}` / `SK=OBRA#{obraId}` | obraId-index | Query por tenant sin Scan |
| **Personas** | `PK=TENANT#{id}` / `SK=PERSONA#{id}` | personaId-index, email-index, tenantRut-index | Identidad unificada |
| **Documents** | `PK=documentId` | tenantId-index | clasificación obra/diario; `version` + `versiones[]` (historial de procedimientos, §4.6.1) |
| **Activities** | `PK=activityId` | tenantId-index | charlas/capacitaciones; `alertas.*` para el scheduler y `evaluacion.respaldo` (§4.9) |
| **Ausencias** | `PK=tenantId` / `SK={obraId}#{fecha}#{personaId}` | — | permisos/ausencias del día (§4.9, §6). Query por `begins_with(sk, "{obraId}#")` |
| **Incidents** | `PK=incidentId` | tenantId-fecha-index | reportes |
| **Signatures** | `PK=signatureId` | requestId-index, tenantId-index, personaId-index | **inmutable** |
| **SignatureRequests** | `PK=requestId` | tenantId-index | solicitudes de firma |
| **Surveys** | `PK=surveyId` | tenantId-index | encuestas |
| **Inbox** | `PK=recipientId` / `SK=messageId` | senderId-createdAt-index | mensajería |
| **Sessions** | `PK=sessionId` | — | + `ttl` (TTL automático) |
| **Suggestions** | `PK=suggestionId` | tenantId-createdAt-index | buzón |

Ver el detalle de campos en `ARCHITECTURE.md` (base, con algunas evoluciones ya
reflejadas aquí). Estructura S3: dos buckets (`evidencia`, con bloqueo de objetos, y
`trabajo`); las claves son `tenants/{tenantId}/{carpeta}/…` y la carpeta decide el bucket
(`lib/almacenamiento.js`).

---

## 9. Notas operativas y convenciones

- **Idioma:** todo en español (chileno, formal pero accesible). Nombres de dominio
  en español (obra, cargo, persona, firma, faseDeming); código/vars pueden mezclar.
- **`tenantId` del JWT, nunca del body.** Regla de seguridad transversal.
- **Archivos espejo** (`ds44`, `permissions`) front↔back: sincronizar siempre.
- **No modificar `FirmaService`** hasta resolver la consulta legal del PIN.
- **La plataforma es un repositorio, no un autor.** Reafirmado por el equipo el
  2026-09-09: si algo se puede acreditar con un archivo subido y firmas, así se
  resuelve. No se generan documentos normativos ni se miden hechos que ocurren fuera
  del sistema (ver §4.9, duración de capacitaciones, por un caso donde derivar del
  reloj fue el error). La excepción siguen siendo los **registros de lo ocurrido
  dentro de la plataforma**: acta de actividad, Registro Art. 72 e Informe Art. 71.
- **README/ARCHITECTURE parcialmente desactualizados:** describen una versión más
  antigua (p.ej. tablas "Users"/"Workers" separadas, módulos sin cargos DS44).
  El código real usa Persona unificada, kits DS44 por cargo, ciclo Deming, y
  permisos granulares por tenant. **Confía en el código.**
- **Manual de usuario:** ya **no** es VitePress. Vive dentro del frontend como un
  módulo React (`Frontend/src/manual/`: react-markdown + minisearch), con el contenido
  en `Frontend/src/manual/content/**/*.md` y la navegación en
  `Frontend/src/manual/manualNav.ts`. Se sirve en la ruta `/manual/*` (lazy chunk
  aparte, ver `App.tsx`), a pantalla completa fuera del shell de la app.
  ⚠️ `Frontend/manual-src/` quedó como resto vacío de la versión VitePress: **no editar
  ahí**. `DOCS_AGENT_PROMPT.md` es el prompt que generó la primera versión. **33 páginas**
  en 4 secciones: `guia-inicio/`, `ds44/` (fases y estados, documentos obligatorios, EPP,
  capacitaciones, firmas), `modulos/` (17 páginas, una por pantalla o módulo) y `roles/`
  (los 5 roles, con la tabla de permisos por defecto generada desde
  `DEFAULT_ROLE_PRESETS`), + la portada. Es **documentación de usuario final** (lenguaje
  no técnico). Se reescribió contra el código en octubre de 2026 (rama
  `docs/manual-usuario`): si cambias una pantalla, revisa su página. La ayuda contextual
  del header (`MANUAL_SECTION` en `components/Header.tsx`) lleva de cada ruta a su página.
  Capturas en `Frontend/public/manual-img/` (convenciones en su `LEEME.txt`).
  **El manual se filtra según los permisos de quien lo ve** (`manual/filtro.ts`,
  `FiltroManualProvider.tsx`): por permiso y no por nombre de rol, porque cada empresa
  ajusta sus roles. Solo oculta (menú, buscador, "En esta página" y la sección dentro de
  la página); nada se bloquea, una página oculta abierta por enlace se ve con un aviso.
  Interruptor "Mi rol / Todo el manual" (se recuerda en `localStorage`); sin sesión se ve
  todo. Página: `permiso` en `manualNav.ts`. Sección: envolverla, desde su subtítulo, en
  `:::: solo permiso.uno permiso.dos` … `::::` (cuatro dos puntos para no chocar con los
  avisos `:::`; basta con uno de los permisos; no se anidan).
- **Historia reciente relevante** (git): planificación diaria de charlas (spec, ver
  §11); onboarding por cambio de cargo (`reconcileCargoDocs`); permisos de
  asignación de docs; resumen de firmas que cuenta también firmados; transferencia
  de personas entre obras con historial/currículum; carga masiva con supervisor;
  parametrización de service dev/prod; multi-cargo.

## 11. Specs de diseño y estado de implementación

En `docs/superpowers/specs/` hay diseños **aprobados**. Los dos de actividades
(planificación diaria de charlas y planificación mensual/calendario) **ya están
implementados** (catálogos, bloque `planificacion`, `permisosTrabajo`, `plan`,
`patch`, calendario, reporte). Ver §4.9 para el comportamiento operativo vigente
(cierre, atraso, semáforo, ausencias, alertas) que evolucionó sobre esos specs.

- **`2026-07-23-planificacion-diaria-charlas-design.md`** — **IMPLEMENTADO**.
  Amplía el módulo de **Actividades** para la planificación diaria de charlas y el
  reporte post-charla:
  - Nuevo `Backend/lib/catalogos-actividad.js` con catálogos de fábrica
    (temas, recursos, riesgos, medidas) **configurables por tenant** en
    `tenant.reglas.catalogosActividad` (mismo patrón que cargos:
    `GET/PUT /tenants/{id}/catalogos-actividad`).
  - Bloque `planificacion` en la actividad (tema, recursos, riesgos, medidas,
    tipoTrabajo interior/exterior, clima, **protector solar** si es exterior,
    observaciones/participación) para tipos `CHARLA_5MIN` y `ART`.
  - `permisosTrabajo[]`: formularios estructurados con checklist para `ALTURA`,
    `ESPACIO_CONFINADO`, `TRABAJO_CALIENTE` (checklists fijos, no configurables).
  - Nuevo endpoint acotado `PATCH /activities/{id}` (solo `planificacion` y
    `permisosTrabajo`; nunca asistentes/firmas — auditoría intocable).
  - Reporte post-charla derivado (requeridos × asistentes, % asistencia) con
    descarga vía vista imprimible (`@media print` + `window.print()`), sin PDF
    en backend.
  - Nueva página `Frontend/src/pages/CatalogosActividad.tsx` (`/catalogos-actividad`,
    permiso `CARGOS_GESTIONAR`).
  - `REUNION_COMITE` y `SIMULACRO` ya están en el selector del frontend.
- **`2026-07-23-planificacion-mensual-calendario-actividades-design.md`** —
  **IMPLEMENTADO**: `POST /activities/plan` (esqueleto mensual → borradores por
  fecha×responsable, sin fines de semana), multi-responsable (`responsables[]`),
  `tipoTrabajo` = etapa constructiva, y `ActivityCalendar.tsx` (vista mensual).
- **`2026-06-18-rediseno-interfaces-operativas-design.md`** y su plan en
  `docs/superpowers/plans/`: rediseño de interfaces operativas (parcialmente aplicado).

### Estado del checklist de la reunión (§3 y §6)
El checklist operativo (planificación/charlas/firmas/alertas) se trabajó por
secciones. **§3 (firmas: cierre, rezagados, atraso) y §6 (semáforo, vencidas,
pendientes, ausencias, alertas programadas) están implementados** — ver §4.9.
El **versionado de documentos (§4)** ya está implementado para procedimientos:
nueva versión con re-firma obligatoria y notificación automática a la línea de
mando (ver §4.6.1). Pendientes conocidos fuera de §3/§6: fix responsivo
de firma en vertical (§7), módulo "comando" y vínculo cargo↔actividad (§8),
exportar reportes del dashboard (§9), FAQ/tutoriales (§10), PITR y salida de SES
del sandbox (infra).

### Estado del FUF (Formulario Único de Fiscalización del DS 44)

El **FUF** es la pauta con que la Dirección del Trabajo fiscaliza: 60 requisitos
numerados. El equipo lo usa como backlog, con columnas internas "Soporte del
sistema" y "Comentarios". Vive en un `.docx` fuera del repo (SharePoint del equipo).
Estado inicial: 23 FALTANTE, 8 CHECK PARCIAL, 11 CHECK, 18 FUERA DE ALCANCE.

**Reparto:** Adrean tomó los ítems 30-48 (estructura preventiva) y de los
transversales (4, 11, 25, 50, 51, 58) solo la capa de roles — que comité, delegado y
DPR existan y sean consultables como destinatarios. La difusión en sí es del otro
lado. Ver `Backend/auditoria/` para su levantamiento.

**Cerrados por Adrean (commit `c7db5a4`):** 30, 31, 32, 34-41, 46, 47, 48 —
módulo de estructura preventiva con tabla propia (`EstructuraPreventivaTable`) y 13
tipos documentales nuevos.

**Cerrados en este lado:** 26, 28, 29, 53, 56 (§4.6.4) · 4, 11, 25 (§4.6.5) ·
8, 9, 49 (fase ACTUAR con estado derivado) · 18, 23 (§4.9, duración).

**Abiertos:**
- **1** — carpeta única del SGSST (Arts. 22, 64). Sin tocar.
- **50** — a medias: destinatarios sí, el plazo de 30 días no (§4.6.5).
- **51** — backend listo, **sin punto de entrada en la UI** (§4.6.6).
- **58** — el comentario del FUF ("verificar cargas, cambios de cargos y los motivos
  de cambios") no calza obviamente con el Art. 70; falta aclararlo con el equipo.
- **60** — `RegistroService` está construido y enchufado; falta la auditoría que el
  propio comentario pide.
- **46 inciso e** — Adrean lo dio por cerrado, pero `RegistroService.calcularIndicadores`
  **no segmenta por sexo**. `incidents.repository.js` ya guarda `trabajador.genero` y
  los indicadores no lo usan. ⚠️ **Límite compartido:** los ítems 46/47 (de Adrean) y
  el 60 corren sobre el mismo `RegistroService`. Acordarlo antes de tocarlo.

### La fase ACTUAR ahora deriva estado (FUF 8, 9 y 49)
`DS44_ACT_ACTUALIZACIONES` era una lista estática de cinco títulos con un botón: no
decía si la MIPER cambió, si el PTP quedó fuera de plazo ni hace cuánto no se revisa
el Reglamento — literalmente el reparo del FUF ("está en la fase ACTUAR pero no
lleva a nada"). Toda la lógica ya existía (`estadoPtp`,
`aprobadoPorRepresentanteLegal`, `revisionVencida`), solo no se consultaba ahí.
Ahora cada fila trae badge `Sin documento` / `Vencida` / `Al día`, y el catálogo
declara `revisionMeses` (Reglamento 12, capacitación 24).

⚠️ El botón "Revisar documento" apuntaba a `/documents`, **ruta que no existe** (solo
`/documents-repository`): caía en el catch-all `path="*"` y devolvía al dashboard.
Ahora cambia a la fase PLAN de la misma obra, donde esos documentos ya están.

---

## 10. Cómo empezar a trabajar (para el siguiente modelo)

1. **¿Endpoints?** → `Backend/serverless.yml` (fuente de verdad).
2. **¿Reglas DS44 / cargos / EPP / kits?** → `Backend/lib/ds44.js`
   (y su espejo `Frontend/src/utils/ds44.ts`).
3. **¿Quién puede hacer qué?** → `Backend/lib/permissions.js`
   (y `Frontend/src/permissions.ts`), rutas en `Frontend/src/App.tsx`.
4. **¿Lógica de negocio?** → `Backend/lib/services/*.js`.
5. **¿Modelo de datos?** → `ARCHITECTURE.md` + tabla §8 de este doc.
6. **¿Una vista/flujo del usuario?** → `Frontend/src/pages/*.tsx` +
   `Frontend/src/api/*.api.ts`.
7. **Antes de tocar firmas o EPP:** leer §4.7 y §4.8 (restricciones legales/proceso).
```

## Papelera

Eliminar un incidente, un documento sin firmas o una encuesta lo oculta sin borrarlo. Los documentos eliminados quedan en la partición `PAPELERA#<tenant>`. Rutas: `POST /incidents/{id}/eliminar`, `PUT /incidents/{id}/restaurar`, `GET /incidents/papelera` y `/tenants/papelera`. Detalle en [`papelera.md`](papelera.md).
