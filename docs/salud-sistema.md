# Panel de salud del sistema

Responde una sola pregunta: **¿está sano el sistema, y me enteraría si no lo
estuviera?**

| | |
|---|---|
| Script | `Backend/scripts/salud-sistema.js` |
| Página | `Backend/scripts/salud-sistema-html.js` |
| Uso | `node scripts/salud-sistema.js [--stage dev\|prod\|ambos] [--salida x.html] [--json]` |
| Permisos | Solo lectura. No despliega, no escribe en ninguna tabla |

```bash
cd Backend
AWS_PROFILE=... node scripts/salud-sistema.js
# imprime el resumen por consola y escribe el panel en /tmp/salud-sistema.html
```

---

## 1. Por qué un script y no una pantalla

Porque la pantalla correcta es la de la consola de administración, que todavía no
existe (`docs/consola-infra.md`). Y porque poner un panel de plataforma dentro de
la aplicación rompería lo único que esta promete: que **toda ruta toma el
`tenantId` de la sesión**. Un panel que mira los dos ambientes y todas las
empresas no cabe ahí.

Es el mismo patrón de los otros scripts de operación —`informe-brecha.js`,
`contencion.js`, `simulacro-incidente.js`—: *«el operador la consulta con sus
credenciales de AWS»*. Cuando exista la consola, este script es la fuente de su
pantalla de salud; el cálculo ya está separado de la presentación justamente para
eso.

## 2. La primera comprobación no son las alarmas

Es **«¿alguien se enteraría?»**, y va primero por un hecho de este sistema:

> Entre el ~21 de septiembre y el 20 de noviembre de 2026, las alarmas no le
> avisaban a nadie. La suscripción al tópico nunca se confirmó y SNS la borró a
> los tres días. **Dos meses sin vigilancia, con las seis alarmas en `OK`.**

Un panel que solo mirara el estado de las alarmas habría dicho que todo estaba
bien durante esos dos meses. Así que el panel comprueba primero a los vigilantes:

- Cuántas suscripciones **confirmadas** tiene el tópico de alarmas de cada
  ambiente. Cero es `Con problemas`, no un aviso.
- Si alguna quedó en `PendingConfirmation`, que no recibe nada y SNS borra a los
  tres días.

## 3. Qué mira, y por qué cada cosa

| Bloque | Qué responde | Por qué está |
|---|---|---|
| **¿Alguien se enteraría?** | ¿El tópico tiene destinatarios confirmados? | Sección 2 |
| **Alarmas** | ¿Alguna disparada? ¿Están las seis? | Que falte una alarma es peor que que suene |
| **Despliegue** | ¿El stack está sano y de cuándo es? | Un `ROLLBACK` a medias deja el ambiente en un estado que nadie declaró |
| **La API responde** | ¿Contesta algo? | Un `401` es salud: la API está en pie y negando, que es su trabajo. Lo que importa es que no sea 5xx ni silencio |
| **Procesos nocturnos** | ¿Corrieron en plazo? | Un proceso que deja de correr **no dispara ninguna alarma**: simplemente no pasa nada |
| **Colas** | ¿Hay trabajo atascado o perdido? | Una cola de fallidos con mensajes es trabajo que se perdió |
| **Incidencias propias** | `FallosDependencia`, `EventoSospechoso`, `ValesInvalidos`, `PinBloqueado` | Son los fallos que el sistema esconde a propósito hacia afuera (`lib/degradacion.js`) |
| **Errores de funciones** | ¿Alguna Lambda revienta? | Lo que encontró el bug de la sección 6 |
| **Certificados** | ¿Cuántos días de holgura? | Un certificado vencido tumba el sitio entero y no dispara ninguna alarma del sistema |

## 4. Los cuatro estados, y por qué hay cuatro y no tres

`Bien` · `Con avisos` · `Con problemas` · **`No se pudo medir`**

El cuarto es el que importa. Si una consulta a AWS falla —credenciales vencidas,
un permiso que falta, la región equivocada— el panel **no dice que ese bloque esté
bien**: dice que no lo sabe. Un panel que confunde «no medí» con «está bien» es
peor que no tener panel, porque da una tranquilidad que no corresponde.

Por lo mismo, **el estado general es el peor de todos los bloques**: con un solo
problema, el panel no dice «bien».

### Lo que NO es un problema

`INSUFFICIENT_DATA` en una alarma es lo normal. Vigilan cosas que casi nunca
pasan —un vale inválido, un evento sospechoso—, así que la mayor parte del tiempo
no hay datos que evaluar. Se informa como `No se pudo medir` y no como problema. Lo
que sí sería un problema es que la alarma no exista.

## 5. Un bloque que falla no tumba el panel

Cada comprobación va envuelta: si revienta, ese bloque queda en `No se pudo medir`
con el motivo, y las demás siguen. Un panel de salud que se cae cuando algo está
mal es exactamente lo contrario de lo que se necesita.

## 6. Lo que encontró en su primera corrida

El 26 de noviembre de 2026, apenas corrió:

> `BuildAndServe-prod-alertasDerechos`: 3 errores en 24 h.

Era `AccessDeniedException`: al rol compartido le faltaba `dynamodb:Scan` sobre la
tabla de gobernanza, y **el aviso diario de plazos de solicitudes de derechos
(Ley 21.719) no corría en producción**, con al menos dos días de fallas seguidas.
Ninguna alarma lo notaba, porque vigilan métricas propias y no errores de Lambda.

Arreglado en `tests/permisos-scan-nocturnos.test.js` y el permiso correspondiente.
Es el caso de uso del panel en una frase: **no mide lo que ya tiene alarma, mide
lo que no la tiene.**

## 7. Lo que falta

| Qué | Por qué todavía no |
|---|---|
| Que corra solo y avise | Hoy se corre a mano. Lo natural es una tarea programada que publique en el tópico de alarmas si el estado general no es `Bien` |
| Una alarma sobre errores de Lambda | Es el hueco que dejó pasar el bug de la sección 6. Una alarma por `Errors` de las funciones nocturnas lo habría dicho en el día |
| Estado de `agregadosDiarios` | Aparece como `No se pudo medir` hasta que se despliegue (`docs/consola-agregados.md`) |
| La pantalla en la consola | Fase D. El cálculo ya está separado de la página para poder reusarlo |
