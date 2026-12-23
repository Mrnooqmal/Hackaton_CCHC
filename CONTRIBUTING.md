# Cómo trabajamos en Build & Serve

Estas reglas son un acuerdo del equipo. El repositorio está en el plan gratuito de
GitHub, que no permite exigirlas: dependen de que cada uno las cumpla.

## Tareas

Todo trabajo nace de una tarea de Jira (proyecto BS). La rama, el título del pull
request y su descripción llevan la clave de la tarea.

- Rama: `<tipo>/BS-<n>-<tema-corto-en-ingles>`, desde `pruebas` actualizada.
  Tipos: `feat`, `fix`, `hotfix`, `refactor`, `test`, `docs`, `chore`.
  Ejemplo: `fix/BS-54-bulk-upload-performance`.
- Título del pull request: `BS-<n>: <qué cambia, en inglés>`.
- Lo pendiente vive en Jira, no en documentos del repositorio.

## Ramas y pull requests

- `main` es prod y `pruebas` es dev.
- Todo entra a `pruebas` por pull request, también los arreglos, para que quede
  registro. Nadie hace push directo a `pruebas` ni a `main`, ni push forzado.
- Lo nuevo (features y cambios grandes) necesita la aprobación de otra persona
  antes del merge. Si toca `Backend/` o `infra/`, aprueba Mrnooqmal o Elm3rFgr0a.
- Fix urgente: se puede mergear sin aprobación previa, con la etiqueta `hotfix`.
  Otra persona lo revisa después y deja su comentario en el pull request.
- El CI corre en cada pull request. Si está en rojo, no se mezcla. Playwright es
  solo un aviso hasta arreglar `catalogos-en-mi-empresa.spec.mjs:56`.
- `CODEOWNERS` dice quién responde por cada área. No bloquea nada.

### Hook local contra push directo

El repositorio trae `.githooks/pre-push`, que rechaza el push directo y forzado a
`main` y `pruebas`. Cada uno lo activa una vez en su clon:

```bash
git config core.hooksPath .githooks
```

Solo quien despliega prod lo salta, y solo al mover `main` al commit probado en dev:

```bash
git push --no-verify origin <commit>:main
```

## Despliegue

- Dev se despliega desde `pruebas`; prod, solo desde `main` y con el commit que se
  probó en dev. Solo quien despliega prod mueve `main`.
- Siempre con los scripts de `infra/`, como explica `docs/operations.md`.
- Prod solo se despliega lunes, martes o fines de semana. Nunca durante una visita
  a una empresa ni el día hábil anterior.

## Código y commits

- Código en inglés: variables, funciones, archivos, carpetas, logs y commits. Los
  textos que ve el usuario, en español.
- Los datos ya guardados (tablas, atributos, claves de S3) no se renombran.
- Commits: `<tipo>(<área>): <qué cambia, en imperativo>`.
  Ejemplo: `fix(signatures): keep queued signatures after a failed sync`.
- Sin comentarios en el código salvo los imprescindibles: el porqué va en `docs/`.
- `npm run lint` en verde. Cada app tiene un tope de avisos que solo puede bajar:
  si un cambio quita avisos, baja el tope en el mismo pull request. No se agrega
  `any` ni `eslint-disable` sin explicarlo en el pull request.
- Todo cambio lleva pruebas, y la prueba tiene que fallar si se rompe lo que
  protege. `npm test` en `Backend/` no puede llamar a AWS.

## Dependencias

- Ninguna dependencia se actualiza fuera de un pull request revisado, con las
  pruebas en verde y probado en dev.
- Las dependencias se instalan siempre con `npm ci`, que respeta el lockfile.
  `npm install` solo para agregar o cambiar una dependencia, dentro de su pull
  request.
- Dependabot propone actualizaciones una vez al mes, agrupadas por app (minor y
  patch en un solo pull request), con un período de espera de 7 a 14 días desde
  que sale cada versión y como máximo 2 pull requests abiertos por app.
- Las alertas de seguridad se revisan con prioridad, pero igual pasan por pull
  request, pruebas y dev.

## Trabajo con IA

- Los commits los hacen los desarrolladores, no la IA, salvo hotfixes pequeños.
- Sin líneas `Co-Authored-By`.
- Lo que propone la IA lo revisa una persona antes de entrar, igual que cualquier
  otro cambio.

## Seguridad y datos

- Las llaves nunca entran al repositorio: cada app tiene su `.env.example`, y los
  secretos de producción viven en AWS.
- Nada de datos reales de personas en pruebas, capturas ni ejemplos.
- Toda afirmación de seguridad dice dónde se cumple y qué prueba lo demuestra.

## Documentos

- `README.md`, este archivo, `docs/architecture.md` y `docs/operations.md`.
- Dicen lo que es cierto hoy, sin fechas ni estados.
- Si un cambio deja un documento desactualizado, se corrige en el mismo pull
  request.
