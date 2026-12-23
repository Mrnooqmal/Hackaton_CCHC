# La consola de administración

Aplicación interna con cinco pantallas: **Salud**, **Empresas**, **Uso**,
**Soporte** y **Recorridos**. Vive en `Consola/`, aparte del frontend de la aplicación.

| | |
|---|---|
| Código | `Consola/` (Vite + React + TypeScript) |
| Local | `cd Consola && npm install && npm run local` (sección 4) |
| Build | `npm run build` → `dist/` |
| Pruebas | `npm test` (`tests/forma-datos.test.mjs`, `tests/editor-recorridos.test.mjs`, `tests/servidor-local.test.mjs`) |
| Dónde se publica | El stack `BuildAndServe-consola` (`docs/consola-infra.md`) |
| Qué lee | La API de la consola y un JSON de su propio origen (sección 2) |

---

## 1. Salud va primero, y no por costumbre

Es la pantalla que se abre al entrar, y dentro de ella «¿Alguien se enteraría?»
va antes que las alarmas. La razón es un hecho de este sistema:

> Entre el ~21 de septiembre y el 20 de noviembre de 2026 las alarmas no le
> avisaban a nadie. La suscripción al tópico nunca se confirmó y SNS la borró a
> los tres días. **Dos meses sin vigilancia, con las seis alarmas en `OK`.**

Una pantalla que ordenara por el estado de las alarmas habría dicho que todo
estaba bien durante esos dos meses. Así que primero se comprueban los vigilantes.

Y las otras dos pantallas no significan nada si el sistema que produce sus cifras
está caído: por eso Salud es la primera y no la última.

## 2. De dónde salen los datos

| Pantalla | Fuente |
|---|---|
| Empresas y Uso | `GET /consola/agregados`: la API de la consola lee la tabla de agregados, que el proceso `agregadosDiarios` llena cada noche (06:10 UTC) |
| Soporte | `GET /consola/tickets` y el detalle de cada ticket, que deja traza |
| Salud | `datos/salud.json`, un archivo estático que se genera a mano con `Backend/scripts/salud-sistema.js --json` |
| Recorridos | El registro de recorridos del frontend, en el build (sección 5e) |

La API está detrás de la **pantalla de ingreso** (`docs/consola-login.md`): esa es
la clave de la consola. La puerta de CloudFront (autenticación básica en el borde)
existe pero está **apagada**.

### Los datos reales no entran al repositorio, nunca

`public/datos/*.json` está en `.gitignore` y una prueba exige que siga fuera.

Salud es la excepción que importa: es un archivo estático, así que el bucket lo
entrega sin pasar por la pantalla de ingreso. Por eso `infra/publicar-consola.sh
--datos` se niega a subirlo mientras la puerta del borde esté apagada
(`docs/consola-infra.md` §8), y en la consola publicada Salud dice que no hay
datos. Hacerla en vivo es trabajo aparte (sección 7).

Sin datos la consola **funciona y lo dice**: cada pantalla explica de dónde salen
los suyos. Distingue tres casos a propósito:

| Caso | Qué muestra |
|---|---|
| No hay datos (404, o la API sin corridas) | «Todavía no hay …» o «No hay reportes», con de dónde salen |
| La petición falló | «No se pudo leer», con el error |
| Llegó un `index.html` | Se trata como ausencia: es el 404→index.html de CloudFront, no un dato |

## 3. Lo que la consola dice de sí misma

### Siempre se ve cuándo se calculó el dato

Las cifras las produce un proceso nocturno. Si el proceso se detuviera, la consola
seguiría mostrando los mismos números para siempre y nadie lo notaría. Así que
cada pantalla muestra «Calculado hace N h», y pasado 1,5 veces su período lo marca
en amarillo; pasado el triple, en rojo.

Es el mismo problema que los tickets de soporte resuelven no mostrando un estado
que nadie va a mantener (`docs/soporte-tickets.md` §1): **un dato viejo que se
presenta como fresco es peor que no mostrarlo.**

### Hay cuatro estados, no tres

`Bien` · `Con avisos` · `Con problemas` · **`No se pudo medir`**

El cuarto importa: si una consulta falló, el bloque no queda en «bien», queda en
«no se sabe». Y el estado general es el **peor** de todos los bloques. Un panel
que confunde «no medí» con «está bien» da una tranquilidad que no corresponde.

`INSUFFICIENT_DATA` en una alarma se informa como «no se pudo medir» y no como
problema: esas alarmas vigilan cosas que casi nunca pasan.

### Un bloque nuevo no puede quedar invisible

La pantalla de Salud dibuja los bloques en un orden propio (sección 1), pero
**no descarta los que no conoce**: un bloque que el script agregue sale al final,
con su clave como título, feo pero visible. La primera versión filtraba por la
lista de bloques conocidos, y eso reproducía exactamente el modo de falla que
esta pantalla existe para delatar — medir algo y no mostrarlo. Lo fija una prueba
en `tests/forma-datos.test.mjs`.

### Lo que falta se dice, nunca se rellena con cero

Donde el agregado trae `null` —cumplimiento sin exigibles, tasa sin masa laboral,
dotación sin declarar— la pantalla escribe «sin datos». Un `0` en una tabla de
cumplimiento se lee como «no cumple», que es una acusación.

## 4. Verla en local

```bash
cd Consola && npm run local            # build + servidor en :8099
node servidor-local.mjs --ejemplo      # con los datos inventados de datos-ejemplo/
```

El ingreso, los agregados y los tickets los atiende **el mismo handler** que corre
en Lambda. Lo único simulado es el almacenamiento: las tablas viven en memoria
(el doble de DynamoDB de las pruebas del backend), vacías salvo lo que se siembre.

**El servidor local nunca llega a AWS.** Borra las variables `AWS_*` y corta toda
salida del SDK con `Backend/tests/sin-aws.js`, aunque la terminal tenga
`AWS_PROFILE`. Lo fija `tests/servidor-local.test.mjs`, que lo levanta con
credenciales puestas y exige que no haya ni un intento.

| Opción | Qué hace |
|---|---|
| `--ejemplo` | Siembra los datos inventados de `datos-ejemplo/`, con las fechas corridas para que se vean recientes |
| `--datos <carpeta>` | `salud.json` y `agregados.json` de esa carpeta, por ejemplo un volcado de `volcar-agregados.js` |
| `--tickets <archivo.json>` | Siembra los tickets de ese archivo |
| `--puerto <n>`, `--dist <carpeta>` | Puerto (8099) y build que sirve (`dist/`) |

Sin `CONSOLA_USUARIOS` genera el usuario `prueba` y su clave, y los imprime. Con
los hashes reales hace falta `CREDENCIAL_PEPPER` en el entorno: la pimienta no se
puede leer de SSM, porque AWS está cortado.

### Los datos de ejemplo

`datos-ejemplo/` tiene tres empresas, cuatro tickets y un `salud.json`
inventados. No viven en `public/`, así que no entran al build. Los escribe
`node datos-ejemplo/generar.mjs` con el mismo código del backend que produce los
agregados y los plazos de los tickets, y `tests/forma-datos.test.mjs` exige que
estén al día con el generador, que traigan cada campo que dibujan las pantallas y
que no tengan RUT ni correos.

Si el agregado cambia de forma, esa prueba falla hasta que se corre el generador.

## 5. Sin enrutador

Cinco pantallas y un `useState`. Una librería de rutas sería más código que el que
ahorra; si crece, se agrega. La consecuencia conocida es que no hay enlace directo
a una pantalla.

## 5b. El detalle de cada empresa

La fila de una empresa dice **cuánto**: personas y registros. Eso no alcanza para
saber qué hacer con ella. Una empresa con 142 personas que son 133 trabajadores y
ningún prevencionista no está en el mismo problema que una con 5 prevencionistas;
y 333 registros que son 129 documentos y 115 actividades cuentan una historia
distinta que 333 registros de estructura.

El botón **Detalle** de cada fila abre dos desgloses que los agregados ya traían
y que hasta el 15 de diciembre de 2026 solo se podían leer entrando al JSON a
mano: `personas.porRol` y `registros.porTabla`. Se abre una empresa a la vez: la
tabla ya es ancha, y lo que se compara entre empresas son las columnas.

Los nombres de los módulos se traducen en `ETIQUETA_TABLA` (`src/datos.ts`), que
la pantalla de Uso también usa. Las claves son nombres de variables de entorno
—`ACTIVITIES_TABLE`— y no se leen. Una tabla que no esté en el mapa sale con su
clave en minúsculas: feo, pero **visible**. Si mañana el agregador cuenta una
tabla nueva, el panel la muestra en vez de esconderla.

## 5c. La captura de un ticket

La pantalla de Soporte muestra la imagen que adjuntó quien reporta, cuando la hay.
La lista solo lo **marca** («con captura»); la imagen se pide con el detalle,
porque abrir un ticket es la lectura que queda registrada en la auditoría y mirar
la pantalla de alguien es leer sus datos igual que leer su texto.

Ese registro es estricto: si no se puede escribir en la auditoría, la API responde
503 con el aviso de la auditoría y sin el ticket, ni el texto ni la captura. La
prueba `con la auditoria real, si la escritura de la traza falla, el ticket no se
entrega` (en `Backend/tests/consola-tickets.test.js`) lo fija con la auditoría de
verdad y la escritura fallando.

La API no entrega la ruta del archivo, sino una **URL firmada que dura cinco
minutos**. Al recargar el ticket se firma otra y se audita otra vez. La imagen se
ve acotada a 320 px de alto, y al pulsarla se abre entera en otra pestaña: una
captura de escritorio en tamaño real empujaría los botones de estado fuera de la
pantalla.

Si el ticket trae captura y la firma falló, la pantalla lo **dice** en vez de
dejar un hueco. El porqué de todo esto, incluido el permiso de S3 que esto le
agregó al rol de la consola, está en `docs/soporte-tickets.md` §5.

## 5d. Lo que se sumó el 18 de diciembre de 2026

Tres cosas que esta semana hubo que averiguar abriendo tablas de producción a
mano, y que ahora están en la pantalla.

**La columna «Sin activar»**, en Empresas. Dice cuántas personas siguen sin
elegir contraseña, y debajo lo único que cambia qué hacer: si hay claves
iniciales **vencidas**, cuántas no tienen correo, o cuándo vence la primera.
`personas.nuncaAccedieron` ya decía cuántas eran; esto dice qué hacer con ellas.

**Dos tarjetas más en el detalle de cada empresa.** «Accesos sin activar» separa
a quién se le puede mandar el enlace de 72 horas, a quién hay que activar en
terreno y a cuántas el reenvío les va a fallar siempre porque su dirección
rebotó. «Cargas masivas y correos» muestra cómo le fue cargando la nómina y
cuántos enlaces salieron de verdad, con un aviso cuando hay gente pendiente y
**cero** envíos: eso es una nómina cargada y muda.

**Las licencias de enrolamiento**, en Uso: emitidas, vigentes, usadas, revocadas
y vencidas sin usar. Se emiten por script y hasta ahora no se veían en ninguna
parte.

### Dos avisos que no pueden quedar en una celda

En Empresas, cuando hay obras **sin dotación declarada**, un recuadro lo dice
arriba: el cumplimiento y las tasas de siniestralidad de esas obras se calculan
sobre una masa laboral supuesta, así que no son comparables con las de una obra
que sí la declaró. En producción son **todas** las obras, de modo que es una
advertencia sobre casi cada número del panel.

En Soporte, cuando hay tickets con el plazo de respuesta vencido, un recuadro
nombra **el más antiguo**: su empresa, su prioridad y cuántos días lleva. El
contador del subtítulo ya decía cuántos eran y durante dos semanas nadie lo miró
—cinco tickets de producción llegaron a tener el plazo vencido, uno real con
catorce días—. Un número no alcanza cuando hay que actuar.

### Lo que sigue faltando

La pantalla de **Salud** no sale de la API: lee `datos/salud.json`, un archivo que
alguien tiene que generar a mano corriendo `salud-sistema.js`. Si nadie lo corre,
muestra lo mismo para siempre. Hacerla en vivo exige que la función lea
CloudWatch y CloudFormation, o sea permisos nuevos y otro proceso: es trabajo
aparte, no un campo más en el agregado.

Tampoco hay **tendencia**: la tabla guarda una corrida por noche y la consola se
queda solo con la última, así que no se ve si una empresa mejora o está plana.

## 5e. El editor de recorridos

La pestaña **Recorridos** genera la definición de un recorrido guiado para agregarla a
`Frontend/src/ayuda/recorridos.ts` en un PR. No guarda nada y no llama a la API: no
suma rutas ni funciones al backend. Cómo se usa y qué valida, en
`docs/ayuda-contextual/como-escribir-un-recorrido.md` («El editor de la Consola»).

Lee el registro del frontend a través de un catálogo que se genera en cada `dev` y
`build` (`npm run catalogo`, `src/generado/`, fuera del repositorio), y reutiliza
`validacion.ts`, `tipos.ts` y `textos.ts` del frontend importándolos directo. Por eso el
build de la consola necesita la carpeta `Frontend/` al lado, como ya la tiene
`infra/publicar-consola.sh`, que construye sobre una copia completa del repositorio.

## 6. La guarda que ata la consola al agregador

`tests/forma-datos.test.mjs` construye un agregado con **el mismo código que corre
en la Lambda** y comprueba que cada campo que las pantallas dibujan existe.

Existe por un riesgo propio de leer un JSON en vez de consultar una API: si el
agregador renombra un campo, la consola **no falla** — dibuja un hueco, o un
`undefined` donde iba una cifra de cumplimiento, y nadie se entera hasta que
alguien mira y no entiende. La prueba también fija que lo que no se sabe llegue
como `null` y no como `0`, y que el documento no traiga datos personales.

Por eso esta rama se apoya en la de los agregados: consume su formato.

## 7. Lo que falta

| Qué | Por qué todavía no |
|---|---|
| Que la salud se calcule sola | Hoy el script se corre a mano, y en la consola publicada Salud no tiene datos (sección 2). Hacerla en vivo exige que la API lea CloudWatch y CloudFormation: permisos nuevos y otro proceso |
| Tendencia | La tabla guarda una corrida por noche y la consola muestra solo la última |
| MFA en el ingreso | Para dos personas y una consola de lectura se aceptó (`docs/consola-login.md` §8) |
| Revocar una sesión antes de que venza | El token dura 8 horas y no se puede revocar antes (`docs/consola-login.md` §8) |

La puerta del borde y los tickets, que esta tabla daba como pendientes, ya
están: el ingreso propio y la API autenticada son `docs/consola-login.md`, y los
tickets son la pantalla de Soporte.

### Se puede ver antes de todo eso

El stack se puede desplegar **sin dominio y sin certificado**: la distribución
sirve en su URL de `cloudfront.net` y el script lo avisa (`docs/consola-infra.md`
§4). Sirve para revisar la consola sin esperar ningún registro de DNS. Vacía no
necesita clave; con datos, la puerta es obligatoria y el script de publicación la
exige.
