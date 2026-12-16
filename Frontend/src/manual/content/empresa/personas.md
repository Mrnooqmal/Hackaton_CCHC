# Personas

El módulo **Personas** es el registro de quienes trabajan en tu empresa. Aquí das de alta a
cada persona, defines su **rol** (qué puede hacer en la plataforma) y su **cargo** (qué hace en
obra), y armas el equipo de cada obra.

## Dos vistas del mismo módulo

Lo que ves en **Personas** depende de dónde estás:

- **En la vista de empresa** — el **directorio completo** de la empresa. Aquí se **da de alta**
  a la gente (una a una o con **Carga masiva**). Puedes buscar por nombre o RUT y filtrar por
  rol y cargo.
- **Dentro de una obra** — el **equipo de esa obra**, ordenado por cuadrillas. Aquí solo se suma
  a personas **que ya existen en la empresa**.

![Directorio de personas con los botones Nueva persona y Carga masiva](/img/personas/listado.png)

:::: solo personas.crear
## Agregar una persona

1. En la vista de empresa, toca **Nueva persona**.
2. Completa las secciones:
   - **Datos personales** — **RUT** y **Nombre** *(obligatorios)*, apellidos, fecha de
     nacimiento y correo.
   - **Acceso y rol** — el **Rol** *(obligatorio)*, el **Cargo** (define qué le exige el DS 44)
     y el nivel de escolaridad.
   - **Asignación a obras** *(opcional)* — al asignarla a una obra empieza su **onboarding DS
     44** en esa obra. Si elegiste una obra al entrar, aparece marcada. Si la obra tiene
     supervisores, puedes elegir su **cuadrilla**.
   - **Contacto de emergencia** *(opcional)* — va al expediente del trabajador.
3. Guarda. Verás **Persona creada**.

![Formulario de nueva persona](/img/personas/nueva-persona.png)

::: info Su primer acceso
Toda persona registrada entra la primera vez con su RUT y los **cuatro primeros dígitos de su
RUT** como contraseña, durante **{{diasAccesoInicial}} días**. Al entrar elige su contraseña y crea su PIN de firma.
Si pasan los {{diasAccesoInicial}} días sin que entre, abre su ficha y toca **Reactivar acceso inicial**, o en
**Activar accesos** elige la obra y toca **Reactivar acceso inicial** para darles otros {{diasAccesoInicial}} días a
todas las personas de esa obra que todavía no entran. Queda registrado quién lo hizo, y cada
persona recibe un aviso.

Mientras tanto, cualquiera que conozca su RUT puede entrar como esa persona: pídeles que entren
pronto. Si prefieres no esperar, con la persona presente toca **Activar acceso**: aparece una
**contraseña temporal** que vence en **2 horas** y los cuatro dígitos dejan de servir.

Si la persona tiene correo, al crearla le llega además un enlace para elegir su contraseña (vence
en 72 horas). Desde su ficha puedes volver a enviarlo con **Enviar enlace a su correo**.
:::

> **Rol ≠ Cargo.** El **rol** es el nivel de acceso en la plataforma. El **cargo** es su oficio
> en obra y define qué documentos y capacitaciones de seguridad le corresponden. Una persona
> tiene un rol y puede tener uno o más cargos.
::::

:::: solo personas.crear
## Carga masiva

Para registrar a muchas personas de una vez, en la vista de empresa toca **Carga masiva**. Son
tres pasos:

1. **Subir** — toca **Descargar plantilla Excel**: trae los roles, cargos y obras de tu empresa
   como desplegables. Complétala (una fila por persona; el supervisor de la cuadrilla se indica
   por su RUT, y la cuadrilla se arma por obra: una fila sin obra queda sin supervisor), arrástrala o búscala en tu equipo y toca **Revisar el archivo**. **Subir el
   archivo no crea a nadie todavía.**
2. **Revisar y corregir** — ves cada fila marcada como **Listo**, **Con advertencia** o **Con
   error**. Con **Solo con problemas** te enfocas en lo que hay que arreglar. Toda fila sin
   error entra en la carga; una fila con error entra sola apenas la corriges en la tabla. Si no
   quieres cargar a alguien, selecciona su fila y toca **Excluir de la carga**: queda marcada
   **Excluida por ti**, con un botón **Incluir** para volver atrás. Abajo se lee cuántas filas
   quedan fuera y por qué, y el botón dice cuántas personas se crearán. Si alguien quedará sin
   supervisor, un aviso arriba dice en qué fila y qué hacer. Si quieres, marca
   **Enviar enlace de activación a quienes tienen correo**.
3. **Resultado** — la carga se procesa por partes y muestra cuántas personas se **crearon**,
   cuántas están **pendientes** y cuántas **fallaron**, con el motivo. Lo que falló por un
   problema pasajero se puede reintentar; las filas con datos inválidos o duplicados se
   corrigen en la planilla y se vuelven a cargar. Si alguien quedó **sin supervisor**, el
   resultado dice en qué filas y por qué: se le asigna después desde el equipo de la obra.

Abajo, **Cargas recientes** muestra las cargas anteriores.

![Carga masiva: descargar la plantilla y subir el archivo](/img/personas/carga-masiva.png)
::::

## La ficha de una persona

Al tocar a una persona se abre su **ficha**, con su foto, nombre, cargo y estado, y dos
pestañas:

- **Datos** — datos personales, **contacto de emergencia**, **vigilancia de salud**,
  **entregas de EPP**, su **acceso a la plataforma** (activarlo) y su **PIN de firma**.
- **Asignaciones** — su **onboarding DS 44** (qué está completado, pendiente o no aplica), sus
  **obras** actuales y anteriores, el **historial de cumplimiento** con todas sus firmas, sus
  **cursos y certificaciones**, sus **capacitaciones y actividades** y sus **evidencias vigentes**
  (examen de altura, certificados). En **Asignar contenido** hay atajos para dirigirle un
  **Documento**, una **Actividad** o una **Encuesta**.

Arriba están **Editar** y **Exportar ficha**.

En el onboarding, quien puede actualizarlo ve **Subir** o **Reemplazar** junto a los documentos
propios de la persona (no los compartidos con otras). Reemplazar uno que ya tiene firmas pide confirmación: las firmas
quedan con la versión anterior y hay que firmar de nuevo. Un ítem **Sin documento asignado** no admite
archivo: los documentos dependen de la obra, el cargo y el rol de la persona. Si un archivo o la
foto no se pueden guardar, la ficha muestra el motivo. El avance es el de la obra que estás viendo,
más los documentos de empresa.
Desde el equipo de obra, **Subir** funciona igual.

![Ficha de una persona](/img/personas/ficha.png)

:::: solo persona.vigilancia_salud
### Vigilancia de salud

Quien tiene el permiso **Editar vigilancia de salud** registra si la persona está **En
vigilancia**, sus **Protocolos** (por ejemplo PLANESI, ruido, sílice), el **Último examen**, su
**Aptitud laboral** y sus **Restricciones**. Son datos de salud: los ve solo quien tiene ese
permiso.
::::

:::: solo persona.restablecer_pin
### Restablecer el PIN

Si la persona olvidó su PIN, quien tiene el permiso **Restablecer PIN de firma** (por defecto,
solo el administrador) toca **Restablecer PIN** en la ficha y escribe el **motivo**. La persona
recibe un aviso con tu nombre y el motivo, y crea uno nuevo desde **Configuración**.
::::

:::: solo persona.desvincular
### Eliminar a alguien de la empresa

**Eliminar persona** la desvincula de la empresa y de todas sus obras. **No se puede
deshacer**, y por eso pide escribir una confirmación. Sus firmas y documentos se conservan para
una eventual fiscalización.
::::

## Preguntas frecuentes

**¿Qué diferencia hay entre rol y cargo?**
El **rol** define qué puede hacer en la plataforma. El **cargo** define su trabajo en obra y,
con eso, qué documentos y capacitaciones necesita.

**Creé a la persona, pero no puede entrar.**
Si no ha entrado nunca, entra con los cuatro primeros dígitos de su RUT. Si pasaron los {{diasAccesoInicial}} días,
toca **Reactivar acceso inicial** en su ficha, o activa su acceso con la persona presente. Si la
contraseña temporal venció sin usarse, toca **Activar de nuevo**. Si ya eligió su contraseña y no
la recuerda, puede usar **¿Olvidaste tu contraseña?** (si tiene correo registrado).

**¿Puedo asignar una persona a varias obras?**
Sí. Puede trabajar en varias obras a la vez, con su cargo en cada una.

**No puedo agregar a alguien a la obra: no aparece.**
Dentro de una obra solo aparecen personas que ya existen en la empresa. Dala de alta primero en
la vista de empresa.

**¿Quién puede crear o editar personas?**
Quien tenga los permisos **Añadir personas** y **Ver detalle**. Por defecto, administración y
jefatura de obra crean; prevención y supervisión ven y gestionan el onboarding.

**Una persona dejó una obra pero sigue en la empresa.**
Usa **Dar de baja** en el equipo de esa obra, o **Transferir** si se va a otra. **Eliminar
persona** es para quien deja la empresa.
