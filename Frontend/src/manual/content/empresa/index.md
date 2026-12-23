# Mi Empresa

**Mi Empresa** es donde se configura la empresa: su identidad, quién la representa, lo que el DS 44
exige a la empresa, sus roles y permisos, sus cargos, el catálogo de EPP, la ficha de salud, la
gestión de los datos personales y la auditoría.
Normalmente la usa el **Administrador**.

Cada empresa está **aislada**: sus obras, personas y documentos solo los ve ella.

Está en la **vista de empresa**: en el menú lateral, **Mi Empresa**. Arriba hay pestañas, y solo
verás las que tu rol permite.

![Mi Empresa con sus pestañas](/img/tenants/mi-empresa.png)

| Pestaña | Para qué |
| --- | --- |
| **Identidad** | Datos de la empresa, representante legal, logo y color. |
| **DS44** | Organizaciones sindicales, Sistema de Gestión y estructura preventiva de la empresa. |
| **Roles y permisos** | Ver [Roles y permisos](/empresa/roles). |
| **Cargos** y **EPP** | Ver [Cargos, kits y catálogos](/empresa/cargos). |
| **Ficha de salud** | Ver [Ficha Básica de Salud](/empresa/salud). |
| **Datos personales** y **Supresiones** | Ver [Datos personales](/empresa/datos-personales). |
| **Auditoría** | Quién hizo qué sobre los datos personales (ver más abajo). |
| **Papelera** | Incidentes, documentos y encuestas eliminados (ver más abajo). |

## Identidad

### Datos de la empresa

- **Razón social** — el nombre con el que la empresa aparece en la plataforma y en los
  documentos.
- **RUT** — se muestra pero **no se puede modificar**.
- **Representante legal** — elige a la persona. Es quien **aprueba el Programa de Trabajo
  Preventivo** (Art. 8) con su firma. **Sin designarlo, el programa no se puede aprobar.** Se
  guarda al elegirlo, y desde ese momento le llegan a firmar los programas de todas las obras.

### Logo y color

- **Logo** — reemplaza el nombre Build & Serve en la barra superior. Puedes usar el mismo para el
  modo claro y el oscuro, o desmarcar la casilla y subir uno para cada modo (PNG, JPG, SVG o WebP,
  hasta 2 MB).
- **Color principal** — se aplica a botones, enlaces y elementos activos. Elige uno de los
  sugeridos o uno propio.

## DS44

### Organizaciones sindicales

Los sindicatos de la empresa, con nombre y contacto. El DS 44 obliga a **remitirles el reglamento
interno**. Si en la empresa **no hay ninguno**, decláralo con **En la empresa no hay
organizaciones sindicales**: queda registrado con su fecha y el requisito deja de exigirlo.

### Sistema de Gestión de Seguridad y Salud en el Trabajo

Los cinco componentes que el **Art. 22** exige como contenido mínimo:

1. Política de Seguridad y Salud en el Trabajo.
2. Estructura organizacional para la gestión preventiva.
3. Diagnóstico, planificación y programación de la actividad preventiva.
4. Evaluación o auditoría periódica del desempeño.
5. Acciones de mejora continua o correctivas.

Algunos se acreditan subiendo un documento aquí mismo; los otros se acreditan en su módulo y
aquí solo se enlazan (**Ver**).

![Organizaciones sindicales y Sistema de Gestión en Mi Empresa](/img/tenants/sindicatos-sgsst.png)

### Estructura preventiva y cumplimiento

En la misma pestaña, más abajo, están la **Estructura preventiva** de la empresa (los órganos que le corresponden
según su dotación; los de cada obra se gestionan en la obra) y el **Cumplimiento del Formulario
Único de Fiscalización** de esos requisitos. Ver
[Estructura preventiva](/obra/estructura).

:::: solo empresa.auditoria
## Auditoría

La pestaña **Auditoría** muestra quién hizo qué sobre los datos personales: ingresos,
consentimientos, solicitudes de los titulares, exportaciones, cambios de fichas y de roles, accesos a
datos de salud y alertas. Puedes filtrar por tipo y por fechas (**Desde** y **Hasta**) y volver a
cargar con **Actualizar**. Cada fila dice la fecha, la operación, quién, el resultado, el origen y su
integridad.

Los registros **no se pueden editar ni borrar**, no guardan contraseñas ni valores y se conservan
entre uno y cinco años según su tipo. Consultar la auditoría también queda registrado.

Necesita el permiso **Consultar la auditoría** (por defecto, solo el administrador).

![Pestaña Auditoría con los registros de la empresa](/img/tenants/auditoria.png)
::::

## Preguntas frecuentes

**¿Por qué no puedo cambiar el RUT de la empresa?**
Identifica a la empresa y queda fijo desde el registro. Si hay un error, contacta al soporte.

**Cambié el color y el logo, pero no se ven.**
Recarga la página.

**¿Qué diferencia hay entre un rol y un cargo?**
El **rol** define los permisos en la plataforma. El **cargo** es el oficio en obra y define qué
le exige el DS 44.

**El programa preventivo de la obra dice "Designar".**
Falta el **representante legal**. Desígnalo en **Identidad**.

**¿Quién puede entrar a Mi Empresa?**
Quien tenga el permiso **Ver Mi Empresa**. Cada pestaña depende además de su propio permiso.

## Papelera

Junta lo eliminado: **incidentes**, **documentos** sin firmas y **encuestas**. La ve quien
tiene **Ver Mi Empresa** y además puede eliminar ese tipo de elemento. Puedes filtrar por
tipo, obra, persona y fecha, buscar, y marcar varios para **Restaurar** de una vez. Al pulsar
un nombre se ven sus datos y su contenido sin restaurarlo; un caso se abre completo con
**Abrir el caso completo**. Los resultados de una encuesta, siempre sin
nombres, solo los ve quien la gestiona. Nada se borra ni caduca solo.
