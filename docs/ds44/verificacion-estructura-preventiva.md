# Verificación de cierre — Estructura Preventiva (DS 44)

Fase 10 del encargo. Pasada contra las secciones 10 y 12, con el reporte de
contradicciones, tablas creadas y supuestos tomados.

Fecha: 2026-09-09 · 224 tests backend / 0 fallas · `npm run build` verde.

## Sección 10 — Anti duplicación y anti contradicción

Verificado con un script contra el código real, no por lectura. **17/17 pasan.**

| Regla | Dónde se sostiene |
|---|---|
| AD-1 Un solo servicio de umbrales | `lib/estructura-preventiva.js`. Ningún otro archivo redefine cortes |
| AD-2 Un acta es un Documento con tipo | Sin tablas por clase de acta en `serverless.yml` |
| AD-3 Un solo mecanismo de firma | El módulo no firma: adjunta documentos que pasan por el flujo existente |
| AD-4 Un solo vínculo requisito-FUF ↔ evidencia | `lib/completitud-estructura.js`, sin ítems duplicados |
| AD-5 Un patrón único de acreditación | `acreditacion: { realizada, documentoId, adjunto, fecha }` |
| AC-1 Un órgano vigente por tipo y ámbito | `constituirOrgano` rechaza el segundo |
| AC-2 Delegado no obligatorio con CPHS vigente | `obligacionesDeAmbito` |
| AC-3 Ítems 46 y 47 excluyentes | `perfilRegistrosIndicadores` + `evaluarRegistros` |
| AC-4 Encargado y DPR no coexisten como exigibles | `encargadoAplica = esEmpresa && n <= UMBRAL_DPR` |
| AC-5 Mandato ≤ 2 años | `validarFechasOrgano` |
| AC-6 Ninguna fecha futura | `validarFechasOrgano` y `validarReunionRealizada` |
| AC-7 Ni titular y suplente, ni ambos estamentos | `validarMiembros` |
| AC-8 Reunión realizada exige acta | `validarReunionRealizada` + guard en el servicio |
| AC-9 Firma pendiente impide `Cumplido` | `lib/completitud.js:firmasPendientes` |
| AC-10 Constitución no anterior al ámbito | Retirada el 2026-12-07: comparaba contra el alta en la plataforma e impedía registrar órganos ya constituidos |
| AC-11 Disolver cancela reuniones futuras | `cancelarReunionesFuturas` |
| ESP Espejos sincronizados | Cortes 25/10/100 idénticos en backend y frontend |

Las vigentes están implementadas como **validaciones de dominio**, no de formulario: se
sostienen aunque se llame la API directamente.

## Sección 12 — Cobertura del checklist

**19/19 ítems cubiertos.** Los declarados fuera de alcance se muestran como
`FueraDeAlcance` en vez de omitirse: un panel que oculta lo que excluyó es tan
opaco como uno que castiga de más.

| Ítems | Cómo se cierran |
|---|---|
| 30, 39, 41 | Dotación por ámbito → obligación → órgano vigente |
| 31 | Check más documento en el integrante, con recordatorio a los 4, 5 y 6 meses |
| 32 | Comprobante adjunto al órgano más recordatorio a los 10 días hábiles |
| 34, 35 | Ordinarias autogeneradas por mes; realizada exige acta |
| 36 | Documento y fecha en la reunión |
| 37 y transversales (4, 11, 25, 50, 51, 58) | `resumenAmbito.destinatarios` |
| 38 | Programa de trabajo por período |
| 40 | Acta de asamblea más mandato de 2 años con alerta |
| 46 / 47 | Documento con período, perfil excluyente según tramo |
| 48 | Designación más certificado del OAL |
| 33, 42-45 | Fuera de alcance, declarado |

## Tablas creadas — justificación

**Una sola**: `EstructuraPreventivaTable`, con prefijos en la sort key
(`ORG#` / `MIE#` / `REU#`). El encargo autorizaba hasta tres.

Integrantes y reuniones no existen sin su órgano y nunca se consultan fuera de
él, así que separarlos habría agregado dos roundtrips sin ganar nada. Con esta
forma, listar los órganos de un tenant es un `begins_with(sk, 'ORG#')` que **no
arrastra las ~24 reuniones de cada mandato**, y abrir un órgano completo son tres
lecturas en paralelo. Sin índices secundarios.

Todo lo demás reutiliza entidades existentes: las actas, el programa de trabajo y
los registros e indicadores son `Documento` con `tipo` y `periodo`.

## Supuestos que afectan cumplimiento normativo

Marcados, no resueltos por cuenta propia.

1. **Días hábiles sin feriados** (ítem 32, Art. 36). Decisión del usuario. El
   error cae del lado seguro —los feriados solo alargan el plazo real, así que la
   fecha calculada llega antes y el recordatorio avisa temprano—, pero la UI
   rotula la fecha como **referencial** y el aviso lo dice explícitamente.
2. **Offline**: el cálculo de obligaciones es local y determinista (`utils/
   estructuraPreventiva.ts`), pero **cargar actas y registrar reuniones NO
   funciona sin conexión**: el offline actual del sistema cubre solo firmas.
3. **El export del FUF es un reporte de ESTADO, no evidencia acreditante.** Dice
   qué hay y qué falta al momento de generarlo; la acreditación la dan los
   documentos que referencia. Por eso no se firma ni se persiste: el expediente
   consolidado con integridad verificable es otra cosa y no es parte de este
   módulo.
4. **Investiduras no verificadas**, por alcance: el sistema permite designar, no
   comprueba que la persona ostente el cargo. La UI lo dice en pantalla.

## Contradicciones encontradas y resueltas

1. **Umbrales discrepantes.** `Tenant.TAMANOS` cortaba en 1-9/10-49/50-199/200+,
   ninguno umbral del DS 44, y `evalAplicabilidad` tenía otros. Unificado en
   `tramoDS44` / `obligacionesDeAmbito`.
2. **`encargado_oa` limitado a 9 personas**, cuando el Art. 65 llega a 100: el
   sistema retiraba la exigencia para todo el tramo 10-100. Corregido.
3. **Dos fuentes para el mismo umbral de 100** en `ObraDetalle`: `tamanoEntidad`
   (empresa) y `activeWorkers.length` (obra). Unificadas en `dotacionEntidad`.
4. **Porcentaje bajo la etiqueta equivocada**: se mostraba el conteo de PLAN bajo
   el encabezado de la fase activa. Cada fase mide ahora su propio universo.
5. **Recordatorio de mandato que se perdía**: el hito de 0 días tenía borde
   inferior, así que solo avisaba el día exacto del vencimiento. Encontrado por
   los tests, corregido con ventanas explícitas y test de regresión.

## Export del FUF (§10.4)

`lib/completitud-export.js` + `GET /estructura/completitud/export?formato=html`,
con botón en el panel. Lee la salida de `completitudAmbito`, que a su vez lee las
definiciones de `completitud-estructura.js`: el panel y el documento no pueden
discrepar porque no hay dos cálculos.

Sostiene lo que el encargo pide del export:

| Regla | Dónde |
|---|---|
| Los `NoAplica` se declaran con su justificación (§8) | Cada requisito se imprime, incluidos los excluidos |
| Los ítems fuera de alcance se marcan, no se omiten (§12) | 33 y 42-45 aparecen como `Fuera de alcance` |
| Un órgano voluntario se rotula como tal (§2) | Nota al pie: su ausencia previa no fue incumplimiento |
| El denominador se declara | "N exigibles · M no penalizan" |
| El plazo de la DT es referencial | Lo dice el propio documento |

Nueve tests lo cubren, incluido el escape de HTML de los datos del usuario.

## Pendiente declarado (fuera del alcance de este encargo)

- **Distribución documental al CPHS con acuse** (ítems 4, 11, 25, 50, 51, 58).
  La sección 7 es explícita: acá solo se garantiza que las figuras existan y sean
  consultables como destinatarios. La distribución es de sus propios encargos.
- **Offline para actas y reuniones.** La sección 9 lo condiciona a "si esa es la
  capacidad actual": se verificó que el offline del sistema cubre solo firmas.
  El cálculo de obligaciones sí es local y determinista.
- **Expediente consolidado con integridad verificable.** Distinto del export de
  estado: exigiría hash, sello de tiempo y cadena de firma sobre cada artefacto.

## Dotación por centro de trabajo (2026-12-30)

Origen: ticket de Bozco. Mi Empresa exigía comité paritario a la empresa por la suma de
todas sus obras (125 personas en obras de 50, 30, 35 y 10).

**Regla.** El comité paritario (Art. 23) y el delegado de SST (Art. 66) se exigen por obra o
centro de trabajo. La suma no crea una obligación a nivel empresa. El delegado se confirmó
con la DT (Dictamen 527/23 y Ord. 539): "en todo lugar de trabajo o faena en que laboren
entre 10 y hasta 25 personas trabajadoras y siempre que en tales faenas no funcione un
Comité Paritario". El Departamento de Prevención (Arts. 50 y 55) y el perfil de registros
e indicadores (46/47) siguen midiéndose sobre el total de la empresa.

**Un solo cálculo.** `dotacionDeEntidad` (en `lib/estructura-preventiva.js` y su espejo
`utils/estructuraPreventiva.ts`) entrega el total, cada centro con su dotación y lo que
requiere, las personas sin obra y las que están en más de una. Lo usan el resumen de Mi
Empresa, el formulario de empresa y de cada obra, el informe exportado, la consola, la
constitución de órganos y las alertas semanales. `obligacionesDeAmbito` rechaza evaluar
la empresa sin esa entidad, así que nadie puede volver a pasarle un total suelto. Las
pruebas `Backend/tests/dotacion-por-centro.test.js`, `Backend/tests/dotacion-fuente-unica.test.js`
y `Frontend/tests/dotacion-por-centro.test.mjs` fallan si una pantalla cuenta por su cuenta,
compara contra un umbral suelto o usa el contador de la empresa como dotación.

**Cómo se cuenta.**

- Cuentan las personas activas y las pendientes de activar; no las inactivas ni las
  desvinculadas. Incluye a quien tiene el tratamiento bloqueado (Ley 21.719): sigue trabajando.
- Centro de trabajo: cada obra que no está finalizada. Si la obra declaró dotación, manda la
  declarada.
- Una persona en dos obras cuenta en cada una (criterio conservador). La pantalla dice cuántas son.
- Una persona sin obra cuenta en el total y en ningún centro. La pantalla lo avisa.
- Una empresa sin obras se evalúa como su único centro.
- El total de la empresa ya no sale de `Tenant.cantidadTrabajadores`. Ese contador no se
  tocó y sigue sirviendo a lo que lo usaba (tamaño, consola, masa laboral de respaldo);
  solo dejó de usarse como dotación para las reglas.
- Si no se pueden leer las personas, las obras o los órganos, la pantalla muestra error y
  la alerta semanal no evalúa a esa empresa (antes contaba cero o suponía que faltaba todo).

**Comités ya registrados a nivel empresa.** No se borran ni se modifican. Mi Empresa los
muestra como "registrado a nivel empresa", el ítem 30 de empresa los da por cumplidos con
esa leyenda y sus integrantes siguen recibiendo la difusión de todas las obras. No cubren la
obligación de ninguna obra.

**Frase de resumen de Mi Empresa** (`resumenObligacionesTexto`). Distingue empresa y obras:
lo que corresponde a nivel empresa va primero (el Departamento de Prevención, si es
obligatorio), y después "En las obras: comité paritario en X y delegado en Y", con los nombres
de hasta tres obras o "en N obras" si son más. Si nada corresponde en ninguna parte, lo dice con
el total. Nunca dice que no corresponde nada cuando una obra requiere comité o delegado.

**Pendiente.** Mover un comité registrado a nivel empresa a la obra que corresponde; comité
paritario de faena con contratistas (DS 76); evaluar el ítem 7 (Art. 64).
