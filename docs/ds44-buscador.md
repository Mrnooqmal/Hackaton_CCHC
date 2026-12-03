# El buscador del cumplimiento DS 44

| | |
|---|---|
| Lógica | `Frontend/src/utils/buscarRequisitos.ts` (pura, sin dependencias) |
| Pantalla | `Frontend/src/components/obra/Ds44Fases.tsx` |
| Pruebas | `Frontend/tests/ds44-buscador.test.mjs` |

---

## 1. Por qué

El módulo está partido en **cuatro fases** (Planificar, Hacer, Verificar, Actuar)
y, dentro de cada una, en **catorce temas** sobre 66 requisitos del FUF.

Para encontrar algo había que saber en qué fase vivía: abrir la fase correcta,
quitar el filtro de estado por si el requisito estaba cumplido, desplegar el
tema y recién ahí leer.

> **Lo que la persona sabe es la palabra, no la fase.**

## 2. Busca en las cuatro fases, no en la abierta

Es el punto entero. Buscar dentro de una fase obligaría a adivinar cuál primero,
que es justo lo que el buscador viene a evitar.

Y cada resultado dice **de qué fase y de qué tema salió**:

```
Hacer · Equipos y EPP
  Certificación de calidad o registro ISP de los EPP
  FUF 16 · Art. 13 inc. 2
```

Así el buscador además enseña dónde estaba la cosa, en vez de esconder la
estructura que el módulo tiene por una razón.

## 3. Sin tildes

`normalizar()` quita los diacríticos antes de comparar. No es cosmético: **nadie
escribe «Comité» con tilde en un teléfono en obra**, y sin esto «comite
paritario» no encontraría nada.

La `ñ` se convierte en `n` al normalizar, que es lo correcto para buscar
(«senalizacion» encuentra «Señalización»).

## 4. Con varias palabras, tienen que estar todas

`capacitacion altura` acota; con «o» en vez de «y», escribir la segunda palabra
devolvería **más** resultados que la primera sola, que es lo contrario de buscar.

## 5. Por dónde se puede llegar

| Escribiendo | Encuentra por |
|---|---|
| `epp` | el título del requisito y el texto del ítem del FUF |
| `12` o `fuf 12` | el número del ítem |
| `art. 13` | el artículo del decreto |
| `equipos` | el tema con el que se agrupa en pantalla |
| `certificación` | el detalle, que dice qué falta en palabras |

El detalle es buscable a propósito: ahí está lo que la persona recuerda («faltaba
el certificado»), no el nombre formal del requisito.

## 6. El filtro de estado sigue encima

Buscar `capacitación` y filtrar `Vencido` a la vez es lo que uno quiere antes de
una fiscalización. **Los contadores de los filtros cuentan los resultados de la
búsqueda**, no los requisitos de la fase abierta: decir «Todos 11» al lado de
cinco resultados hace dudar de los dos números.

## 7. En el teléfono, siempre visible

El campo no se esconde detrás de una lupa. Una lupa que hay que tocar le agrega
un paso justo a lo que viene a quitar pasos, y un buscador escondido es un
buscador que nadie encuentra.

Cuesta 36 px de alto. Mientras se busca, **los grupos por tema dan paso a una
lista plana**, que ahorra los encabezados y los desplegables; las tarjetas de
fase **siguen visibles**, porque además de navegación son el resumen de avance
de la obra y sacarlas quitaría información útil.

Debajo de 640 px el campo ocupa su propia línea: compartirla con los filtros lo
dejaría en 120 px, donde no se lee lo que se escribe.

## 8. Por qué no hace falta un índice

Son 66 requisitos. Se filtra en memoria a cada tecla y no se nota: sin librería,
sin índice y sin pedirle nada al servidor.

## 9. Lo que no busca

**El repositorio de documentos** (`RepositorioDs44.tsx`). Quien busca «dónde está
el certificado del extintor» hoy encuentra el requisito, no el archivo cargado.
Es el paso siguiente natural.
