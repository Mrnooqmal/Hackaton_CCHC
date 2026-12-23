# La consola de administración

Aplicación interna con cinco pantallas: **Salud**, **Empresas**, **Uso**,
**Soporte** y **Recorridos**. Vive en `Consola/`, aparte del frontend de la aplicación.

| | |
|---|---|
| Código | `Consola/` (Vite + React + TypeScript) |
| Local | `cd Consola && npm install && npm run dev` |
| Build | `npm run build` → `dist/` |
| Pruebas | `npm test` (`tests/forma-datos.test.mjs`, `tests/editor-recorridos.test.mjs`) |
| Dónde se publica | El stack `BuildAndServe-consola` (`docs/consola-infra.md`) |
| Qué lee | Dos JSON de su propio origen (sección 2) |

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

## 2. La consola no consulta tablas: lee dos archivos

```
Consola/public/datos/salud.json       ← scripts/salud-sistema.js --json
Consola/public/datos/agregados.json   ← el proceso nocturno agregadosDiarios
```

No hay backend, no hay rol de IAM, no hay credenciales en el navegador. Si
alguien compromete la consola, se lleva **conteos**. El razonamiento completo está
en `docs/consola-agregados.md` §1.

### Los datos reales no entran al repositorio, nunca

Están en `.gitignore` y una prueba exige que sigan fuera. Para publicarlos no se
commitean: se pasan a `infra/publicar-consola.sh` con `--datos <carpeta>`, que
los sube **detrás de la puerta** de la consola y se niega a subirlos si esa
puerta no está puesta (`docs/consola-infra.md` §8).

La puerta está en CloudFront y no en esta aplicación, y la razón importa: el
sitio es estático, así que `datos/agregados.json` se pide directo y el bucket lo
entrega sin pasar por una línea de este código. **Una pantalla de ingreso acá no
protegería nada.**

Sin esos archivos la consola **funciona y lo dice**: cada pantalla explica qué
falta y con qué comando se genera. Distingue tres casos a propósito:

| Caso | Qué muestra |
|---|---|
| El archivo no está (404) | «Todavía no hay datos publicados», con el motivo y el comando |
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

## 4. Verla en local, detrás de la misma puerta

```bash
cd Consola && npm run local            # build + servidor en :8099
```

El servidor **no simula la autenticación**: saca el código de la función de borde
de `infra/consola.yml` y lo corre tal cual en cada petición. Si la puerta se
rompiera, se rompe acá también. Sin `CONSOLA_HASHES` genera un usuario de prueba
y lo imprime.

Para verla con datos, sin copiarlos al repositorio:

```bash
node Backend/scripts/volcar-agregados.js --stage dev --salida /tmp/datos/agregados.json
node Consola/servidor-local.mjs --datos /tmp/datos
```

> Necesita `infra/consola.yml`, que vive en la rama `feat/consola-infra`. Hasta
> que las dos ramas estén en `pruebas`, el servidor lo dice y explica por qué.
> Para ver la consola sin la puerta, `npm run dev` de Vite sigue sirviendo.

## 5. Sin enrutador

Tres pantallas y un `useState`. Una librería de rutas sería más código que el que
ahorra; si crece, se agrega. La consecuencia conocida es que no hay enlace directo
a una pantalla, y con tres se vive bien.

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
| **Autenticación propia** | Hoy la puerta es autenticación básica en CloudFront, provisoria: sin MFA, sin sesión por persona y sin rotación que no sea redesplegar (`docs/consola-infra.md` §8). El destino es el ingreso de la propia aplicación, con los agregados servidos por una API autenticada y esta aplicación sin un dato adentro |
| El endpoint que sirve los agregados | Hoy los JSON se vuelcan con `volcar-agregados.js` y se suben al publicar. Necesita una API mínima autenticada, que va en su propio stack |
| Los tickets de soporte en la consola | Es la única parte que toca datos personales: lleva su propio plazo de conservación y su propio control de acceso (`docs/soporte-tickets.md` §13) |
| Que la salud se calcule sola | Hoy el script se corre a mano. Lo natural es una tarea programada que publique el JSON y avise si el estado no es «Bien» |
| MFA | Los usuarios IAM no tienen MFA registrada (`docs/consola-infra.md` §7) |

### Se puede ver antes de todo eso

El stack se puede desplegar **sin dominio y sin certificado**: la distribución
sirve en su URL de `cloudfront.net` y el script lo avisa (`docs/consola-infra.md`
§4). Sirve para revisar la consola sin esperar ningún registro de DNS. Vacía no
necesita clave; con datos, la puerta es obligatoria y el script de publicación la
exige.
