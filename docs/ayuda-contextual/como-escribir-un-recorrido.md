# Cómo escribir un recorrido guiado

Los recorridos son código (D-33): se escriben en el repo, se revisan en un PR y se publican con el despliegue del frontend. No hay panel que guarde recorridos en la base de datos. La Consola de administración tiene un editor que genera la definición (sección "El editor de la Consola"), pero lo que se publica sigue siendo lo que entra por un PR.

Todo vive en `Frontend/src/ayuda/`:

| Archivo | Para qué |
|---|---|
| `registro.ts` | Pantallas (con su ruta y su página del manual) y anclas de cada pantalla. |
| `recorridos.ts` | Las definiciones. |
| `huellas.json` | La huella del contenido de cada recorrido. No se edita a mano. |
| `tipos.ts` | El modelo, con los límites. |

---

## El editor de la Consola

Pestaña **Recorridos** de la Consola (`Consola/src/pantallas/Recorridos.tsx`). Solo la usa el equipo de desarrollo; las empresas no crean recorridos.

- **No guarda nada.** Genera el bloque de un recorrido para pegarlo en `RECORRIDOS` de `recorridos.ts`, o para reemplazar el bloque con el mismo `id`. No llama a la API.
- **Lo que ofrece sale del registro real.** `Consola/scripts/catalogo-recorridos.mjs` lee `registro.ts`, `recorridos.ts`, `permissions.ts`, el manual y `huellas.json`, y escribe `Consola/src/generado/catalogo-recorridos.json` (no se commitea). Corre solo antes de `npm run dev` y `npm run build` de la Consola. Un ancla nueva aparece en el editor cuando ya está en `registro.ts` y marcada en su componente.
- **Valida con el mismo código que el build.** Importa `validacion.ts` del frontend y le pasa la lista completa con el recorrido editado, así que también ve un id repetido. Las páginas del manual son las de prod: una pendiente de revisión normativa cuenta como inexistente.
- **Versión.** Si editas uno publicado y cambia el contenido, exige subir la versión, con la misma regla que `huellas.json`. Un borrador se corrige sin subirla. Una prueba de la Consola compara las dos reglas.
- **Vista previa.** Muestra el globo de cada paso con los textos del motor, el ancla que resalta y su posición. La vista previa sobre la pantalla real sigue siendo la de dev (sección 4).

Después de pegar el bloque, el camino es el de siempre: `npm run recorridos:huellas`, las verificaciones de la sección 4 y el PR. El editor muestra esos pasos junto al bloque.

## 1. Marcar los elementos

Un paso nunca nombra un elemento con texto libre. Nombra un ancla del registro, y el componente la marca:

```tsx
// registro.ts
export const ANCLAS = {
    // ...
    'mis-firmas': {
        'lista-pendientes': 'Lista de documentos por firmar',
    },
};

// MySignatures.tsx
import { ancla } from '../ayuda/registro';
<section {...ancla('mis-firmas.lista-pendientes')}>
```

- Las claves llevan solo minúsculas, dígitos y guiones.
- Un paso puede usar anclas de su pantalla, de `global` (header y menú lateral) o, con `accion: 'abrir_ayuda'`, de `menu-ayuda`.
- Registrar un ancla que ningún componente marca hace fallar el build, y también escribir `data-tour` a mano.
- Marca el elemento que la persona tiene que mirar, no un contenedor enorme: en el teléfono el globo va en la mitad libre de la pantalla, y un elemento que ocupa toda la vista no deja mitad libre.

## 2. Definir el recorrido

```ts
// recorridos.ts
{
    id: 'mis-firmas-intro',            // slug único y estable: el progreso se guarda con él
    tipo: 'obligatorio',               // 'obligatorio' | 'opcional' | 'anuncio'
    pantalla: 'mis-firmas',
    visibleSi: { ninguno: ['obras.crear'] },
    ambito: 'cualquiera',              // 'obra' | 'empresa' | 'cualquiera'
    version: 1,
    reiniciarAlPublicar: false,
    estado: 'borrador',                // 'borrador' | 'publicado' | 'inactivo'
    titulo: { es: 'Tus firmas' },
    manual: 'terreno/firmar',
    pasos: [
        {
            ancla: 'mis-firmas.lista-pendientes',
            titulo: { es: 'Lo que tienes por firmar' },
            descripcion: { es: 'Aquí aparecen los documentos que te asignaron. Tócalo para leerlo antes de firmar.' },
            manual: 'terreno/firmar',      // agrega "Leer más en el manual"
        },
    ],
},
```

**Tipos:**
- **Obligatorio:** se lanza solo en su pantalla.
  - Sale de la cola si se completa o con "Omitir recorrido".
  - Cerrarlo con la X o Escape, o salir de la pantalla, lo deja pendiente; al tercer cierre cuenta como omitido.
- **Opcional:** solo se abre desde el menú de ayuda.
- **Anuncio:** aviso de novedad, centrado, sin resaltar nada.
  - Se lanza solo en su pantalla y queda en "Novedades" mientras esté vigente.
  - Cerrarlo lo marca como visto.
  - Necesita `vigenciaHasta`.

**Quién lo ve:** por permiso, nunca por nombre de rol, porque cada empresa crea sus roles.
- `todos`: tiene todos esos permisos.
- `alguno`: tiene al menos uno.
- `ninguno`: no tiene ninguno.
- `{}`: lo ven todos.
- Un recorrido de terreno suele ser `ninguno: ['obras.crear']`. El administrador tiene todos los permisos, así que no ve esos.

**Vigencia:** `vigenciaDesde` y `vigenciaHasta` en `AAAA-MM-DD`, hora de Chile, ambas inclusivas.

**Cuándo se lanza solo:** como máximo un recorrido automático por sesión, primero los anuncios y después los obligatorios. Nunca con un modal, una confirmación, el cambio obligatorio de contraseña o el enrolamiento en curso, y nunca si no se pudo leer el progreso. Todo lo demás queda en el menú de ayuda.

**Qué mostrar (regla de la revisión del 8 de noviembre de 2026):** un recorrido específico muestra
solo las partes de **su pantalla** que sirven para **esa tarea**. Nada de volver a mostrar el menú
lateral, el encabezado ni cosas generales: eso queda solo en las tres introducciones de Inicio.

**Pantallas que necesitan obra:** en el registro, las pantallas con `requiereObra: true` (Reportar,
Actividades, Repositorio, Detalle de obra…) no muestran su contenido en la vista de empresa. Un
recorrido sobre ellas tiene que ser de ámbito `obra`: el build lo exige.

**Pasos solo para el teléfono:** `soloSiNoSeVe: '<ancla>'` muestra el paso solo si esa otra ancla no
está a la vista. Por ejemplo, "abre el menú" (`global.boton-menu`) con
`soloSiNoSeVe: 'global.menu-sesion'` aparece en el teléfono, donde el menú lateral está oculto, y no
en el escritorio.

**Anclas que no siempre están:** si un paso apunta a algo que puede faltar (un botón que depende de
un permiso, una sección que solo aparece con datos), el motor lo salta. Si después de un paso no
queda ninguno que se pueda mostrar, ese paso ya muestra **Finalizar**.

**Límites (los verifica el build):**
- Hasta 20 pasos.
- Título de hasta 80 caracteres y descripción de hasta 300.
- Textos sin HTML. Se muestran como texto plano; un salto de línea en la descripción se respeta.

## 3. Cambiar uno que ya existe

Mientras está en **borrador**, se corrige libremente: nadie lo ha visto, así que no hace falta
subir la versión (solo correr `npm run recorridos:huellas`), y publicarlo tampoco la sube.

Una vez **publicado**, si cambias cualquier cosa (texto, pasos, segmentación), **sube su `version`**
y corre:

```bash
npm run recorridos:huellas
```

El build falla si el contenido cambió y la versión no, o si `huellas.json` no está al día.

Al subir la versión:
- Con `reiniciarAlPublicar: true` se vuelve a mostrar a quien ya lo había visto. Úsalo cuando el cambio importa, por ejemplo cuando cambió cómo se firma.
- Con `false` solo lo ve quien todavía no lo había visto. Sirve para correcciones de texto.

## 4. Verificar y ver la vista previa

```bash
npm run recorridos:verificar           # lo mismo que corre npm run build
npm run recorridos:listar              # todos, con su ruta de vista previa
npm run recorridos:listar -- --estado borrador --pantalla mis-firmas
npm test                               # pruebas del frontend
```

**Vista previa:** con el frontend de dev, entra con una empresa de prueba y abre la ruta que da el listado (`/my-signatures?recorrido=mis-firmas-intro&previa=1`).
- Muestra la definición tal como está, también en borrador, y no guarda progreso.
- Los borradores existen solo en dev (y en `npm run dev`): el build de prod los quita, y falla si la definición o una descripción de alguno se cuela por otro lado. Un título igual a un botón de la app no lo hace fallar. En prod, la vista previa solo abre recorridos publicados o inactivos.
- Si la pantalla tiene parámetros (`/obras/:obraId`), reemplázalos por una obra de esa empresa: el recorrido necesita la pantalla con datos para encontrar sus anclas.
- Si un ancla no aparece, el paso se salta y queda en la consola del navegador como `[recorridos] ancla no encontrada`.

## 5. Enlazarlo desde el manual

En la página del manual que explica esa tarea, agrega:

```markdown
[Ver recorrido](recorrido:mis-firmas-intro)
```

Con sesión, y si la persona puede ver el recorrido, el enlace lleva a la pantalla y lo abre (y
guarda su progreso, a diferencia de la vista previa). Sin sesión, sin permiso, fuera de vigencia o
si la pantalla tiene parámetros en la ruta (`/obras/:obraId`), el enlace no aparece. El build
falla si el id no existe.

## 6. Publicar y retirar

1. Cambia `estado` a `'publicado'` en el mismo PR (o en uno posterior).
2. Despliega como siempre: dev primero (`infra/desplegar-frontend.sh <commit> dev`), revisión de QA y después prod.
3. Antes de prod, corre `npm run test:e2e`. Se corre a mano y no forma parte del despliegue (decisión 5 de la Fase 0).

**Retirar:** `estado: 'inactivo'`. El recorrido y el progreso de las personas se conservan, y nadie lo ve.

**Borrar uno:** no reutilices su `id`. El progreso de las personas sigue guardado con ese id.

## 7. Reglas de redacción (obligatorias)

- El sistema **gestiona y custodia** evidencia preventiva.
  - **No valida** el contenido de los documentos que sube la persona; eso es responsabilidad de quien los sube.
  - **No verifica** la investidura real de los roles: son asignaciones que hace el supervisor o el prevencionista.
  - Ningún texto puede insinuar lo contrario.
- El foco es el **FUF**, no el DS 44 completo. Nunca afirmes que el sistema garantiza el cumplimiento legal.
- Planificar, Hacer, Verificar, Actuar es un esquema propio del sistema, no fases del decreto. No lo presentes como estructura normativa.
- Donde hay un tema normativo sin resolver, como la validez del PIN como firma, describe el funcionamiento sin afirmar validez legal.
- Lenguaje para terreno: frases cortas, tú, sin jerga técnica ni siglas sin explicar.
