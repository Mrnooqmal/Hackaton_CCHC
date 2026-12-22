# Agregados de la consola

Proceso nocturno que calcula, por empresa, las cifras que mira la consola de
administración: cumplimiento, personas, obras, volumen de uso y siniestralidad.
Es `docs/poc-ebco.md` automático y siempre al día.

| | |
|---|---|
| Cálculo puro | `Backend/lib/consola/agregados.js` |
| Lambda | `Backend/handlers/consola/agregados.js` (`agregadosDiarios`) |
| Tabla | `AGREGADOS_TABLE` (`BuildAndServe-agregados-<stage>`) |
| Rol | `RolAgregados` — lectura de las tablas de la aplicación, escritura solo en la suya |
| Horario | 06:10 UTC (03:10 en Chile), después del plan de retención |
| Pruebas | `Backend/tests/consola-agregados.test.js` |

---

## 1. La decisión de fondo: la consola lee agregados, no filas

La consola ve datos de **todas** las constructoras. Es el blanco de mayor valor
del sistema: si cae, cae todo lo que construyeron.

Pero lo que la consola necesita mostrar —cumplimiento, cantidad de trabajadores,
uso de la plataforma— **no necesita un solo nombre ni un solo RUT**. Así que no
los recibe: un proceso calcula los números y la consola lee solo esos números.

Qué gana:

- La consola **no tiene un rol con acceso a datos personales**. Quien la
  comprometa se lleva porcentajes.
- Resuelve el problema de ser **encargados y no responsables** (Ley 21.719):
  agregar no es tratar datos personales para fines propios.
- Es barato: una Lambda de noche, no consultas en vivo por cada visita.

### Dónde está de verdad el aislamiento

Es importante no exagerar la garantía. **El agregador sí lee filas**: para decidir
si un requisito del DS 44 está cumplido hay que mirar las personas, los documentos
y las actividades, y eso lo hace el motor del servidor.

El aislamiento está en la **salida**, no en la entrada:

| | Lee filas | Emite |
|---|---|---|
| El agregador (dentro de la aplicación) | sí | solo números |
| La consola (fuera) | **no** | — |

Lo que sí se reduce en la entrada son las **proyecciones**: cada consulta pide
solo los campos que se van a contar. Al contar personas por rol se piden `rol`,
`estado`, `createdAt` y `ultimoAcceso`, nunca el nombre ni el RUT cifrado. Es el
mismo criterio que ya usa `empresas()` en el plan de retención («sin descifrar
nada»): menos datos en memoria, menos en los registros de ejecución, y más barato.

## 2. Por qué un proceso nocturno y no consultas en vivo

Calcular el cumplimiento de una empresa son cuatro lecturas del tenant más una
evaluación por obra. Hacerlo cada vez que alguien abre la consola es pagar ese
costo por visita, y encima pone a la consola a consultar las tablas de la
aplicación en vivo, que es exactamente lo que se quiere evitar.

De noche se calcula una vez. La cifra es de ayer, y para «cumplimiento de la
empresa» o «cuántas personas la usan» eso es suficiente. La consola **dice a qué
hora se calculó**, para que nadie lea un número de ayer creyéndolo de ahora.

## 3. Qué se calcula

Un documento por empresa y por corrida, más uno global con los totales entre
empresas.

| Bloque | Contenido |
|---|---|
| `personas` | Total, por rol, cuántas accedieron al menos una vez, cuántas nunca, altas por mes |
| `obras` | Total, activas, cuántas declaran dotación y cuántas no, dotación sumada |
| `cumplimiento` | De la entidad, de cada obra, y el consolidado |
| `registros` | Por tabla y por mes, y el total |
| `siniestralidad` | Accidentes, días perdidos y las tres tasas del período |
| `actividad` | Primer y último registro, último acceso, distribución horaria de las firmas |
| `accesos` | Cuántas personas siguen sin activar, a cuántas se les puede escribir, cuántas direcciones están suprimidas y cuándo vence la primera contraseña inicial |
| `cargas` | Cargas masivas: filas, creadas, fallidas, atascadas, y si la última pidió el correo de bienvenida |
| `correos` | Enlaces de activación que de verdad salieron, por mes |

El global suma además `accesos` de todas las empresas y trae `licencias`, que no
cuelgan de ninguna: se emiten **antes** de que la empresa exista.

### Los tres bloques que se sumaron el 18 de diciembre de 2026

Salieron de una semana de diagnóstico en producción en la que tres preguntas no
se pudieron contestar sin abrir tablas a mano.

**«¿Se enviaron los correos?»** no tenía respuesta en ninguna parte. La fila de
una carga guarda el resultado del envío, pero vence a los 30 días; y una carga
hecha **sin** marcar la casilla de bienvenida no deja rastro ninguno de que no se
mandó nada. El único registro permanente de un envío es la auditoría, que anota
`credencial.enlace_activacion` dentro de la misma transacción que el token. De ahí
sale `correos`.

**«¿Por qué nadie entra?»** se respondía con `personas.nuncaAccedieron`, que es un
número triste pero mudo: no distingue a quien se le puede mandar un enlace de
quien no tiene correo y hay que activar en terreno, ni dice cuánto queda de la
contraseña inicial. `accesos` separa las tres cosas, y cuenta aparte las
**direcciones suprimidas**: a una que rebotó de forma permanente `lib/correo.js`
no le vuelve a escribir nunca, así que el botón «enviar enlace» le va a fallar
siempre y hasta ahora no había dónde ver por qué.

**«¿Cómo le fue cargando la nómina?»** obligaba a leer la tabla de cargas y
CloudWatch. `cargas` lo resume, con un dato que explica el caso real de una
empresa que cargó 142 personas y ninguna recibió nada: `pidioCorreo`, porque la
casilla del asistente nacía desmarcada.

#### Lo que estos tres bloques NO leen

Son tablas con datos crudos, y lo que puede salir de ellas lo acota la consulta:

- Las cargas se leen por el índice `tenantId-creadaEn-index`, que es **disperso**:
  solo la cabecera lleva `tenantId`, así que la consulta no puede devolver filas
  del Excel, y cada fila lleva un RUT.
- La auditoría se acota **en la clave de orden** (`EV#<fecha>#<id>`) con un
  `BETWEEN`, no con un filtro: una empresa con un año de actividad no se lee
  entera para contar los envíos de los últimos tres meses. De cada evento se
  proyectan dos campos: la operación y la fecha.
- De las licencias se leen el estado y la fecha de vencimiento. Ni el correo ni
  el token.
- La supresión se pregunta **una por una**, porque la tabla está indexada por HMAC
  del correo y no hay forma de listar «las suprimidas de esta empresa». Se
  pregunta solo por quien está pendiente y tiene correo, que es a quien se le
  mandaría un enlace: unas decenas, no las 301 personas. La dirección se usa para
  calcular el HMAC y no queda en la proyección.

### Dos cifras que no se promedian

**El cumplimiento consolidado es la suma de los ítems, no el promedio de los
porcentajes.** Promediar le daría a una oficina de 12 personas el mismo peso que a
una obra de 134. Se suman `cumplidos` y `exigibles` de cada ámbito y se divide al
final.

**Las tasas de siniestralidad se recalculan sobre los totales del período**, no se
promedian las tasas mensuales. Y la masa laboral se toma de la **dotación
declarada de cada obra**, no de un supuesto: `/incidents/stats` asume 100 por obra
cuando no se le pasa nada, y con seis obras daba 600 donde las dotaciones
declaradas suman 355 — tasas a casi la mitad de lo real.

### Lo que falta se dice, no se rellena con cero

En dev, 4 de 10 obras no declaran dotación (es el tipo `NULL` de DynamoDB, que
llega como `null`: **no es un dato corrupto, es un dato ausente**). Cuando falta:

- `dotacionDeclarada` queda en `null`, nunca en `0`.
- La masa laboral del período se marca `aproximada: true` y se informa **cuántas
  obras** la dejaron incompleta.
- Las tasas se calculan igual, porque una tasa aproximada y rotulada sirve, y un
  hueco no.

Un `0` en una tabla de cumplimiento se lee como «no cumple», que es una acusación.
Un `null` se lee como «no sabemos», que es la verdad.

## 4. El horario

06:10 UTC, que son las 03:10 en Chile, **una hora y veinte antes del plan de
retención** (07:30 UTC), y separado de él a propósito: dos procesos que recorren
las mismas tablas a la vez se estorban en la capacidad de lectura, y el de
retención es el que no puede fallar, porque de él dependen los bloqueos de S3.

Va antes y no después porque si el agregador se alarga, lo que se retrasa es una
cifra de la consola; si retrasara al de retención, lo que se retrasa es una
obligación legal.

El cálculo cae en la madrugada de Chile porque es cuando no hay nadie firmando en
obra: la distribución horaria de `poc-ebco.md` muestra cero actividad fuera de
07:00–18:30 y cero los fines de semana.

## 5. Una empresa que falla no detiene a las demás

Igual que el plan de retención: se registra el fallo con su `tenantId`, se cuenta,
y se sigue con la siguiente. Un agregado que no se calcula deja a la consola
mostrando el del día anterior, lo cual es aceptable; perder la corrida completa por
una empresa con datos raros, no.

Lo que **no** se hace es escribir un documento a medias. Si una empresa falla, su
documento anterior queda intacto y la consola sigue mostrando la fecha de cálculo
vieja, que es cierta.

## 6. El rol

`RolAgregados`, propio y mínimo, como `RolGobernanza`:

- **Lectura** sobre las tablas de la aplicación y sus índices.
- **Escritura solo** sobre `AGREGADOS_TABLE`.
- Sin permiso de borrado en ninguna tabla y sin acceso a S3.
- **Un solo parámetro de cifrado**, desde el 18 de diciembre de 2026: la llave de
  HMAC del correo (`campo-hmac-key`). Antes no tenía ninguno. Hizo falta para
  preguntar si una dirección está suprimida, porque esa tabla guarda el correo
  por HMAC y no en claro. La alternativa era dejar ese conteo siempre en cero, y
  un cero se lee como «no hay ninguna suprimida», que es una afirmación sobre un
  dato que nadie miró.

El rol compartido de las demás funciones serviría, pero daría de más. Un proceso
que recorre todas las empresas es justo el que conviene tener acotado.

## 7. La tabla

| | |
|---|---|
| Clave | `tenantId` (HASH) + `calculadoEl` (RANGE) |
| Global | `tenantId = "#GLOBAL"` para los totales entre empresas |
| Clase | `EMPRESA` en el inventario: no pertenece a una persona, no vence por personas |
| `contieneSalud` | `false` — son conteos; el detalle de siniestralidad no identifica a nadie |

Varias corridas quedan guardadas, no se sobrescribe la última. Es lo que permite
mostrar una serie («el cumplimiento de esta empresa en los últimos tres meses»)
sin recalcular nada, y lo que deja ver que una corrida no pasó.

> Pendiente: un plazo de conservación para las corridas viejas. Hoy se acumulan.
> Con una corrida diaria por empresa son ~365 documentos pequeños al año por
> empresa, así que no es urgente, pero tampoco es para siempre.

## 8. Lo que este proceso no hace

- **No calcula nada por su cuenta.** El cumplimiento lo entrega
  `estructuraService.completitudAmbito`, que es el único lugar donde se decide si
  un requisito está cumplido. Si el agregador lo recalculara, habría dos números
  para lo mismo y el de la consola sería el que no coincide.
- **No lee la bandeja** (`INBOX_TABLE`): no tiene empresa, se consulta por
  destinatario, y las notificaciones internas no son uso de la plataforma por
  parte de la constructora. `poc-ebco.md` las cuenta aparte por eso.
- **No lee los tickets de soporte.** Esos sí traen datos personales en texto
  libre, así que la consola los lee por su propio camino, con su propio control de
  acceso (ver `docs/soporte-tickets.md` §13).

## Volcar la tabla al JSON que lee la consola

```bash
node Backend/scripts/volcar-agregados.js --stage dev
```

Solo lee. Toma **la corrida más reciente de cada empresa**: la tabla guarda una
fila por empresa y por corrida (`tenantId` + `calculadoEl`), así que sin elegir
el documento mezclaría corridas de días distintos — el cumplimiento de ayer de
una constructora al lado del de la semana pasada de otra, sin que nada lo
dijera. Un Scan tampoco garantiza orden, así que la elección no puede depender
de en qué orden llegan las filas (`tests/volcar-agregados.test.js`).

Pagina el Scan, que devuelve 1 MB por vez. Sin paginar el documento saldría
incompleto **y plausible**, que es la peor combinación.

**El archivo no va al repositorio.** Se escribe en el directorio temporal y se
pasa a `infra/publicar-consola.sh` con `--datos`, que lo sube detrás de la
puerta de la consola (`docs/consola-infra.md` §8) y se niega a subirlo si esa
puerta no está puesta.

Si la tabla está vacía —el proceso nocturno todavía no corrió— el script lo dice
y muestra cómo forzar una corrida:

```bash
aws lambda invoke --function-name BuildAndServe-dev-agregadosDiarios /dev/stdout
```

