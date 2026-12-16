# Scripts operativos

Scripts que se ejecutan con credenciales de AWS, no desde la aplicacion. Los de
migracion siguen el patron `--dry-run` (default) / `--apply` y son idempotentes
salvo que se indique.

## prueba-punta-a-punta.js

La prueba que verifica cada despliegue, contra dev o prod:

```
AWS_PROFILE=<perfil> node scripts/prueba-punta-a-punta.js --stage dev
AWS_PROFILE=<perfil> node scripts/prueba-punta-a-punta.js --stage prod
AWS_PROFILE=<perfil> node scripts/prueba-punta-a-punta.js --stage dev --borrar <tenantId>
```

Crea una empresa desechable (nombre `E2E desechable <fecha> <azar>`) con
`crear-empresa.js`, recorre por la API lo que hace una persona desde el frontend
del ambiente y borra todo lo de la empresa al terminar, pase lo que pase. El
borrado busca por identificador, no por `tenantId`: hay elementos que no lo
llevan, como la traza de una firma. Se niega a borrar una empresa cuyo nombre no
tenga la marca. Lo que no se alcanza a borrar queda en
`~/.cache/buildandserve/e2e-pendientes-<stage>.json`, y la ejecución siguiente
lo borra primero. Los detalles están en `scripts/e2e/empresa-desechable.js`.

Necesita `s3:BypassGovernanceRetention` sobre el bucket de evidencia, que tiene
Object Lock en modo gobernanza.

## renovar-acceso-inicial.js

Deja vigente por el plazo de la contraseña inicial (`diasVigencia` en
`lib/acceso-inicial.json`, 14 días desde el 15 de diciembre de 2026), contado
desde que se corre, el acceso inicial de todas las personas que todavía no eligen
su contraseña, en todas las empresas o en una. Lo pidió la marcha blanca de
diciembre de 2026 para que nadie quede fuera mientras se activa el personal.

```
AWS_PROFILE=<perfil> node scripts/renovar-acceso-inicial.js --stage prod
AWS_PROFILE=<perfil> node scripts/renovar-acceso-inicial.js --stage prod --empresa <tenantId>
AWS_PROFILE=<perfil> node scripts/renovar-acceso-inicial.js --stage prod --ejecutar
```

Sin `--ejecutar` es un ensayo y no escribe nada. Con `--ejecutar` muestra el mismo
resumen y pide escribir `RENOVAR <n>`; sin terminal, se niega antes de leer nada.
No imprime RUT ni nombres de personas: por empresa (su identificador y su nombre)
muestra cuántas renovaría con la inicial todavía vigente, cuántas vencidas o sin
vencimiento, cuántas ya vencen dentro del plazo completo y cuántas tienen una
temporal de terreno vigente.

Quién se renueva: tiene acceso web, nunca eligió su contraseña (la misma
condición del botón: `activacionPendiente`, o una ficha vieja de D-13 con los
cuatro dígitos y sin vencimiento) y no está desvinculada, suspendida ni inactiva.
Incluye a quien tiene la inicial vencida, a quien tenía una temporal de terreno
que venció sin usarse y a las fichas pendientes sin contraseña. No toca:

- a quien ya eligió su contraseña;
- a quien tiene una temporal de terreno de 2 horas vigente;
- a las personas desvinculadas, suspendidas o inactivas, ni a las que no tienen
  acceso web;
- a quien ya tiene la inicial vigente hasta menos de un día antes del plazo
  completo (por ejemplo, una segunda corrida el mismo día, o alguien registrado
  hoy con el plazo nuevo). Así, repetir el script no vuelve a avisar a nadie.

Cada renovación pasa por el mismo camino que «Reactivar acceso inicial»
(`PersonaService.reactivarInicial`), con el operador (`aws sts
get-caller-identity`) como actor y «Soporte de Build & Serve» como nombre: en una
sola transacción fija el nuevo vencimiento, deja el aviso en la bandeja de la
persona y el registro sellado `credencial.inicial_reactivada` en la auditoría de
accesos. Además exige que la ficha siga como la vio el ensayo (mismo
`updatedAt`): si alguien la cambió entretanto (eligió su contraseña, la
desvincularon, la activaron en terreno), no la toca y la cuenta como «cambió».
Una ficha cuyo RUT no da contraseña inicial se cuenta aparte y se activa a mano.
Si falla algo inesperado (por ejemplo, un límite de DynamoDB), se detiene,
muestra lo que alcanzó a hacer y termina con error; volver a correrlo retoma sin
repetir lo hecho.

El plazo, el texto del aviso y el vencimiento salen del código con que se corre
el script, no del desplegado: córrelo desde el commit que está en prod.

## normalizar-roles.js

Pasa a código el rol guardado en cada persona (`"Persona trabajadora"` pasa a
`trabajador`, `"Supervisor"` a `supervisor`). Desde el 9 de diciembre de 2026 el
alta, la carga masiva y la edición guardan el código del rol del catálogo de la
empresa; antes guardaban el texto de la planilla o del formulario, y renombrar
un rol en Mi Empresa dejaba a esas personas sin tipo de rol: fuera de las
cuadrillas y sin los permisos del rol. Le pasó el 7 de diciembre de 2026 a una
empresa con 77 trabajadores. Este script arregla los datos guardados antes del
cambio.

```
AWS_PROFILE=<perfil> node scripts/normalizar-roles.js --stage prod
AWS_PROFILE=<perfil> node scripts/normalizar-roles.js --stage prod --empresa <tenantId>
AWS_PROFILE=<perfil> node scripts/normalizar-roles.js --stage prod --empresa <tenantId> --ejecutar
```

Sin `--ejecutar` es un ensayo y no escribe nada. Con `--ejecutar` pide escribir
`NORMALIZAR <n>` y, sin terminal, se niega. Por empresa muestra cuántas personas
pasan de cada nombre a cada código, y los roles que no están en el catálogo de
la empresa, que no se tocan. Solo escribe el atributo `rol`, y solo si sigue
siendo el que vio el ensayo: si alguien lo cambió entretanto, lo cuenta y no lo
pisa. No imprime RUT ni nombres de personas. Correrlo dos veces no cambia nada.

## reparar-cuadrillas.js

Vincula al supervisor de las personas creadas por una carga masiva que quedaron
sin él en su obra. Pasa, por ejemplo, cuando la carga no terminó nunca (alguna
fila quedó pendiente y la fase 2 no corrió) o cuando el supervisor se registró
después de la carga.

```
AWS_PROFILE=<perfil> node scripts/reparar-cuadrillas.js --stage prod
AWS_PROFILE=<perfil> node scripts/reparar-cuadrillas.js --stage prod --empresa <tenantId>
AWS_PROFILE=<perfil> node scripts/reparar-cuadrillas.js --stage prod --ejecutar
```

Sin `--ejecutar` es un ensayo y no escribe nada. Con `--ejecutar` muestra el mismo
resumen y pide escribir `VINCULAR <n>` antes de tocar algo; sin terminal, se
niega. Mira solo las cargas de los últimos 30 días (`--dias` acota más): las
filas de una carga vencen a los 30.

Por cada persona y obra de la carga, cuenta:

- **a vincular:** la persona sigue en la obra, sin supervisor, y el supervisor
  que pedía la planilla está en la empresa. Solo estas se escriben.
- **ya vinculadas.**
- **con otro supervisor:** alguien lo cambió a mano. No se toca.
- **supervisor que no está en la empresa**, **persona que ya no está** y **ya no
  está en esa obra:** no se tocan.
- **pidió supervisor, sin RUT reconocido:** la planilla traía algo en la columna,
  pero no un RUT de supervisor. Al crearse la persona se borraron los datos de la
  planilla, así que no hay de dónde sacarlo: se corrige a mano. Solo se cuentan en
  las cargas hechas después de este cambio; en las anteriores no queda rastro.

No imprime RUT ni nombres: solo empresa, carga y conteos. Es idempotente: una
segunda pasada no encuentra nada que vincular. La fila de la carga queda marcada
como vinculada, así que el resultado de la carga en la aplicación deja de
mostrarla sin supervisor.

## sembrar-ambiente.js

Deja un ambiente recien desplegado listo para usar: **empresa, administrador y
catalogo de cargos con los kits del DS 44**. Nada mas: sin obras, sin personal de
ejemplo, sin documentos de muestra. Un ambiente con datos de demostracion es uno
donde nadie distingue lo real de lo inventado.

```
AWS_PROFILE=<perfil> node scripts/sembrar-ambiente.js --stage prod --datos empresa.json [--confirmar]
```

Es idempotente en lo que importa: si la empresa ya existe no la duplica, y si el
catalogo ya esta cargado no lo pisa. Usa el mismo archivo de datos que
`crear-empresa.js`.

## crear-empresa.js

Alta de una empresa y de su primer administrador. **Es la unica via**: el alta
dejo de ser un endpoint publico (`POST /tenants/setup`), porque dependia de un
codigo compartido —fragil por diseno y vacio en los dos ambientes— y porque no
existe un rol de plataforma que pueda autorizarla desde dentro del sistema. Aca
la autorizacion es IAM y cada escritura queda en CloudTrail.

```
# Ensayo: valida los datos y la unicidad, no escribe nada.
AWS_PROFILE=<perfil> node scripts/crear-empresa.js --stage prod --datos empresa.json

# Alta real.
AWS_PROFILE=<perfil> node scripts/crear-empresa.js --stage prod --datos empresa.json --confirmar
```

`empresa.json`:

```json
{
  "nombre": "Constructora Ejemplo SpA",
  "rutEmpresa": "76.111.999-0",
  "admin": {
    "rut": "15.111.222-6",
    "nombre": "Maria",
    "apellidoPaterno": "Soto",
    "apellidoMaterno": "Rivas",
    "email": "maria.soto@ejemplo.cl"
  }
}
```

La contrasena temporal viaja por correo (SES) y se cambia en el primer ingreso;
solo se imprime en pantalla si el envio falla. Roles, cargos y preferencias
quedan en sus valores por defecto y se configuran despues desde Mi Empresa.

## La pimienta de las credenciales (no es un script, pero se opera a mano)

El PIN y la contrasena se hashean con scrypt mas una **pimienta**: una llave de
256 bits que vive en SSM, no en la tabla, y sin la cual un volcado de DynamoDB no
sirve para probar ni un intento. No la crea CloudFormation porque CloudFormation
no sabe crear parametros `SecureString`.

Ya existe una por ambiente, version 1:

```
/BuildAndServe/dev/credencial-pepper
/BuildAndServe/prod/credencial-pepper
```

Crearla donde no exista (cifrada con la CMK del stack, `ClaveDatos`):

```
AWS_PROFILE=<perfil> aws ssm put-parameter \
  --name /BuildAndServe/<stage>/credencial-pepper \
  --type SecureString --key-id <id de la CMK del stack> \
  --value "$(openssl rand -base64 32)"
```

El valor **no se imprime nunca**: se genera dentro del comando y no pasa por la
pantalla ni por el historial.

**Si se pierde**, nadie queda bloqueado para siempre pero sí para entrar: las
contrasenas se recuperan con el flujo de "olvide mi contrasena" y los PIN los
reconfigura la persona o un administrador. Es recuperable, no es indoloro.

**Rotarla** es crear la version nueva y dejar la anterior declarada mientras
queden hashes hechos con ella:

1. `CREDENCIAL_PEPPER_V: 2` en `serverless.yml` y el parametro nuevo en SSM.
2. `CREDENCIAL_PEPPER_ANTERIORES: "1:<valor anterior>"` mientras dure la
   transicion. Cada credencial se actualiza sola la proxima vez que su dueno
   entra, porque el hash guarda con que version se hizo.
3. Cuando ya no queden hashes con `pv=1`, se quita esa variable.

Sin el paso 2, un hash hecho con la version anterior **falla** en vez de
responder "credencial incorrecta". Es deliberado: decir que no coincide seria
mentir sobre algo que no se puede juzgar.

## migrate-to-personas.js
Migracion historica: une `Users` + `Workers` legacy en `Personas`.
```
node scripts/migrate-to-personas.js --stage dev [--dry-run]
```

## migrate-workerId-to-personaId.js
Normaliza referencias embebidas: copia `workerId -> personaId` en
`asignaciones`, `firmas`, `asistentes`, `trabajadores` y `afectado` de las
tablas Documents, SignatureRequests, Activities e Incidents. No borra
`workerId` (se retira en una limpieza posterior).
```
STAGE=dev node scripts/migrate-workerId-to-personaId.js --dry-run
STAGE=dev node scripts/migrate-workerId-to-personaId.js --apply
```

> ADVERTENCIA: NO ejecutar `--apply` en produccion sin backup previo de las
> tablas afectadas (habilitar Point-in-Time Recovery o exportar a S3 antes).
> Ejecutar siempre primero en `dev` y validar con `--dry-run`.

Nombres de tabla: se leen de las variables de entorno
(`DOCUMENTS_TABLE`, `SIGNATURE_REQUESTS_TABLE`, `ACTIVITIES_TABLE`,
`INCIDENTS_TABLE`); si no estan, se construyen como
`${SERVICE_NAME:-BuildAndServe}-<tabla>-${STAGE:-dev}`.

## quitar-notificaciones-sms.js

Migración puntual (2026-09-29): el aviso por SMS se abandonó y el código ya no lee
ni escribe `notificacionesSms`. Este script quita ese atributo de las fichas de
persona que lo tienen, para que la preferencia no quede guardada sin finalidad.
Solo lee las claves de las fichas afectadas, nunca datos personales. Por omisión
solo cuenta; con `--aplicar` borra. Es idempotente.

```
AWS_PROFILE=<perfil> node scripts/quitar-notificaciones-sms.js --stage prod            # cuenta
AWS_PROFILE=<perfil> node scripts/quitar-notificaciones-sms.js --stage prod --aplicar  # borra
```

## quitar-telefono.js

Migración puntual (2026-11-21): el sistema dejó de tratar el teléfono de la
persona, que no tenía finalidad. El código ya no lo pide, ni lo lee, ni lo
escribe, ni lo exporta; este script quita el atributo `telefono` de las fichas que
lo tienen. No toca `contactoEmergencia.telefono` (número de un tercero, para
emergencias en obra). Solo lee las claves de las fichas afectadas, nunca datos
personales. Por omisión solo cuenta; con `--aplicar` borra. Es idempotente.

```
AWS_PROFILE=<perfil> node scripts/quitar-telefono.js --stage dev            # cuenta
AWS_PROFILE=<perfil> node scripts/quitar-telefono.js --stage prod --aplicar  # borra
```
