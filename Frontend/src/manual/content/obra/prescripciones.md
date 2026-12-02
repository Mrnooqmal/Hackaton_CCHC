# Prescripciones

Una **prescripción** es una medida que a la empresa le **ordenan implementar**: la Dirección del
Trabajo u otro fiscalizador, el organismo administrador (la mutualidad), el Departamento de
Prevención o el Comité Paritario. El **Art. 70** del DS 44 no se conforma con recibirla: exige
**implementarla**. Este módulo hace ese seguimiento.

Está en el menú lateral de la obra, en **Prescripciones**.

![Listado de prescripciones con su estado](/img/prescripciones/listado.png)

## El listado

Cada prescripción muestra qué se ordenó, quién lo ordenó, su plazo y su estado:

- **Pendiente** — todavía no se implementa y el plazo no ha vencido (o no tiene plazo).
- **Vencida** — pasó el plazo sin implementarse.
- **Implementada** — se registró la implementación con su evidencia.

El estado **no se elige a mano**: sale del plazo y de la evidencia. Arriba están las pestañas
**Todas**, **Vencidas**, **Pendientes** e **Implementadas**; debajo puedes buscar por medida y
filtrar por **Origen**. Se ordenan por urgencia, y si hay medidas vencidas un aviso lo dice, con
**Ver vencidas**. El recuadro **Cómo se lleva una prescripción** resume los tres pasos y se puede
ocultar.

> Si no hay prescripciones registradas, el requisito correspondiente del formulario de
> fiscalización (ítem 58) está **cumplido**: no hay nada pendiente de implementar.

:::: solo obras.crear empresa.ver
## Registrar una prescripción

1. Toca **Registrar prescripción**. El formulario se abre en una pantalla completa.
2. Completa:
   - **Quién la ordenó** — organismo fiscalizador, organismo administrador, departamento de
     prevención o comité paritario.
   - **Medida prescrita** *(obligatoria)* — qué se ordenó implementar y dónde, como aparece en el
     documento.
   - **Fecha de la prescripción** *(obligatoria)* — la que figura en el documento: hoy o antes.
   - **¿Indica un plazo?** — elige **Sin plazo** o **Con plazo**, y en ese caso la fecha límite. Sin
     plazo, la medida queda pendiente pero no vence.
   - **Documento que la origina** *(opcional)* — el acta, el informe o la orden (PDF o imagen).
3. Toca **Registrar prescripción**.

![Registrar prescripción](/img/prescripciones/registrar.png)
::::

:::: solo obras.crear empresa.ver
## Registrar la implementación

1. En la prescripción, toca **Registrar implementación**.
2. Indica la **fecha de implementación** y sube la **evidencia** (PDF o imagen: fotos, un acta de
   cierre, un informe o la factura).
3. Toca **Marcar implementada**. La prescripción pasa a **Implementada**.

> **Sin evidencia adjunta no se puede dar por implementada.** La plataforma guarda el respaldo;
> que demuestre la implementación es responsabilidad de quien lo sube.
::::

## Preguntas frecuentes

**¿Quién puede ver y registrar prescripciones?**
Las **ve** quien tiene el permiso **Ver archivos** del repositorio. Las **registra** y les
registra la implementación quien administra obras o la empresa (los permisos **Crear obra** o
**Ver Mi Empresa**; por defecto, Administrador y Jefe de Obra).

**¿Dónde más aparecen?**
En **Detalle de obra → Cumplimiento DS 44 → Actuar → Prescripciones**.
