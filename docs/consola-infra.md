# Infraestructura de la consola de administración

El sitio de la consola interna: `consola.buildandserve.cl`, servido desde un
bucket privado por CloudFront, en un stack propio.

| | |
|---|---|
| Plantilla | `infra/consola.yml` |
| Despliegue | `infra/desplegar-infra-consola.sh <commit>` |
| Stack | `BuildAndServe-consola` |
| Rama | Solo desde `main` (es parte de producción) |
| Pruebas | `Backend/tests/consola-infra.test.js` |

---

## 1. Por qué un stack aparte

No es una excepción: en esta cuenta ya hay tres stacks (`BuildAndServe-prod`,
`BuildAndServe-dev` y `BuildAndServe-frontend`). La consola es el cuarto, con el
mismo criterio.

Lo que lo decidió fue una pieza del propio repositorio. El equipo construyó
`infra/cambios-solo-dev.js` y una prueba que **rechaza un change set de dev si
toca algún recurso que no sea de dev**: existe porque meter dos ambientes en un
stack hace que desplegar uno ponga en riesgo al otro. Meter la consola en
`infra/frontend.yml` obligaría a inventar un tercer modo en esa máquina.

Con stack propio:

- Desplegar la consola **nunca** puede tocar el CDN que les sirve a las
  constructoras.
- No arrastra la maquinaria de CSP con hashes del build de la aplicación, que la
  consola no necesita.
- Su rol de publicación alcanza solo lo suyo, y el de la aplicación solo lo de
  la aplicación.

Lo que cuesta: un script de despliegue más (con el chequeo de versión que exige
`dominios-propios.test.js`), un OAC propio —en `frontend.yml` prod y dev
comparten el suyo— y un orden de despliegue que documentar.

**En esta etapa no hay acoplamiento ninguno**: un sitio estático no necesita nada
del stack de la aplicación. El acoplamiento aparece cuando la consola tenga que
leer `AGREGADOS_TABLE`: ahí habrá una referencia `${cf:...}` como la que ya usa
`Backend/serverless.yml:48`, y con ella un orden de despliegue obligatorio.

## 2. Por qué subdominio propio y no una ruta de `buildandserve.cl`

Mismo dominio significa **cookies y `localStorage` compartidos**. Una sesión de
consola y una de trabajador conviviendo en el mismo origen es exactamente el tipo
de cosa que después nadie entiende cómo se filtró.

Con subdominio propio hay CSP propia, sesión propia y despliegue independiente. Y
quien llegue por la URL de `cloudfront.net` es redirigido con 301 al dominio
propio, para que no queden dos orígenes vivos con sesiones distintas.

### El nombre

`consola.buildandserve.cl`. Se descartó `admin.` porque es lo primero que prueba
cualquiera, y `soporte.` porque la consola es más que soporte: también son
estadísticas y uso.

El nombre no es un control de seguridad —la autenticación lo es— pero sin lista
de IP no hay razón para regalar el más adivinable.

## 3. Lo que este sitio tiene y el de la aplicación no

### `X-Robots-Tag: noindex, nofollow, noarchive`

La consola no se indexa nunca. Un buscador que la indexe convierte el nombre del
subdominio en público: la autenticación sigue en pie, pero deja de haber ninguna
fricción para llegar a la puerta.

La aplicación **no** lleva esta cabecera, y hay una prueba que lo exige en los dos
sentidos: si algún día aparece en `frontend.yml`, es que alguien copió de acá sin
mirar.

### Una CSP más estricta

Sin `unsafe-inline`, sin `unsafe-eval`, y con solo dos orígenes externos: la
API de prod y el bucket de trabajo de prod, del que llegan las capturas de los
tickets como URL firmada:

```
default-src 'self'; img-src 'self' data: https://buildandserve-trabajo-prod.s3.us-east-1.amazonaws.com;
style-src 'self'; script-src 'self'; connect-src 'self' https://api.buildandserve.cl;
frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'
```

La consola la escribimos nosotros y no carga nada de terceros. La de la
aplicación tiene que permitir más porque sirve a navegadores en obra.

La API tiene que coincidir con la que usa `infra/publicar-consola.sh` al
construir (`VITE_API_CONSOLA`), y el CORS de la API de prod tiene que aceptar
`https://consola.buildandserve.cl` (`corsOriginsApi` en `serverless.yml`). Lo
exige `Backend/tests/consola-infra.test.js`. Se puede reemplazar con el parámetro
`Csp`.

## 4. El certificado se descubre, no se escribe

El script busca entre los certificados **emitidos** de ACM uno cuyos nombres
incluyan el dominio, con coincidencia exacta (`grep -qx`, no por prefijo). Es el
mismo mecanismo de `desplegar-infra-frontend.sh`.

Si no existe, **el despliegue sigue**: la distribución se crea y sirve en
`cloudfront.net`, y el script lo avisa. Así pedir el certificado y aplicar la
infraestructura no tienen que coincidir en el tiempo. Si hay uno pendiente de
validación, el script imprime el CNAME que falta.

> Sin certificado, CloudFront no permite subir el TLS mínimo: queda en TLSv1
> (es el mismo caso de D-14). Con certificado, TLSv1.2_2021.

## 5. Los dos registros de Cloudflare

El DNS está en **Cloudflare con nube gris** (sin proxy): `buildandserve.cl`
resuelve directo a IPs de CloudFront, y no hay ninguna zona en Route 53.

Hacen falta **dos** registros, y los dos los crea quien tiene acceso a Cloudflare:

| Cuándo | Registro |
|---|---|
| Al pedir el certificado | El `CNAME` de validación que imprime ACM |
| Después de desplegar | `CNAME  consola  →  <dominio de la distribución>` |

El script imprime el segundo al terminar. **Hasta que exista, el dominio no
resuelve**, aunque el stack esté desplegado y el certificado emitido.

## 6. El WAF no se crea acá

Se pasa su ARN con `WEB_ACL_ARN` si existe; vacío, la distribución va sin WAF.

Está como parámetro y no dentro de la plantilla porque es una **decisión de
presupuesto**: un Web ACL cuesta del orden de US$5 al mes más ~US$1 por regla, y
operar la plataforma entera cuesta hoy **US$0,11 al mes** (`docs/poc-ebco.md`).
Es unas cincuenta veces el gasto actual.

Se quitó la lista de IP a pedido del equipo, así que el WAF queda haciendo todo
el trabajo de filtrado perimetral. La alternativa barata es dejar solo Cognito
con MFA obligatoria y sumar el WAF cuando haya algo que valga la pena atacar.

## 7. La publicación y la MFA

Rol propio, `BuildAndServe-publicador-consola`, que alcanza **solo** el bucket y
la distribución de la consola.

`ExigirMfaPublicador` queda en `false`. No es un descuido: hoy **ningún usuario
IAM tiene MFA registrada** —comprobado con la CLI: `Adrean` 0 dispositivos,
`Benjamin` 0, `eiri-vercel-s3` 0—, y con `true` sin MFA nadie podría publicar. El
script lo avisa en cada corrida, para que no se quede así por olvido.

Se pasa a `true` el mismo día que se registre. Es el punto 5 de la etapa siguiente
en `docs/estado-actual.md`.

> El acceso de las personas a AWS es por **IAM Identity Center** (SSO), y ahí la
> MFA puede estar activa; eso solo se ve en la consola de Identity Center, no hay
> API que lo responda. Lo que está comprobado es que los usuarios IAM, que son los
> que asumen este rol, no la tienen.

## 8. La puerta: autenticación básica en el borde

### Por qué en CloudFront y no en la aplicación

Una pantalla de ingreso dentro de la consola **no protegería nada**. El sitio es
estático: `datos/agregados.json` se pide directo y el bucket lo entrega, sin
pasar por ningún código de la aplicación.

```
curl https://consola.buildandserve.cl/datos/agregados.json
```

Con un login en React, eso devuelve los conteos de todas las constructoras. Así
que la puerta está en la distribución, **antes** del archivo.

### Dónde y en qué orden

Una sola función de CloudFront (`Borde`) en `viewer-request`, porque CloudFront
admite una por tipo de evento y la puerta y la redirección al dominio propio
ocurren las dos ahí. Hace primero la redirección y después la puerta: al revés
pediría la clave en un host del que el navegador se va a ir igual, y la
autenticación básica es por origen, así que preguntaría dos veces.

**`viewer-request` y no `origin-request`**: ahí corre antes de la caché, así que
también se autentica lo que CloudFront ya tiene guardado. En `origin-request`, un
archivo en caché se entregaría sin clave.

### La plantilla no lleva contraseñas

El parámetro `HashesUsuarios` son **SHA-256 de `usuario:clave`**, no claves. El
runtime 2.0 de CloudFront Functions trae `crypto`, así que el hash se calcula en
el borde y se compara con la lista. Quien pueda leer el código de la función
—cualquiera con `cloudfront:GetFunction` en la cuenta— ve hashes.

La comparación recorre los 64 caracteres y no corta en el primero distinto.
`tests/consola-puerta.test.js` la prueba sola, cambiando un carácter en cada una
de las 64 posiciones: cualquier comparación parcial —por prefijo, por sufijo, por
`indexOf`— deja pasar al menos una, y una sola que pase es una clave que entra.
Esa prueba existe porque sin ella debilitar la comparación no hacía fallar nada.

Las claves las genera, y las muestra una sola vez:

```bash
node Backend/scripts/consola-credenciales.js
# -> adrean    XXXXX-XXXXX-XXXXX-XXXXX-XXXXX
#    export CONSOLA_HASHES='<hash>,<hash>'
```

Son 160 bits en base32 sin vocales, para poder dictarlas sin confusión. **El
largo importa**: un SHA-256 sin sal de una clave corta se rompe por fuerza bruta,
así que no se reemplazan por algo elegido a mano.

### Lo que esta puerta no es

Es provisoria y conviene decirlo claro:

| Lo que no tiene | Consecuencia |
|---|---|
| MFA | Quien tenga la clave entra |
| Sesión por persona | La clave se comparte entera; no hay cierre de sesión |
| Rastro de quién entró | Solo los registros de CloudFront, por IP y hora |
| Rotación | Cambiar una clave es volver a desplegar el stack |

El destino es el ingreso de la propia aplicación —que ya existe, con scrypt,
bloqueo por intentos y sesiones en tabla— sirviendo los agregados desde una API
autenticada, y la consola sin un dato adentro. Esto alcanza para dos personas y
para esta semana, no para diez personas ni para seis meses.

### Sin puerta no se suben datos

Si `HashesUsuarios` queda vacío, el sitio queda abierto —que es el estado en que
va **vacío**, para poder revisarlo— y el stack lo dice en la salida
`TienePuerta`. `infra/publicar-consola.sh` la lee y **se niega** a subir datos
reales en ese estado, en vez de confiar en que nadie se olvide.

Y después de publicar comprueba desde afuera que la puerta esté cerrada: pide
`/datos/agregados.json` sin credenciales y exige un `401`. Desplegar sin error no
prueba que la puerta funcione.

## 9. Publicar

```bash
infra/publicar-consola.sh <commit en main>                      # vacía
infra/publicar-consola.sh <commit en main> --datos ~/datos-consola   # con datos
```

Construye `Consola/` desde el commit en un worktree limpio, corre sus pruebas,
sube a S3 e invalida.

**Los datos reales no viven en el repositorio.** `Consola/public/datos/*.json`
está en `.gitignore` y una prueba exige que siga fuera (`Consola/tests/forma-datos.test.mjs`):
los conteos de todas las constructoras no se commitean. Se pasan por `--datos`,
desde una carpeta del disco de quien publica, y se copian al build en el momento
de subir.

## 10. Orden para levantarlo

1. Pedir el certificado: `aws acm request-certificate --domain-name
   consola.buildandserve.cl --validation-method DNS`
2. Crear en Cloudflare el CNAME de validación que devuelve ACM. Esperar
   `ISSUED`.
3. `infra/desplegar-infra-consola.sh <commit en main>`
4. Crear en Cloudflare el `CNAME consola → <distribución>` que imprime el script.
5. Generar las credenciales y volver a desplegar con `CONSOLA_HASHES`
   (sección 8). Sin esto, el paso 6 no sube datos.
6. `infra/publicar-consola.sh <commit en main> --datos <carpeta>`

Los pasos 3 y 4 se pueden hacer antes del 2; la distribución queda en
`cloudfront.net` mientras tanto.
