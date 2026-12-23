# Build & Serve

Plataforma para que las constructoras gestionen y custodien la evidencia preventiva
del DS 44, ordenada según el Formulario Único de Fiscalización (FUF): documentos por
cargo, firmas con PIN (también sin conexión), actividades, incidentes, cumplimiento
por obra y exportación del FUF. Es multiempresa y multiobra.

Este README explica qué hay en el repositorio y cómo levantarlo en tu equipo.
Cómo se trabaja está en [CONTRIBUTING.md](CONTRIBUTING.md); cómo funciona por dentro,
en [docs/architecture.md](docs/architecture.md); y cómo se despliega y se opera, en
[docs/operations.md](docs/operations.md).

## Qué hay en el repositorio

| Carpeta | Qué es |
|---|---|
| `Backend/` | API en Node 24 sobre AWS Lambda, con Serverless Framework (`serverless.yml`), DynamoDB, S3, KMS, SES y SQS |
| `Frontend/` | Aplicación web y PWA en React, Vite y TypeScript, con el manual de uso y los recorridos guiados |
| `Consola/` | Consola interna de administración (React y Vite) |
| `infra/` | Scripts de despliegue y plantillas de CloudFormation del frontend y la consola |
| `docs/` | Documentación del sistema |

## Requisitos

- Node 24, la versión de `.nvmrc` (`nvm use`).
- npm. Las dependencias se instalan siempre con `npm ci`, que respeta el lockfile.
- Para desplegar u operar, además: AWS CLI con tu perfil y bash. En Windows, WSL o
  Git Bash.

## Levantar en local

### Opción 1: backend en memoria (recomendada)

Corre los handlers reales del repositorio con DynamoDB y S3 en memoria. No toca AWS:
toda llamada a AWS queda bloqueada. Al arrancar siembra dos empresas con personas,
obras, documentos, actividades e incidentes de ejemplo; tarda alrededor de un minuto.
Los datos se pierden al detenerlo.

```bash
# Terminal 1: backend en http://localhost:3011
cd Backend && npm ci
node scripts/demo-capturas/servidor.js      # espera "Backend de capturas listo"

# Terminal 2: frontend en http://localhost:5173
cd Frontend && npm ci
cp .env.example .env                        # VITE_API_URL=http://localhost:3011
npm run dev
```

Usuarios de la semilla. Todos usan la contraseña `Capturas.2026` y el PIN `4827`.

| RUT | Quién |
|---|---|
| 11.111.111-1 | Administradora, en dos empresas (pide elegir una) |
| 12.121.212-9 | Jefe de obra |
| 13.131.313-6 | Prevencionista |
| 14.141.414-3 | Supervisor |
| 15.151.515-0 | Trabajadora |
| 19.191.919-K | Trabajadora sin enrolar (pasa por el primer ingreso) |

Los correos no salen: el servidor los descarta.

### Opción 2: frontend contra dev

Sirve para revisar algo con los datos de dev. El CORS de dev acepta
`http://localhost:5173`. Todo lo que hagas queda en dev y lo ven los demás.

```bash
cd Frontend && npm ci
echo 'VITE_API_URL=https://api-dev.buildandserve.cl' > .env.local
npm run dev
```

`npm run dev` del backend (Serverless Offline) no sirve hoy: necesita Docker y
LocalStack, y no resuelve la llave KMS ni las colas.

### Consola

```bash
cd Backend && npm ci                        # la consola usa sus módulos
cd ../Consola && npm ci
cp .env.example .env                        # VITE_API_CONSOLA vacía: mismo origen
npm run local                               # build y servidor en http://localhost:8099
```

Imprime un usuario y una clave de prueba, generados para esa corrida. Sin datos, la
consola lo explica en pantalla. Cómo verla con los datos de dev, sin copiarlos al
repositorio: [docs/consola-app.md](docs/consola-app.md).

## Pruebas

```bash
cd Backend && npm test && npm run lint      # necesita Frontend/node_modules
cd Frontend && npm test && ./node_modules/.bin/tsc -b && npm run lint && npm run build
cd Frontend && VITE_API_URL=http://localhost:3001 npm run test:e2e   # Playwright, API simulada
cd Consola && npm test
```

`npm test` del backend no puede llamar a AWS: `tests/sin-aws.js` lo impide. Las
pruebas del backend cargan TypeScript del frontend, por eso piden
`Frontend/node_modules`. La primera vez, Playwright necesita
`./node_modules/.bin/playwright install chromium`.

## Después de un `git pull`

Si cambió algún `package-lock.json`, corre `npm ci` en esa carpeta antes de seguir.
Un `node_modules` desactualizado hace fallar pruebas y builds con errores que no
parecen tener relación, como un módulo que no se encuentra.

```bash
git diff --name-only HEAD@{1} HEAD | grep package-lock.json
```
