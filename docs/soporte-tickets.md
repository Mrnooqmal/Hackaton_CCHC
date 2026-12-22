# Tickets de soporte

Canal para que las constructoras reporten fallas durante la marcha blanca, con la
prioridad derivada de dos preguntas y los plazos contados en horas hábiles de
Chile.

| | |
|---|---|
| Backend | `Backend/handlers/soporte/handler.js`, `Backend/lib/soporte/plazos.js` |
| Frontend | `Frontend/src/components/soporte/`, `Frontend/src/context/SoporteContext.tsx`, `Frontend/src/pages/MisTickets.tsx` |
| Rutas | `POST /soporte/tickets`, `GET /soporte/tickets` |
| Tabla | `SOPORTE_TABLE` (`BuildAndServe-soporte-<stage>`), índice `tenantId-recibidoEl-index` |
| Pruebas | `Backend/tests/soporte-plazos.test.js`, `soporte-tickets.test.js`, `soporte-casilla.test.js` |
| Vista previa | `Backend/scripts/vista-previa-ticket.js` |

---

## 1. Qué promete, y qué no

Promete tres cosas que son ciertas al escribirlas y siguen siéndolo para siempre:
**que el ticket se recibió, con qué prioridad, y hasta cuándo nos comprometimos a
responder.**

**No promete un estado.** Durante la marcha blanca el soporte se atiende por
correo y nadie va a volver a la pantalla a mover un estado. Un ticket que dice
«en curso» tres semanas después es peor que no decir nada: quien lo abrió concluye
que nadie lo leyó y deja de usar el canal. Por eso la lista de reportes no tiene
columna de estado. El estado llega cuando exista la consola que pueda mantenerlo
al día.

## 2. El hueco del P1, dicho en voz alta

P1 es «la aplicación no abre, ningún trabajador puede firmar». **Un formulario
dentro de la aplicación no sirve para avisar que la aplicación no abre.**

El P1 de verdad va a llegar siempre por WhatsApp o correo, y está bien que así
sea. Así que el formulario cubre bien P2, P3 y P4, y para P1 su trabajo es
**avisar**: cuando alguien responde «nadie puede trabajar», la pantalla le muestra
los canales directos antes de enviar, y manda el ticket igual por si la aplicación
sí carga.

## 3. Las dos preguntas

Quien reporta **no elige la prioridad**. Si se la dejas elegir, todo es P1 y la
tabla de plazos no significa nada. Responde dos preguntas y el servidor la deriva.
Lo que venga en el cuerpo de la petición como `prioridad` se ignora: si el cliente
pudiera fijarla, cualquiera se pondría primero en la fila.

**¿Puedes seguir trabajando?**

| Respuesta | `bloqueo` |
|---|---|
| No, y creo que nadie más tampoco | `nadie_trabaja` |
| No, esta función no me deja seguir | `funcion_caida` |
| Sí, dando una vuelta más larga | `con_rodeo` |
| No hay falla: es una duda o una idea | `sin_falla` |

**¿A quiénes afecta?** — solo se pregunta en los dos primeros casos:
`obra_completa`, `varias_personas`, `solo_yo`.

### La derivación

| Bloqueo | Alcance | Prioridad |
|---|---|---|
| Nadie puede trabajar | Toda la obra | **P1** |
| Nadie puede trabajar | Varias personas o solo quien reporta | **P2** |
| Una función no deja seguir | cualquiera | **P2** |
| Se puede, dando una vuelta | — | **P3** |
| No hay falla: duda o idea | — | **P4** |
| *Fuera del catálogo* | — | **P3** |

P1 exige **las dos cosas**: que nadie pueda trabajar *y* que alcance a la obra
completa. Es la definición de la tabla de soporte. Un bloqueo total que afecta a
una sola persona es grave, pero no detiene una obra: es P2.

Una respuesta fuera del catálogo cae en **P3, no en P4**: ante la duda se atiende,
no se archiva.

## 4. Los plazos

### La tabla

Todo se expresa en **horas hábiles**, a diez por jornada:

| | Responder | Resolver |
|---|---|---|
| **P1** | 3 h | 12 h |
| **P2** | 6 h | 2 días (20 h) |
| **P3** | 8 h | 3 días (30 h) |
| **P4** | 12 h | 4 días (40 h) |

La tabla original mezcla unidades: la respuesta en horas y la resolución en días
hábiles. Acá todo va en horas por dos razones: una sola función calcula ambos
plazos, y el vencimiento cae a una hora exacta en vez de «al final del día». De
paso queda **más estricto para nosotros**: dos días hábiles desde el martes a las
10:00 vencen el jueves a las 10:00, no el jueves a las 18:00.

### La jornada

De **08:00 a 18:00**, de lunes a viernes, hora de Chile. Diez horas por día.

Si el ticket entra fuera de la jornada, el reloj empieza a correr al abrir la
siguiente: uno que llega un sábado a las 11:00 arranca el lunes a las 08:00. La
hora de recepción se guarda aparte y no se toca.

### Por qué este módulo tiene su propio calendario de feriados

`lib/utils/fechaChile.js` decide, a propósito y por escrito, **no** usar feriados:
un calendario desactualizado miente con más confianza que no tenerlo, y para un
recordatorio interno el error cae del lado seguro, porque los feriados solo
alargan el plazo real.

**Para un ticket ese argumento se invierte.** El plazo no es un recordatorio
interno: se le *muestra* a la constructora como una promesa («te respondemos antes
del lunes a las 10:00»). Si el lunes es feriado, acabamos de prometer por escrito
algo que no vamos a cumplir.

Y mezclarlos sería un error de otra magnitud: **los plazos legales del DS 44 se
cuentan en días corridos**, no hábiles. Son dos relojes distintos y tienen que
seguir separados.

### Cómo se ataja el riesgo del calendario viejo

El riesgo que señala `fechaChile.js` es real. Se ataja de dos formas:

1. `calendarioCubre()` dice si la fecha cae en un año cargado. Fuera de él el
   cálculo **sigue funcionando** con fines de semana solamente y lo avisa con
   `fueraDeCalendario`, en vez de reventar y dejar sin canal a quien reporta una
   falla.
2. `soporte-plazos.test.js` **falla** cuando al calendario le quedan menos de seis
   meses de vigencia. El año se agrega cuando lo avisa la suite, no cuando alguien
   se acuerda.

### La lista de feriados

Cargados 2026 y 2027, **nacionales solamente**, verificados contra `feriados.cl` y
`feriadoschilenos.cl` (que coinciden en todas las fechas nacionales de esos dos
años). No incluye regionales (Morro de Arica, Chillán) ni el feriado bancario del
31 de diciembre, que no es feriado general.

Los dos que se trasladan cuando caen martes vienen resueltos a la fecha en que se
**observan**: en 2027 San Pedro y San Pablo pasa al lunes 28 de junio, y el
Encuentro de Dos Mundos al lunes 11 de octubre.

El 17 de septiembre de 2027 está incluido: las fuentes coinciden en la fecha y
discrepan en el nombre («Feriado Adicional Fiestas Patrias» contra «San
Viernes»). Es feriado en las dos.

En el código cada fecha lleva el nombre del feriado al lado. Es la única excepción
a la regla de no comentar: sin el nombre, una lista de 33 fechas no se puede
revisar en un diff ni verificar contra la fuente.

### Los vencimientos se guardan, no se recalculan

Se calculan una vez al recibir el ticket y quedan escritos. Es el mismo criterio
que `recibidaEl` en las solicitudes de derechos: **si mañana cambia la jornada o
se corrige un feriado, los tickets ya recibidos conservan el plazo que se les
prometió.**

### El cambio de hora

Los cambios de hora de Chile ocurren a medianoche, y la jornada va de 08:00 a
18:00, así que ninguna frontera de jornada cae dentro de una transición.
`instanteChile()` hace dos pasadas porque el desfase depende del instante que se
está calculando. Hay prueba que fija el comportamiento en el cambio de hora.

## 5. El contexto automático vale más que las preguntas

Sin que la persona escriba nada se capturan: **obra, pantalla exacta, rol, versión
del build, si había señal, dispositivo e IP.**

Comparar *«no puedo firmar»* con *«no puedo firmar — EBCO, Obra Los Pinos,
pantalla Mis Firmas, rol trabajador, sin señal, versión 5813205, Android»*: el
segundo se resuelve leyéndolo.

Todos los campos van acotados: son datos de diagnóstico, no un lugar donde quepa
un relato.

### La captura de pantalla

Desde el 18 de diciembre de 2026 se puede adjuntar **una** imagen: pegándola con
Ctrl+V sobre el cuadro de texto, arrastrándola al recuadro o eligiendo el archivo.
Las tres puertas validan con las mismas dos funciones (`src/utils/capturaSoporte.ts`),
porque con la regla escrita en cada manejador una puerta se queda atrás al primer
cambio. PNG, JPG, WEBP o GIF, hasta 10 MB, y no vacía: un archivo de cero bytes
pasa el tipo y el tamaño, lo acepta S3 y la captura rota se descubriría recién al
abrir el ticket, cuando ya no se le puede preguntar a nadie.

**La imagen no viaja en el ticket, solo su clave en S3.** El navegador la sube
antes con una URL prefirmada y en el cuerpo de la petición manda la ruta. Eso
obliga a una comprobación que no es evidente: el servidor exige que la clave sea
`tenants/<empresa de la sesión>/soporte/<archivo>`. Con solo el prefijo de la
empresa —que es lo que valida `esDeLaEmpresa`— alguien podría mandar la clave de
un contrato o de una ficha de salud suya y hacer que el sistema se la mostrara al
operador de la consola. Una clave que no calza se **rechaza con 400**, no se
ignora: nuestro propio formulario no puede producirla, así que o es un error del
cliente o es alguien pidiendo un archivo ajeno.

Si la subida falla, **el reporte se envía igual sin imagen**. Es el mismo criterio
que rige para guardar y avisar (§8): perder el aviso por una captura sería peor
que atenderlo sin ella.

#### Dónde se mira, y por qué no en el correo

La captura se ve **en la consola**, no adjunta al correo. Se evaluaron las tres
opciones:

- *Adjuntarla al correo* obliga a enseñarle correo MIME crudo a `lib/correo.js`,
  que es el único punto por el que la plataforma escribe a alguien, y queda atada
  al tope de 10 MB por mensaje de SES.
- *Un enlace prefirmado en el correo* se descartó porque **vence**: una URL
  firmada con las credenciales temporales de la función dura horas, no días, y un
  ticket leído al día siguiente traería un enlace muerto.
- *Verla en la consola*, que la firma en el momento, por cinco minutos, dentro de
  la misma llamada de detalle que ya queda registrada en la auditoría. Mirar la
  pantalla de quien reporta deja la misma traza que leer su texto.

El costo de esa decisión es explícito: `RolConsolaApi` decía *«ni las tablas de la
aplicación ni S3»*, y ahora tiene `s3:GetObject` sobre
`tenants/*/soporte/*` del bucket de trabajo, y nada más. Sin `PutObject` ni
`DeleteObject`: la consola mira, no escribe. El resto del bucket —logos,
plantillas, estampados, fotos de perfil— sigue fuera de su alcance. El correo solo
dice que hay captura y dónde se mira.

La consola vuelve a validar la clave antes de firmarla, aunque el handler de
soporte ya la haya rechazado al crear: si una clave rara entrara por otra vía —un
ticket viejo, una escritura a mano— el panel no debe convertirla en una URL de
descarga.

#### Qué pasa con la imagen cuando vence el ticket

Se borra con él. La entrada del inventario de retención declara
`archivosDe: (it) => (it.capturaClave ? [it.capturaClave] : [])`. Sin esa línea el
ticket se borraría a los 12 meses y la imagen quedaría en el bucket para siempre,
que es el mismo dato por otra puerta.

Por eso las capturas van al bucket de **trabajo** y no al de evidencia: ahí el
bloqueo de objetos las inmovilizaría cinco años, en contradicción directa con el
plazo de 12 meses que este módulo se fijó. Y por eso la subida **no** llama a
`confirmUpload`: eso daría de alta un documento en la tabla de la empresa, y una
captura de soporte no es documentación de la obra.

Una advertencia que el formulario dice en voz alta antes de adjuntar: una captura
de este sistema casi siempre muestra **nombres y RUT de otras personas**. El
inventario ya marcaba estos tickets con `contieneSalud` por el texto libre; ahora
su campo `datos` nombra también las imágenes.

### Por qué el formulario se monta sobre el layout

El formulario captura `window.location.pathname`, la pantalla donde está el
problema. **Si para pedir ayuda hubiera que navegar a `/soporte`, lo primero que
se perdería es justo ese dato.**

Por eso existe `SoporteContext`: monta el modal una sola vez encima del layout, y
cualquier pantalla lo abre quedándose donde está. Sin sesión no se monta, porque
no habría a quién atribuir el ticket.

Por eso también «Pedir ayuda» vive en el **menú de sesión**, junto a configurar el
perfil y cambiar de obra, y no en el menú de trabajo: pedir ayuda no es un módulo,
es una acción sobre la propia sesión.

`MisTickets` observa el contador `ticketsEnviados` del contexto para recargarse
cuando se envía un ticket: el formulario vive sobre el layout y no dentro de la
página, así que no puede avisarle de otra forma.

## 6. El ruteo va en el asunto

```
[P1] EBCO · Obra Los Pinos · No podemos firmar ninguna charla desde la mañana
```

Prioridad, empresa y obra. **Las reglas del buzón reparten, y cambiar quién
atiende qué no toca el código ni exige desplegar nada.**

**Esto estuvo roto desde el primer día y nadie lo vio hasta el 15 de diciembre
de 2026.** El nombre de la empresa se esperaba del cuerpo de la petición
(`empresaNombre`), y el formulario nunca lo mandaba: el asunto salía sin empresa
—`[P2] Obra Los Pinos · …`, o directamente `[P2] …`— y la fila «Empresa» del
cuerpo del correo caía al `tenantId`, un UUID. Los cinco tickets de la marcha
blanca llegaron así. Quien los atendía tenía que cruzar el identificador a mano
para saber a quién contestarle.

Desde el arreglo, **el nombre lo resuelve el servidor** desde la tabla de
empresas (`lib/soporte/empresa.js`), no el cliente. No es un detalle de comodidad:
el nombre termina en el asunto de un correo, y el asunto es lo que usan las reglas
del buzón para repartir. Si lo pusiera el navegador, bastaría con editar la
petición para que un ticket se ruteara como si fuera de otra constructora. Lo que
venga como `empresaNombre` en el cuerpo se ignora, igual que la prioridad (§3).

El nombre además **queda guardado en el ticket**. No es redundancia: la consola
lo necesita para su pantalla de soporte y su rol no alcanza las tablas de la
aplicación a propósito (`RolConsolaApi` en `serverless.yml`: «si esta función se
compromete, lo que entrega son números»). Resolverlo una vez al crear el ticket
evita darle a esa función una llave que no debería tener.

Si la lectura del nombre falla, el ticket se guarda y el correo sale igual, con
el identificador: avisar importa más que el nombre (§8).

Una tabla obra→responsable dentro del sistema sería adelantarse: todavía no se
sabe cuántos tickets llegan ni cómo se van a repartir. Cuando se sepa, se agrega
sin tocar el flujo.

**Decisión vigente (24 de noviembre de 2026):** todos los tickets van a un
responsable nuestro, a la bandeja compartida. No se rutea al responsable de la
constructora todavía.

## 7. La casilla

Los tickets llegan a `soporte@buildandserve.cl`, **la misma que recibe las alarmas
de operación** (`custom.destinatarioAlertas`), que es una bandeja compartida y no
el correo de una persona.

Va **fija en `serverless.yml`, sin `${env:}`**, por lo mismo que `1d45aad` lo hizo
con las alarmas: una variable mal puesta en el equipo de quien despliega manda los
tickets de una empresa a un correo cualquiera, y nadie se entera hasta que alguien
reclama que nunca le respondieron. Una casilla personal tampoco sirve: la del
dominio propio la reasigna el equipo cuando alguien se va.

El handler repite la dirección como respaldo, para que una Lambda a la que le
falte la variable mande el ticket a donde alguien lo va a leer en vez de perderlo.
Se lee del entorno —y no se escribe directamente en el envío— para que las pruebas
puedan apuntarla a otra parte, y para que la vista previa pueda mandarse los
ejemplos a uno mismo.

`soporte-casilla.test.js` lo fija en los **tres** lugares donde la dirección
aparece —el entorno de la Lambda, el respaldo del handler y el canal directo que
ve quien no puede trabajar— y exige que sean la misma.

> `ConfirmationWasAuthenticated` quedó en `false` en las suscripciones de SNS:
> cualquiera que reciba un correo de alarma puede dar de baja la suscripción sin
> credenciales. **Nunca tocar el enlace «unsubscribe» de un correo de alarma.**

## 8. Guardar y avisar son independientes

A propósito: si falla el correo el ticket queda, si falla la escritura el correo
sale igual, y solo se responde **503 cuando fallan las dos**. Lo contrario
perdería el reporte justo cuando el sistema está peor, y un ticket perdido es una
obra detenida que nadie sabe que lo está.

Cuando las dos fallan se dice, para que la persona use el canal directo en vez de
creer que ya avisó.

## 9. Aislamiento y datos personales

- **La empresa y la persona salen de la sesión, nunca del cuerpo.** Si vinieran
  del cuerpo, cualquiera abriría tickets a nombre de otra constructora. Es la
  regla de todo el sistema.
- **El listado no devuelve `contexto`** (IP y dispositivo). No le sirve a quien
  reportó y son datos de la persona; están para atender, no para que una empresa
  los lea. Sí devuelve `ruta`, que ayuda a reconocer el propio reporte.
- **Quién ve qué:** los suyos, y quien tiene `EMPRESA_VER`, los de su empresa. El
  `tenantId` de la consulta es el de la sesión.
- **La tabla entra al inventario de gobernanza con `contieneSalud: true`.** No
  porque el sistema escriba datos de salud ahí, sino porque **quien reporta puede
  escribirlos**: «no puedo firmar la ficha de salud de Juan Pérez». El informe de
  brecha tiene que contarlo.
- Clase `CONVENIENCIA` y `SUPRIMIR` al vencer: no acredita cumplimiento del DS 44,
  así que se suprime a solicitud del titular sin esperar ningún plazo.
  `RolSupresion` tiene permiso de borrado sobre ella.

## 10. Una sola función Lambda

Las dos rutas las atiende `soporteModule`, con un enrutador por `event.routeKey`.

Cada función con ruta HTTP suma **4 recursos** al stack —función, permiso, grupo
de logs e integración— contra el tope de 500 de CloudFormation (D-16), y el stack
de prod venía en 454. Las rutas se declaran una por una en `serverless.yml`; el
handler solo elige qué atiende cada una por el `routeKey`, que pone API Gateway y
no el cliente. Una ruta que no está responde 404.

## 11. La vista previa de los correos

`scripts/vista-previa-ticket.js` arma tres tickets de ejemplo —el que detiene una
obra, el más común y la duda que no es falla— con el **mismo código que corre en
producción**, y los escribe como HTML. Lo que se ve ahí es lo que va a llegar.

Existe porque ajustar cómo se lee un ticket no debería costar un envío real cada
vez, y porque no siempre hay credenciales a mano.

```bash
node scripts/vista-previa-ticket.js [carpeta]          # solo escribe HTML, no toca AWS
AWS_PROFILE=... SOPORTE_EMAIL=alguien@ejemplo.cl \
    node scripts/vista-previa-ticket.js --enviar --stage dev
```

Con `--enviar` **exige `--stage` y carga el entorno de la Lambda**
(`scripts/entorno.js`), que es lo que pide `tests/scripts-entorno.test.js`: el
envío pasa por la lista de suprimidas (D-21), que lee parámetros de SSM, y sin eso
fallaba con `Falta CAMPO_HMAC_KEY_PARAM`.

## 12. Al desplegar

Crea la tabla `SOPORTE_TABLE` y dos rutas nuevas. **Revisar antes el conteo de
recursos del stack**, que venía en 454 de 500 y creció con `3fa1318`.

## 13. Lo que queda pendiente

| Qué | Por qué no está |
|---|---|
| Estado del ticket | Necesita la consola que lo mantenga al día (sección 1) |
| Ruteo por obra al responsable de la constructora | Se decide cuando se sepa el volumen real (sección 6) |
| Tickets en la consola de administración | Fase 3 del plan de la consola. Es la única parte de esa consola que toca datos personales, así que lleva su propio plazo de conservación y su propio control de acceso |
