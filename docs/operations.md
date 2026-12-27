# Operación

Cómo se despliega, se vuelve atrás y se opera Build & Serve. Lo que no está acá no
se hace a mano.

## Ambientes

| | dev | prod |
| --- | --- | --- |
| Rama | `pruebas` | `main` |
| Aplicación | `https://dev.buildandserve.cl` | `https://buildandserve.cl` |
| API | `https://api-dev.buildandserve.cl` | `https://api.buildandserve.cl` |
| Stack del backend | `BuildAndServe-dev` | `BuildAndServe-prod` |
| Stack del frontend | `BuildAndServe-frontend` (las dos distribuciones) | el mismo |
| Consola | local, contra la API de dev | `BuildAndServe-consola` |

Cuenta AWS `772706200162`, región `us-east-1`. Todos los comandos de esta guía
suponen:

```bash
export AWS_PROFILE=adrean_cchc AWS_REGION=us-east-1
```

## Reglas

1. Solo se despliega desde commits pusheados y solo con los scripts de `infra/`.
   Nunca `serverless deploy`, `npm run deploy:*` ni subidas al bucket a mano.
2. Dev se despliega desde `pruebas`. Prod, solo desde `main` y con el commit que
   se probó en dev. Los scripts lo exigen (`infra/rama-del-ambiente.sh`).
3. Prod se despliega lunes, martes o fines de semana. Nunca durante una visita ni
   el día hábil anterior a una.
4. Cada script se niega a correr si no es el del commit que despliega. Por eso se
   corre desde una carpeta con ese commit, no desde el clon de trabajo.

## La carpeta del commit

Los scripts comparan su propio contenido con el del commit que despliegan. Si el
clon está en otra rama o tiene cambios, se niegan. Se usa un worktree desacoplado:

```bash
cd ~/repos/Hackaton_CCHC
git fetch origin
git worktree add --detach ~/repos/despliegue-<ambiente> <commit>
cd ~/repos/despliegue-<ambiente>
```

Los scripts de despliegue arman su propio worktree temporal e instalan ahí sus
dependencias, así que esta carpeta **no necesita `npm ci`**. Solo lo necesita si
además se van a correr scripts de operación (`Backend/scripts`) desde ella; con
`node_modules` ocupa unos 850 MB.

## Backend

```bash
infra/desplegar-backend.sh <commit> dev
infra/desplegar-backend.sh <commit> prod
```

Qué hace, en orden:

1. Busca en ACM un certificado emitido para el dominio de la API
   (`api-dev.buildandserve.cl` o `api.buildandserve.cl`).
2. Comprueba que el commit esté en la rama del ambiente.
3. Arma un worktree limpio del commit, corre `npm ci` en `Frontend` y en
   `Backend` y la suite completa del backend. Si falla una prueba, o si alguna
   llamó a AWS de verdad, no despliega.
4. Empaqueta y cuenta los recursos de CloudFormation. Más de 490: se detiene
   (el límite es 500). Más de 450: avisa.
5. `serverless deploy`.
6. Descarga el paquete de `personasModule` y lo compara archivo por archivo con
   `handlers/` y `lib/` del commit. Exige que todas las funciones compartan ese
   paquete, salvo `corsPreflight`, que tiene uno propio con exactamente
   `handlers/cors` y `lib/utils/response.js`.
7. Dice si existen los parámetros de la consola en el ambiente.
8. Exige al menos una suscripción confirmada en el tópico de alarmas.
9. Imprime el CNAME que debe existir en Cloudflare para el dominio de la API.

Qué revisar en la salida:

| Línea | Qué significa |
| --- | --- |
| `== dominio de la API: … con arn:aws:acm:…` | Hay certificado. Si sale `AVISO: no hay certificado`, la API queda solo en la URL `execute-api` y el frontend no la encontrará por su dominio |
| `ℹ tests … ℹ pass … ℹ fail 0` | Suite completa en verde |
| `recursos: N` | Hoy 487. Anotarlo en el pull request si sube |
| `archivos: N, distintos: 0` | El código desplegado es el del commit |
| `Desplegado <sha> en <ambiente> (un paquete común, y …corsPreflight con su paquete propio)` | Despliegue verificado |
| `== consola: /BuildAndServe/<ambiente>/consola/… existe` | Los dos parámetros de la consola están. Si sale `AVISO: no existe`, el ingreso a la consola responde 503 hasta crearlo (ver «Consola») |
| `== alarmas: 1 suscripción(es) confirmada(s)` | Las alarmas le llegan a alguien |
| `== Cloudflare: CNAME api -> …` | El registro que debe estar en Cloudflare, solo DNS (nube gris). Compararlo con el actual solo si cambió el dominio |

Si el script termina sin la línea `Desplegado …`, el despliegue no está
verificado aunque CloudFormation diga que terminó.

**Cuándo detenerlo con Ctrl+C.** Solo si `serverless deploy` no vuelve y el stack
ya está en `UPDATE_COMPLETE`:

```bash
aws cloudformation describe-stacks --stack-name BuildAndServe-<ambiente> --query 'Stacks[0].StackStatus'
```

Pasó el 8 de noviembre de 2026: el stack terminó en un minuto y la CLI no volvió
en 8 horas. Después de detenerlo, hacer a mano la verificación del paso 6:
comparar los `.js` de una Lambda con `git show <commit>:Backend/<archivo>` y que
todas las funciones tengan el mismo `CodeSha256`. Nunca detenerlo mientras el
stack está en `UPDATE_IN_PROGRESS`: CloudFormation sigue igual y el script pierde
la verificación. Si se corta la conexión, revisar el estado del stack antes de
reintentar y limpiar con `git worktree prune`.

## Frontend

```bash
infra/desplegar-frontend.sh <commit> dev
infra/desplegar-frontend.sh <commit> prod
```

Construye el commit contra la API del ambiente (la saca del stack del backend, no
de un `.env`) y se niega a publicar si el build contiene la API del otro
ambiente, otra API Gateway o `localhost`. Con la CSP activa, comprueba que los
scripts en línea del build estén autorizados; si no, pide desplegar antes la
infraestructura del frontend. Publica con el rol de publicación (pide el código
MFA, o lo toma de `MFA_CODIGO`), invalida CloudFront y compara cada archivo
servido con el construido.

Si termina sin la línea `Publicado …`, no se publicó: mirar la fecha de
`index.html` en el bucket y repetir.

## Infraestructura del frontend

```bash
infra/desplegar-infra-frontend.sh <commit>
infra/desplegar-infra-frontend.sh <commit> --solo-dev
CSP_MODO=solo-reporte infra/desplegar-infra-frontend.sh <commit>
```

Aplica `infra/frontend.yml`: buckets, distribuciones de prod y dev, cabeceras,
certificados y la CSP de cada distribución, armada con los hashes del commit.
Tarda de 5 a 10 minutos y casi nunca cambia. Se corre cuando cambian
`infra/frontend.yml`, los scripts en línea de `index.html` o de
`utils/informesHtml.ts`, o la URL de una API.

- `--solo-dev` acepta un commit de `pruebas`, arma solo la CSP de dev y crea un
  change set **sin ejecutarlo**. Lo revisa con `infra/cambios-solo-dev.js`: si
  toca algo que no sea de dev, lo borra. Si pasa, imprime el
  `aws cloudformation execute-change-set …` que lo aplica. Sirve para probar un
  cambio de cabeceras o de CSP en dev antes de prod.
- Sin `--solo-dev` toca las dos y exige un commit de `main`.
- `CSP_MODO=solo-reporte` vuelve la política a solo reporte. Es la vuelta atrás si
  la CSP activa deja la aplicación en blanco.

## Paso a prod

Con `H` = el commit probado en dev y `P` = el que corre hoy en prod (la última
etiqueta `prod-*`):

1. Mover `main` a `H` (sin `--force`; si GitHub lo rechaza, `main` tiene algo que
   `pruebas` no tiene y se detiene todo):
   ```bash
   git push --no-verify origin H:main
   ```
2. Preparar las carpetas:
   ```bash
   git worktree add --detach ~/repos/despliegue-prod H
   git -C ~/repos/vuelta-atras-prod checkout --detach P
   ```
   `vuelta-atras-prod` queda siempre en el commit anterior de prod, listo para
   volver atrás sin pensar. No necesita `node_modules`.
3. Desde `~/repos/despliegue-prod`: `infra/desplegar-backend.sh H prod`.
4. Si cambió la infraestructura del frontend: `infra/desplegar-infra-frontend.sh H`.
5. `infra/desplegar-frontend.sh H prod`.
6. Prueba de punta a punta en prod (más abajo).
7. Etiqueta y limpieza:
   ```bash
   cd ~/repos/Hackaton_CCHC
   git tag prod-AAAA-MM-DD H && git push origin prod-AAAA-MM-DD
   git worktree remove ~/repos/despliegue-prod
   ```
8. Anotar en `docs/estado-actual.md` el commit, el conteo de recursos y el
   resultado de la prueba, por pull request.

Las etiquetas `prod-AAAA-MM-DD` marcan cada commit que estuvo en prod, con la fecha
del despliegue. Son la forma de saber qué corre en prod y a qué volver:
`git tag -l 'prod-*'` las lista y la última es la vigente.

## Vuelta atrás

Cuándo: si en prod no se puede entrar, firmar o sincronizar firmas sin señal, o la
prueba de punta a punta falla en algo de eso, y no hay un arreglo claro en una
hora. Lo demás se arregla hacia adelante (rama, pull request, dev y `main`).

Desde `~/repos/vuelta-atras-prod`, con `P` el commit anterior:

```bash
infra/desplegar-frontend.sh P prod
infra/desplegar-backend.sh P prod
```

Frontend primero: el frontend anterior funciona con el backend nuevo mientras
tanto, y al revés no siempre. Antes de volver atrás, revisar en el pull request
de `H` si trae migraciones de datos o recursos nuevos (buckets, tablas, dominios):
un recurso que el commit anterior no declara se borra al desplegarlo, y un bucket
con objetos falla al borrarse y queda huérfano. `main` se queda en `H`; lo que
corre en prod se anota en `docs/estado-actual.md`.

## Pruebas de punta a punta

```bash
cd Backend
node scripts/prueba-punta-a-punta.js --stage dev
node scripts/prueba-punta-a-punta.js --stage prod
node scripts/prueba-punta-a-punta.js --stage dev --borrar <tenantId>
```

Crea una empresa desechable, recorre por la API el primer ingreso de un
administrador y de una trabajadora (contraseña inicial, cambio, PIN,
enrolamiento, firma, asistencia sin conexión con vale), comprueba permisos, CORS y
cierre de sesión, y borra todo al terminar. Sale con 0 solo si todo pasó y el
borrado quedó confirmado. Necesita `s3:BypassGovernanceRetention` sobre el bucket
de evidencia. Lo que no alcanzó a borrar queda en
`~/.cache/buildandserve/e2e-pendientes-<stage>.json` y se borra en la corrida
siguiente.

Fallas transitorias: si falla un solo paso por tiempo de espera o un 5xx aislado,
se repite una vez. Si el mismo paso falla dos veces, es real. Una prueba
interrumpida deja su empresa desechable, que la siguiente corrida borra (también
borra toda desechable con más de una hora).

Las pruebas de Playwright del frontend son otra cosa: navegador real contra una
API simulada, sin AWS:

```bash
cd Frontend && VITE_API_URL=http://localhost:3001 npm run test:e2e
```

## Estado de salud

```bash
node Backend/scripts/salud-sistema.js
node Backend/scripts/salud-sistema.js --stage prod --salida ~/salud.html
```

Solo lee. Nueve comprobaciones por ambiente, entre ellas los recursos que le
quedan al stack. Correrlo antes y después de cada despliegue a prod. Detalle en
`docs/salud-sistema.md`.

## Scripts de operación

Se corren desde `Backend/`, con `AWS_PROFILE` y desde un checkout del commit que
está en prod (los textos, plazos y reglas salen del código con que se corre). Los
que escriben tienen un ensayo por omisión y piden una confirmación explícita.
Ninguno imprime RUT ni nombres salvo donde se dice.

| Script | Escribe | Cómo se confirma | Cuándo |
| --- | --- | --- | --- |
| `emitir-licencia.js` | Sí | `--confirmar` | Alta de una empresa nueva |
| `crear-empresa.js` | Sí | `--confirmar` | Alta tecleando los datos, cuando la empresa no hace su onboarding |
| `sembrar-ambiente.js` | Sí | `--confirmar` | Ambiente recién creado |
| `renovar-acceso-inicial.js` | Sí | `--ejecutar` y escribir `RENOVAR <n>` | Personas con la contraseña inicial vencida |
| `normalizar-roles.js` | Sí | `--ejecutar` y escribir `NORMALIZAR <n>` | Roles guardados como texto (incidente del 7 de diciembre) |
| `reparar-cuadrillas.js` | Sí | `--ejecutar` y escribir `VINCULAR <n>` | Cargas masivas que dejaron personas sin supervisor |
| `borrar-empresa.js` | Sí, borra | `--ejecutar <huella del ensayo>` | Empresas sin uso real |
| `contencion.js` | Sí | La acción y `--motivo` | Cuenta comprometida |
| `informe-brecha.js` | No | — | Después de contener un incidente |
| `reporte-cargos.js` | No | — | Revisión de los errores de cargos de diciembre |
| `medir-carga-masiva.js` | Solo dev | — | Medir una carga masiva grande |
| `prueba-punta-a-punta.js` | Empresa desechable | — | Después de cada despliegue |
| `salud-sistema.js` | No | — | Antes y después de desplegar |
| `simulacro-incidente.js` | Solo dev | `--confirmar` | Una vez por trimestre |
| `sembrar-demo-dev.js` | Solo dev | `--confirmar`; `--borrar` | Datos de ejemplo para probar pantallas |
| `volcar-agregados.js` | No | — | Antes de publicar la consola |
| `consola-usuarios.js` | No toca AWS | — | Crear usuarios de la consola |
| `registro-tratamientos.js` | No | — | Al cambiar el inventario de datos |

Los de migración y reparación tienen el detalle en `Backend/scripts/README.md`.

### emitir-licencia.js

La invitación de un solo uso con la que una empresa hace su propio onboarding en
`/onboarding`. Nosotros autorizamos; la empresa completa sus datos.

```bash
node scripts/emitir-licencia.js --stage prod --email maria.soto@constructora.cl
node scripts/emitir-licencia.js --stage prod --email maria.soto@constructora.cl \
    --empresa "Constructora Ejemplo SpA" --rut-empresa 76.111.999-0 --confirmar
node scripts/emitir-licencia.js --stage prod --email … --sin-correo --confirmar
node scripts/emitir-licencia.js --stage prod --listar
node scripts/emitir-licencia.js --stage prod --revocar <licenciaId> --confirmar
```

Sin `--confirmar` es un ensayo. El enlace vence en 7 días (`--dias <n>`). Viaja por
correo; con `--sin-correo` no se envía y se imprime una sola vez en la terminal
para entregarlo por otro canal. Si el correo falla, también se imprime una vez: la
tabla guarda solo su hash, así que no hay otra copia.

### crear-empresa.js y sembrar-ambiente.js

```bash
node scripts/crear-empresa.js --stage prod --datos empresa.json
node scripts/crear-empresa.js --stage prod --datos empresa.json --confirmar
node scripts/sembrar-ambiente.js --stage prod --datos empresa.json --confirmar
```

`crear-empresa.js` da de alta la empresa y su primer administrador, que recibe la
contraseña temporal por correo. `sembrar-ambiente.js` hace eso más el catálogo de
cargos con los kits del DS 44, sin datos de ejemplo. Los dos son idempotentes. El
formato de `empresa.json` está en `Backend/scripts/README.md`; el archivo no va al
repositorio.

### renovar-acceso-inicial.js, normalizar-roles.js y reparar-cuadrillas.js

```bash
node scripts/renovar-acceso-inicial.js --stage prod [--empresa <tenantId>] [--ejecutar]
node scripts/normalizar-roles.js --stage prod [--empresa <tenantId>] [--ejecutar]
node scripts/reparar-cuadrillas.js --stage prod [--empresa <tenantId>] [--dias <n>] [--ejecutar]
```

Primero siempre sin `--ejecutar`: el ensayo muestra por empresa qué haría. Con
`--ejecutar` muestran el mismo resumen y piden escribir la palabra y el número; sin
terminal se niegan. Solo escriben si el registro sigue como lo vio el ensayo, así
que repetirlos no duplica nada. Qué toca cada uno está en
`Backend/scripts/README.md`.

### borrar-empresa.js

```bash
node scripts/borrar-empresa.js --stage prod --empresa <uuid> --nombre "TCC"
node scripts/borrar-empresa.js --stage prod --empresa <uuid> --nombre "TCC" --ejecutar <huella>
```

Borra una empresa entera (tablas y todas las versiones de sus archivos). Solo para
empresas sin uso real; la supresión de datos de una persona es otro camino (D-17).
El ensayo da una huella del conjunto; la ejecución borra solo si encuentra
exactamente lo mismo. Se detiene si algo encontrado pertenece a otra empresa.

### contencion.js e informe-brecha.js

Ante una cuenta comprometida, en este orden (plan completo en
`docs/plan-respuesta-incidentes.md`):

```bash
node scripts/contencion.js --stage prod --operador <usuario-iam> --motivo "INC-2027-001 …" \
    preservar --empresa <tenantId> --desde <ISO> --hasta <ISO> --salida ~/preservado.json
node scripts/contencion.js --stage prod --operador <usuario-iam> --motivo "…" \
    revocar-sesiones --empresa <tenantId> --persona <personaId>
node scripts/contencion.js --stage prod --operador <usuario-iam> --motivo "…" \
    suspender --empresa <tenantId> --persona <personaId>
node scripts/informe-brecha.js --stage prod --actor <personaId> --desde <ISO> --hasta <ISO>
```

`preservar` va siempre primero: copia la auditoría de la ventana con su huella.
`reactivar` deshace `suspender`. Ninguna acción borra datos y cada una queda en la
auditoría con el operador. El motivo no lleva datos personales. `informe-brecha.js`
solo lee y dice qué datos de qué personas y empresas quedaron expuestos
(Ley 21.719); también acepta `--tabla` y `--prefijo`.

### medir-carga-masiva.js

```bash
node scripts/medir-carga-masiva.js --stage dev --filas 400
node scripts/medir-carga-masiva.js --stage dev --filas 400 --modo local
```

Solo dev, con una empresa desechable que se borra al terminar. `--modo local`
procesa la carga con el código del checkout, para comparar un arreglo contra lo
desplegado.

### Otros

- `simulacro-incidente.js --stage dev --rut <rut> --password <clave> --confirmar`:
  el simulacro trimestral de cuenta comprometida; comprueba que la auditoría
  permita reconstruir lo ocurrido.
- `sembrar-demo-dev.js --stage dev --confirmar` y `--borrar`: empresa `DEMO datos
  de ejemplo` para probar pantallas que agregan varias obras.
- `registro-tratamientos.js`: genera el registro de tratamientos para
  `docs/gobernanza-y-seguridad-de-datos.md`.
- `vista-previa-ticket.js`: vista previa de los correos de soporte.

## Consola

Aplicación interna que muestra agregados de todas las empresas y los tickets de
soporte. Pantallas y datos: `docs/consola-app.md`. Ingreso: `docs/consola-login.md`.

| | dev | prod |
| --- | --- | --- |
| Sitio | no hay sitio publicado: se usa la consola local en `http://localhost:5173` | `https://consola.buildandserve.cl` (stack `BuildAndServe-consola`) |
| API | `https://api-dev.buildandserve.cl` | `https://api.buildandserve.cl` |
| Parámetros | `/BuildAndServe/dev/consola/usuarios` y `/consola/firma` | `/BuildAndServe/prod/consola/usuarios` y `/consola/firma` |

### Los parámetros

Dos `SecureString` por ambiente, cifrados con la CMK del stack
(`alias/BuildAndServe-datos-<ambiente>`):

- `/BuildAndServe/<ambiente>/consola/usuarios`: una línea `usuario:hash` por
  persona, separadas por `;`. El hash no es la clave y no sirve para entrar.
- `/BuildAndServe/<ambiente>/consola/firma`: 64 caracteres hexadecimales con los
  que se firman los tokens de sesión.

El backend los lee en ejecución y los guarda 5 minutos por contenedor. Un cambio
llega a todas las funciones en 5 minutos como máximo, sin desplegar. No pasan por
`serverless.yml` ni por la plantilla de CloudFormation, así que no quedan en
claro en ninguna variable de la Lambda. Si un parámetro no existe, está vacío o
SSM falla, el ingreso responde 503 y el autorizador no deja pasar a nadie.

Los comandos de esta sección suponen:

```bash
export AWS_PROFILE=adrean_cchc AWS_REGION=us-east-1
STAGE=dev   # o prod
LLAVE=alias/BuildAndServe-datos-$STAGE
USUARIOS=/BuildAndServe/$STAGE/consola/usuarios
FIRMA=/BuildAndServe/$STAGE/consola/firma
```

Ver si existen, sin ver su valor:

```bash
aws ssm describe-parameters \
  --parameter-filters "Key=Name,Option=BeginsWith,Values=/BuildAndServe/$STAGE/consola/" \
  --query 'Parameters[].[Name,Type,KeyId,LastModifiedDate]' --output table
```

Quiénes tienen acceso, sin mostrar los hashes:

```bash
aws ssm get-parameter --name "$USUARIOS" --with-decryption --query Parameter.Value --output text \
  | tr ';' '\n' | cut -d: -f1
```

### Crear la firma (una vez por ambiente)

```bash
aws ssm put-parameter --name "$FIRMA" --type SecureString --key-id "$LLAVE" \
  --value "$(openssl rand -hex 32)"
```

El valor se genera dentro del comando: no pasa por la pantalla ni por el
historial, y nadie necesita conocerlo.

### Dar acceso a una persona

1. La persona, en su máquina y desde la raíz del repositorio (no necesita AWS
   ni `npm install`):
   ```bash
   node Backend/scripts/consola-usuarios.js <usuario>
   ```
   Imprime su clave una sola vez, que guarda en su gestor de claves y no manda a
   nadie, y la línea `usuario:hash`, que es lo único que manda.
2. Quien administra agrega esa línea. Con comillas simples, porque el hash lleva
   `$`:
   ```bash
   NUEVA='<usuario>:$scrypt$ln=15,r=8,p=1,pv=0$...'
   ```
   Si el parámetro todavía no existe (primera persona del ambiente):
   ```bash
   aws ssm put-parameter --name "$USUARIOS" --type SecureString --key-id "$LLAVE" --value "$NUEVA"
   ```
   Si ya existe:
   ```bash
   ACTUAL="$(aws ssm get-parameter --name "$USUARIOS" --with-decryption --query Parameter.Value --output text)"
   aws ssm put-parameter --name "$USUARIOS" --type SecureString --key-id "$LLAVE" --overwrite \
     --value "$ACTUAL;$NUEVA"
   ```
3. A los 5 minutos como máximo, la persona entra con su usuario y su clave.

Para cambiarle la clave a alguien, se le quita el acceso y se le da de nuevo con
la línea que genere.

### Quitar el acceso

```bash
QUITAR=<usuario>
ACTUAL="$(aws ssm get-parameter --name "$USUARIOS" --with-decryption --query Parameter.Value --output text)"
RESTO="$(printf '%s' "$ACTUAL" | tr ';' '\n' | grep -v "^$QUITAR:" | paste -sd ';' -)"
aws ssm put-parameter --name "$USUARIOS" --type SecureString --key-id "$LLAVE" --overwrite --value "$RESTO"
```

Si era la última persona, `RESTO` queda vacío y SSM no acepta un valor vacío: se
borra el parámetro (`aws ssm delete-parameter --name "$USUARIOS"`) y la consola
responde 503 hasta que vuelva a existir.

Quitar a alguien de la lista le impide volver a entrar, pero **no cierra la
sesión que ya tiene**: un token dura hasta 8 horas y solo se comprueba su firma.
Para cortarla de inmediato, se rota también la firma.

### Rotar la firma

```bash
aws ssm put-parameter --name "$FIRMA" --type SecureString --key-id "$LLAVE" --overwrite \
  --value "$(openssl rand -hex 32)"
```

Cierra todas las sesiones abiertas en 5 minutos como máximo, sin desplegar.
Quienes estén dentro vuelven a la pantalla de ingreso y entran con su misma
clave. Rotarla cuando alguien deja el equipo, y si se sospecha que se filtró.

### Dev: la consola local contra la API de dev

Dev no tiene sitio publicado. La consola se levanta en local y habla con
`api-dev`, que acepta el origen `http://localhost:5173`:

```bash
cd Consola
npm ci
VITE_API_CONSOLA=https://api-dev.buildandserve.cl npm run dev -- --port 5173 --strictPort
```

Se abre `http://localhost:5173` y se entra con un usuario de
`/BuildAndServe/dev/consola/usuarios`. `--strictPort` importa: en otro puerto el
CORS de dev rechaza las llamadas. Salud sigue saliendo de un archivo estático y
en este modo aparece vacía.

Para probar sin AWS, con datos inventados: `node Consola/servidor-local.mjs --ejemplo`
(`docs/consola-app.md`).

### Prod: desplegar y publicar

La consola sale de `main`: los dos scripts lo exigen. Se corren desde la carpeta
del commit (ver «La carpeta del commit»), en este orden:

1. El backend de prod con el commit, si todavía no lo tiene
   (`infra/desplegar-backend.sh <commit> prod`), y los parámetros de prod. La
   salida del despliegue dice si existen.
2. El certificado de `consola.buildandserve.cl` en ACM, en `us-east-1` (lo exige
   CloudFront). Ver si ya está:
   ```bash
   aws acm list-certificates --certificate-statuses ISSUED PENDING_VALIDATION \
     --query "CertificateSummaryList[?DomainName=='consola.buildandserve.cl'].[CertificateArn,Status]" --output table
   ```
   Si no hay ninguno:
   ```bash
   aws acm request-certificate --domain-name consola.buildandserve.cl --validation-method DNS
   ```
   y el CNAME de validación que imprime `desplegar-infra-consola.sh` va en
   Cloudflare, solo DNS (nube gris).
3. La infraestructura:
   ```bash
   infra/desplegar-infra-consola.sh <commit>
   ```
   La primera vez crea el stack `BuildAndServe-consola`. Sin certificado
   emitido, la distribución queda solo en `cloudfront.net` y el script lo avisa:
   cuando esté emitido se vuelve a correr. El aviso «la consola quedó SIN
   PUERTA» se refiere a la puerta opcional de CloudFront, que viene apagada: la
   puerta es la pantalla de ingreso.
4. En Cloudflare, el registro que imprime el paso 3: `CNAME consola ->
   dXXXX.cloudfront.net`, solo DNS (nube gris).
5. La publicación:
   ```bash
   infra/publicar-consola.sh <commit>
   ```
   Construye la consola apuntando a `https://api.buildandserve.cl` y la sube.
   Sin `--datos`, porque Salud es un archivo estático y se niega a subirlo sin
   la puerta de CloudFront.
6. Se entra en `https://consola.buildandserve.cl` con un usuario de
   `/BuildAndServe/prod/consola/usuarios`.

La CSP de la consola permite exactamente su propio origen, la API de prod y el
bucket de trabajo de prod (las capturas de los tickets). Si cambia el dominio de
la API, hay que cambiar `infra/consola.yml` y `infra/publicar-consola.sh`; una
prueba exige que coincidan.

## Mantenimiento del equipo local

- **Worktrees.** Después de cada despliegue a prod, borrar `despliegue-prod` y
  cualquier otro worktree que ya no se use: con `node_modules` cada uno ocupa unos
  850 MB.
  ```bash
  git worktree list
  git worktree remove ~/repos/<carpeta>
  git worktree prune
  ```
  `vuelta-atras-prod` se conserva, sin `node_modules`.
- **Después de un `git pull` que cambie un `package-lock.json`**, correr `npm ci`
  en esa aplicación. Si no, las pruebas corren con dependencias distintas de las
  del commit.
- **Dependabot** lee `.github/dependabot.yml` desde `main`, aunque sus pull
  requests apunten a `pruebas`. Un cambio de esa configuración rige recién cuando
  llega a `main`.
- **Hook contra el push directo.** `.githooks/pre-push` rechaza el push directo y
  el forzado a `main` y a `pruebas`. Cada persona lo activa una vez en su clon:
  ```bash
  git config core.hooksPath .githooks
  ```
  Solo quien despliega prod lo salta, y solo para mover `main` al commit probado:
  `git push --no-verify origin <commit>:main`.

## La pimienta de las credenciales

Llave en SSM (`/BuildAndServe/<stage>/credencial-pepper`) que se suma al scrypt de
contraseñas y PIN. Cómo crearla y rotarla: `Backend/scripts/README.md`.
