# Crear encuestas y revisar resultados

Quien tiene el permiso **Crear encuesta** prepara encuestas para el equipo y revisa sus resultados en **Encuestas → Encuestas creadas**. Cómo se responde una: [Responder una encuesta](/terreno/encuestas).

:::: solo encuestas.crear
## Crear una encuesta (gestor)

1. Entra a **Encuestas** y haz clic en **Nueva encuesta**.
2. En **Preguntas**, escribe el **título** de la encuesta y, si quieres, una descripción que diga
   para qué sirve. Debajo van las preguntas, como en Google Forms: la que estás editando queda
   abierta y las demás se ven como las verá quien responda. Toca cualquiera para editarla.
   - Elige el **Tipo de respuesta**: **Selección múltiple**, **Escala** (de 1 al número que elijas,
     hasta 10) o **Respuesta abierta**.
   - En selección múltiple, escribe cada opción en su línea; con **Enter** agregas la siguiente.
   - Con los botones de abajo la subes, la bajas, la duplicas o la eliminas, y con
     **Obligatoria** decides si se puede dejar en blanco.
   - **Agregar pregunta** suma otra al final.
3. Toca **Continuar** y decide si las **respuestas son anónimas**. Se elige al crearla y después
   no se puede cambiar; a cada persona se le avisa antes de responder.
   - **Apagado**: puedes ver qué respondió cada persona.
   - **Encendido**: ves los resultados y quién respondió, pero no qué respondió cada quien. Si la
     responden muy pocas personas, los resultados igual pueden dar a entender quién dijo qué.
4. Elige a quién le llega en **Destinatarios**:
   - **Toda la obra**: todas las personas asignadas a la obra en la que estás trabajando.
   - **Por cargo**: marca uno o varios cargos. Incluye a las personas de la obra que los tienen.
   - **Por cuadrilla**: marca una o varias cuadrillas de la obra. Cada una incluye a su
     supervisor.
   - **Personas específicas**: eliges a cada una por nombre o cargo, entre las de la obra.

   Para que no le llegue a alguien de un cargo o cuadrilla, márcalo, toca el número de personas
   a la derecha y **desmarca a quien no deba recibirla**. Abajo ves siempre a cuántas personas
   le llega.
5. Toca **Crear encuesta**. Cada destinatario recibe el aviso en sus notificaciones.

![Nueva encuesta, con una pregunta abierta para editarla](/img/encuestas/nueva-encuesta.png)
::::

:::: solo encuestas.crear
## Revisar resultados

En **Encuestas creadas** están todas, ordenadas por **fecha de creación**: la más reciente va
primero, y tocando **Fecha de creación** inviertes el orden. Arriba a la derecha ves el
porcentaje de respuesta de las que aparecen en la lista.

Cada encuesta muestra su descripción y a quién va dirigida, y su línea de avance crece a
medida que responden, con el porcentaje y cuántas personas van ("12 de 48"). Si ya
respondieron todos, dice **Completada**; si pasó el primer día y nadie ha respondido, dice
**Sin respuestas**.

Con **"Todas / Creadas por mí"** filtras las tuyas, y con el buscador, en la misma línea,
encuentras una específica.

Toca una encuesta para abrirla. Arriba ves cuántas personas faltan por responder, y debajo
hay dos pestañas:

- **Resultados** — cada pregunta con cuántos eligieron cada opción, el promedio de las escalas
  y las respuestas abiertas. Mientras nadie responde, se llama **Preguntas**.
- **Destinatarios** — quién respondió y cuándo. Los pendientes van primero; puedes filtrar por
  **Pendientes** o **Respondieron**, y buscar por nombre, RUT o cargo. Si la encuesta no es
  anónima, toca a quien ya respondió para ver **sus respuestas**. Las encuestas creadas antes de
  que existiera esta opción son anónimas.

![Encuestas creadas, ordenadas por fecha de creación](/img/encuestas/creadas.png)

![Detalle de una encuesta con los resultados por pregunta](/img/encuestas/resultados.png)
::::

:::: solo encuestas.eliminar
## Eliminar una encuesta

Por defecto solo el **Administrador** tiene el permiso **Eliminar encuesta**.

1. Abre la encuesta y toca **Eliminar**, arriba a la derecha.
2. Confirma con **Eliminar encuesta**.

Deja de aparecer para todos, también para quienes la tenían pendiente, y no se puede recuperar desde
la plataforma. Las respuestas ya firmadas **se conservan** como respaldo. La **Ficha Básica de
Salud** no se elimina: se deshabilita en **Mi Empresa**.
::::

## Preguntas frecuentes

**¿Quién puede crear encuestas?**
Quien tenga el permiso **Crear encuesta**: por defecto Administrador, Prevencionista y Jefe de
Obra. Ver [Roles](/roles).

**Asigné la encuesta pero nadie responde.**
Los destinatarios la ven en **Mis encuestas asignadas**, en **Inicio** y en sus
notificaciones. En la pestaña **Destinatarios** filtra por
**Pendientes** para ver quiénes faltan, y escríbeles un mensaje desde
[Notificaciones](/terreno/avisos).

**¿Una encuesta puede cerrar un ítem de capacitación?**
Sí. Cuando una encuesta está vinculada a un ítem de onboarding de un trabajador, responderla
da por cumplido ese ítem. Lo verás reflejado en la ficha de la obra y en la del trabajador.
