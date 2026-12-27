# El ingreso a la consola de administración

| | |
|---|---|
| Pantalla | `Consola/src/pantallas/Ingresar.tsx` |
| Sesión en el navegador | `Consola/src/sesion.ts` |
| API | `Backend/handlers/consola/api.js` (`POST /consola/ingresar`, `GET /consola/agregados`) |
| Autorizador | `Backend/handlers/consola/autorizador.js` |
| Token | `Backend/lib/consola/sesion.js` |
| Claves | `node Backend/scripts/consola-usuarios.js` |
| Pruebas | `Backend/tests/consola-api.test.js` |

---

## 1. Por qué una sesión propia y no la de la aplicación

La aplicación ya tiene un ingreso probado: scrypt, bloqueo por intentos, sesiones
en tabla. Reusarlo era lo primero que miramos. No se hizo por una razón que no es
técnica:

> **Quien entra a la consola no es una persona de ninguna constructora.**

El autorizador de la aplicación resuelve, sobre todo, el `tenantId`: a qué
empresa pertenece quien pregunta. La consola mira a todas. Para pasar por ahí
habría que darle a cada administrador una ficha dentro de algún tenant — y esa
ficha, además de mentir sobre quién es, tendría acceso a esa empresa.

Así que la consola tiene su propio autorizador y sus propias sesiones. Lo que sí
se reutiliza es lo que no conviene reinventar: **el mismo scrypt con pimienta**
que guarda las contraseñas de las personas (`lib/credenciales.js`).

## 2. Dos llaves, como en el resto del sistema

1. **El autorizador de API Gateway** (`sesionConsola`) no deja que una petición
   sin token válido llegue siquiera al handler.
2. **El handler lo vuelve a comprobar** por su cuenta.

Es el mismo patrón que `docs/…` describe para la aplicación: una para que el
error se vea temprano, la otra para que, si alguien quitara el autorizador de la
ruta, la ruta quede **cerrada y no abierta**.

El autorizador **no cachea** (`resultTtlInSeconds: 0`). El de la aplicación
cachea 60 s para ahorrarse una lectura de DynamoDB; este no lee nada —verificar
una firma son microsegundos—, así que cachear solo alargaría la vida de un token
recién vencido.

## 3. El token

Va firmado con HMAC-SHA256 y lleva el vencimiento adentro, así que no hay tabla
de sesiones que consultar.

**La contracara, dicha de frente: un token emitido vale hasta que vence y no se
puede revocar antes.** Por eso dura **8 horas** —una jornada— y por eso vive en
`sessionStorage` y no en `localStorage`: en un computador compartido, la sesión
no sigue abierta para quien lo use después.

Si alguna vez hace falta cerrar sesión de verdad, el camino es el de la
aplicación: guardar la sesión en tabla y borrarla. Hoy no se hizo porque son dos
personas y una tabla más son recursos del stack (`docs/salud-sistema.md` §7).

## 4. Lo que el ingreso no dice

Responde **siempre lo mismo** —«Usuario o clave incorrectos.»— tanto si el
usuario no existe como si la clave está mal. Y hace algo menos visible:

> Cuando el usuario **no existe**, igual verifica con scrypt, contra un hash
> señuelo calculado una vez por contenedor.

Sin eso, un usuario inexistente contestaría en ~1 ms y uno real en ~100, y esa
diferencia —medible desde afuera, sin credenciales— va diciendo qué usuarios
existen. Con dos usuarios, saber cuál existe es media contraseña regalada. Una
prueba mide los dos caminos y exige que estén en el mismo orden de magnitud.

El límite de tasa es **2 por segundo, ráfaga 4**: mucho más estricto que el
ingreso de la aplicación (20/s), que tiene que aguantar el inicio de turno de
varias obras. Acá no hay ninguna razón legítima para pedirlo seguido.

## 5. Las claves

```bash
node Backend/scripts/consola-usuarios.js <usuario>
```

Cada persona lo corre en su máquina, sin AWS. Imprime su clave **una sola vez**
y no la guarda, y la línea `usuario:hash`, que es lo único que se manda a quien
administra. Esa línea va al parámetro `/BuildAndServe/<stage>/consola/usuarios`
(`docs/operations.md`, «Consola»).

El hash se hace sin pimienta (`pv=0`), porque la pimienta vive en SSM y quien
genera su clave no tiene acceso. No hace falta: la pimienta existe para que un
PIN de cuatro dígitos no se pueda probar contra un hash robado, y esta clave son
160 bits al azar.

### El separador es `;` y no `,`

No es un detalle de estilo. El hash de scrypt lleva comas adentro:

```
$scrypt$ln=15,r=8,p=1,pv=0$sal$clave
```

Con coma como separador, cada hash se partía en pedazos y **nadie podía entrar**,
con un mensaje de «clave incorrecta» que no apuntaba a nada. Lo encontró una
prueba que usa un hash de verdad en vez de uno inventado, y esa prueba quedó.

## 6. Parámetros y variables

| Qué | Dónde | Qué pasa si falta |
|---|---|---|
| `/BuildAndServe/<stage>/consola/usuarios` (SSM, `SecureString`) | Lambda de la API | Nadie entra: el ingreso responde 503 diciendo que no hay usuarios configurados |
| `/BuildAndServe/<stage>/consola/firma` (SSM, `SecureString`) | Lambda de la API y autorizador | **Nadie entra**: sin secreto no se emite ni se lee ningún token. Es a propósito: un parámetro faltante tiene que cerrar la consola, no abrirla |
| `VITE_API_CONSOLA` | build de la consola | Ausente: la consola lo dice. Vacía: mismo origen (así corre en local). En el sitio publicado son orígenes distintos, así que ahí es obligatoria |

Los dos parámetros se leen en ejecución, con permiso `ssm:GetParameter` solo
sobre esas rutas, y quedan 5 minutos en memoria de cada contenedor. No se
resuelven con `${ssm:...}` al desplegar porque así el valor quedaría en claro en
las variables de la Lambda y en la plantilla de CloudFormation. Una falla de SSM
cierra la consola igual que un parámetro ausente. En las pruebas y en el
servidor local, `CONSOLA_USUARIOS` y `CONSOLA_FIRMA` del entorno ganan sobre SSM.

## 7. Qué ve la API, y qué no

El rol de la función (`RolConsolaApi`) recorre la tabla de agregados, lee y
cambia el estado de los tickets, escribe la traza de quién leyó un ticket, lee
las capturas de los tickets en S3, descifra con la CMK del stack y lee cuatro
parámetros de SSM por su ruta exacta: los dos de la consola, la pimienta (para
verificar la clave) y la llave HMAC (para sellar la traza). No alcanza las
tablas de la aplicación y no puede borrar nada. Una prueba
(`Backend/tests/consola-secretos.test.js`) falla si la función o el autorizador
leen un parámetro sobre el que su rol no tiene permiso.

## 8. Qué queda afuera

| Qué | Por qué |
|---|---|
| **MFA** | No lo tiene. Para dos personas y una consola de solo lectura se aceptó; para más personas, no alcanza |
| **Cierre de sesión inmediato** | El token no se puede revocar antes de sus 8 horas (sección 3) |
| **Rotación de claves** | Cambiar una clave es volver a desplegar con el hash nuevo |
| **Registro de quién entró** | Hoy solo los registros de la Lambda. La auditoría de la aplicación es por tenant y acá no hay tenant |

El destino, si la consola crece, es SSO contra el IAM Identity Center. Esto es lo
que corresponde a dos personas, y está escrito para poder reemplazarse.
