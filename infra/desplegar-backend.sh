#!/usr/bin/env bash
# Despliega el backend de UN COMMIT PUSHEADO a un ambiente, solo si pasan TODAS
# las pruebas, y verifica que la Lambda corra exactamente ese commit.
#
#   infra/desplegar-backend.sh <commit> <dev|prod>
#
# Reglas del proyecto que este script hace cumplir, en vez de confiar en que
# alguien se acuerde:
#   - solo commits pusheados, nunca el árbol de trabajo: arma un worktree limpio;
#   - las pruebas completas corren en ese worktree, con las dependencias del
#     frontend instaladas (varias pruebas de seguridad cargan código del
#     frontend y se niegan a saltarse sin él). Si falla una, no se despliega.
#     El 28 de septiembre de 2026 se desplegó a dev con 3 pruebas fallando
#     porque el comando siguió de largo: esto existe para que no se repita;
#   - después del deploy, compara archivo por archivo el paquete de la Lambda
#     contra el commit, y exige que todas las funciones compartan ese paquete.
#
# Requiere AWS_PROFILE con acceso a la cuenta del proyecto.
set -euo pipefail
source "$(dirname "$0")/descarga.sh"

COMMIT="${1:?uso: infra/desplegar-backend.sh <commit> <dev|prod>}"
STAGE="${2:?uso: infra/desplegar-backend.sh <commit> <dev|prod>}"
[[ "$STAGE" == "dev" || "$STAGE" == "prod" ]] || { echo "Ambiente inválido: $STAGE" >&2; exit 1; }
export AWS_REGION="${AWS_REGION:-us-east-1}"

if [ "$STAGE" = prod ]; then DOMINIO_API=api.buildandserve.cl; else DOMINIO_API=api-dev.buildandserve.cl; fi
CERTIFICADO_API=""
for arn in $(aws acm list-certificates --certificate-statuses ISSUED --query 'CertificateSummaryList[].CertificateArn' --output text); do
    if aws acm describe-certificate --certificate-arn "$arn" --query 'Certificate.SubjectAlternativeNames' --output text | tr '\t' '\n' | grep -qx "$DOMINIO_API"; then
        CERTIFICADO_API="$arn"; break
    fi
done
export CERTIFICADO_API
if [ -n "$CERTIFICADO_API" ]; then echo "== dominio de la API: $DOMINIO_API con $CERTIFICADO_API"
else echo "== AVISO: no hay certificado emitido para $DOMINIO_API; la API sigue solo en execute-api." >&2; fi

RAIZ="$(git rev-parse --show-toplevel)"
git -C "$RAIZ" fetch --quiet origin
SHA="$(git -C "$RAIZ" rev-parse --verify "$COMMIT^{commit}")"
cmp -s "$0" <(git -C "$RAIZ" show "$SHA:infra/$(basename "$0")" 2>/dev/null) || {
    echo "Este $(basename "$0") no es el del commit $SHA: córrelo desde un checkout de ese commit (git worktree add --detach <carpeta> $SHA)." >&2; exit 1; }
source "$(dirname "$0")/rama-del-ambiente.sh"
exigir_rama_del_ambiente "$RAIZ" "$SHA" "$STAGE"

TMP="$(mktemp -d)"
trap 'git -C "$RAIZ" worktree remove --force "$TMP/wt" >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT
git -C "$RAIZ" worktree add --detach --quiet "$TMP/wt" "$SHA"

echo "== $SHA: dependencias (frontend y backend)"
(cd "$TMP/wt/Frontend" && npm ci --no-audit --no-fund --silent)
(cd "$TMP/wt/Backend" && npm ci --no-audit --no-fund --silent)

echo "== pruebas completas"
if ! (cd "$TMP/wt/Backend" && npm test > "$TMP/pruebas.log" 2>&1); then
    grep -E '^ℹ (tests|pass|fail)|^✖' "$TMP/pruebas.log" | head -30 >&2
    echo "Pruebas fallidas: NO se despliega $SHA a $STAGE." >&2
    exit 1
fi
grep -E '^ℹ (tests|pass|fail)' "$TMP/pruebas.log"
if grep -q 'LLAMADAS REALES A AWS' "$TMP/pruebas.log"; then
    echo "Una prueba llamó a AWS de verdad: NO se despliega." >&2; exit 1
fi

echo "== recursos de CloudFormation (máximo 500 por stack)"
(cd "$TMP/wt/Backend" && serverless package --stage "$STAGE" --package "$TMP/paquete-cf" > "$TMP/package.log" 2>&1) || {
    tail -20 "$TMP/package.log" >&2; echo "No se pudo empaquetar." >&2; exit 1; }
RECURSOS="$(python3 -c "import json,sys; print(len(json.load(open(sys.argv[1]))['Resources']))" "$TMP/paquete-cf/cloudformation-template-update-stack.json")"
echo "recursos: $RECURSOS"
if [ "$RECURSOS" -gt 490 ]; then echo "Demasiado cerca del límite de 500: CloudFormation lo rechazaría. Ver D-16." >&2; exit 1; fi
[ "$RECURSOS" -gt 450 ] && echo "AVISO: quedan menos de 50 recursos de margen (ver D-16)."

echo "== serverless deploy --stage $STAGE"
(cd "$TMP/wt/Backend" && serverless deploy --stage "$STAGE" > "$TMP/deploy.log" 2>&1) || {
    grep -v '^\s*at ' "$TMP/deploy.log" | tail -15 >&2; echo "El deploy falló." >&2; exit 1; }

echo "== verificación del paquete desplegado"
FN="BuildAndServe-$STAGE-personasModule"
# La descarga retoma si se corta (infra/descarga.sh). Después, la huella del zip
# tiene que ser la de la función: así un tramo mal pegado no pasa.
read -r TAMANO HUELLA < <(aws lambda get-function --function-name "$FN" --query '[Configuration.CodeSize, Configuration.CodeSha256]' --output text)
url_paquete() { aws lambda get-function --function-name "$FN" --query Code.Location --output text; }
descargar_reanudable "$TMP/paquete.zip" "$TAMANO" url_paquete || exit 1
[ "$(openssl dgst -sha256 -binary "$TMP/paquete.zip" | base64)" = "$HUELLA" ] || { echo "El paquete descargado no tiene la huella de la función." >&2; exit 1; }
mkdir -p "$TMP/paquete" && (cd "$TMP/paquete" && unzip -q ../paquete.zip)
total=0; distintos=0
while IFS= read -r f; do
    total=$((total + 1))
    cmp -s "$TMP/wt/Backend/$f" "$TMP/paquete/$f" || { distintos=$((distintos + 1)); echo "DISTINTO: $f"; }
done < <(cd "$TMP/wt/Backend" && git ls-files handlers lib)
echo "archivos: $total, distintos: $distintos"
[ "$distintos" -eq 0 ] || exit 1
FN_CORS="BuildAndServe-$STAGE-corsPreflight"
paquetes="$(aws lambda list-functions --query "Functions[?starts_with(FunctionName,'BuildAndServe-$STAGE-') && FunctionName!='$FN_CORS'].CodeSha256" --output text | tr '\t' '\n' | sed '/^$/d' | sort -u | wc -l)"
[ "$paquetes" -eq 1 ] || { echo "Las funciones de $STAGE no comparten un mismo paquete ($paquetes distintos, sin contar $FN_CORS)." >&2; exit 1; }
read -r TAMANO_CORS HUELLA_CORS < <(aws lambda get-function --function-name "$FN_CORS" --query '[Configuration.CodeSize, Configuration.CodeSha256]' --output text)
url_cors() { aws lambda get-function --function-name "$FN_CORS" --query Code.Location --output text; }
descargar_reanudable "$TMP/cors.zip" "$TAMANO_CORS" url_cors || exit 1
[ "$(openssl dgst -sha256 -binary "$TMP/cors.zip" | base64)" = "$HUELLA_CORS" ] || { echo "El paquete descargado de $FN_CORS no tiene la huella de la función." >&2; exit 1; }
mkdir -p "$TMP/cors" && (cd "$TMP/cors" && unzip -q ../cors.zip)
ESPERADOS_CORS="$(cd "$TMP/wt/Backend" && { git ls-files handlers/cors; echo lib/utils/response.js; } | sort)"
PRESENTES_CORS="$(cd "$TMP/cors" && find . -type f | sed 's#^\./##' | sort)"
[ "$ESPERADOS_CORS" = "$PRESENTES_CORS" ] || { echo "El paquete de $FN_CORS no trae exactamente los archivos esperados:" >&2; diff <(echo "$ESPERADOS_CORS") <(echo "$PRESENTES_CORS") >&2; exit 1; }
while IFS= read -r f; do
    cmp -s "$TMP/wt/Backend/$f" "$TMP/cors/$f" || { echo "DISTINTO en $FN_CORS: $f" >&2; exit 1; }
done <<< "$ESPERADOS_CORS"
echo "Desplegado $SHA en $STAGE (un paquete común, y $FN_CORS con su paquete propio)."
for p in usuarios firma; do
    PARAM="/BuildAndServe/$STAGE/consola/$p"
    if [ "$(aws ssm describe-parameters --parameter-filters "Key=Name,Values=$PARAM" --query 'length(Parameters)' --output text 2>/dev/null || echo 0)" = 1 ]; then
        echo "== consola: $PARAM existe"
    else
        echo "== AVISO: no existe $PARAM; el ingreso a la consola responde 503 hasta crearlo (docs/operations.md, «Consola»)." >&2
    fi
done
TOPICO_ALERTAS="$(aws cloudformation describe-stack-resource --stack-name "BuildAndServe-$STAGE" --logical-resource-id AlertasOperacionTopic --query StackResourceDetail.PhysicalResourceId --output text)"
CONFIRMADAS="$(aws sns get-topic-attributes --topic-arn "$TOPICO_ALERTAS" --query Attributes.SubscriptionsConfirmed --output text)"
if [ "${CONFIRMADAS:-0}" -lt 1 ] 2>/dev/null || ! [[ "$CONFIRMADAS" =~ ^[0-9]+$ ]]; then
    echo "ATENCIÓN: el tópico de alarmas $TOPICO_ALERTAS no tiene suscripciones confirmadas ($CONFIRMADAS): ninguna alarma de $STAGE le llega a nadie. Ver docs/estado-actual.md, «Alarmas»." >&2
    exit 1
fi
echo "== alarmas: $CONFIRMADAS suscripción(es) confirmada(s) en $TOPICO_ALERTAS"
if [ -n "$CERTIFICADO_API" ]; then
    DESTINO="$(aws cloudformation describe-stacks --stack-name "BuildAndServe-$STAGE" --query "Stacks[0].Outputs[?OutputKey=='ApiDominioDestino'].OutputValue" --output text)"
    echo "== Cloudflare: CNAME ${DOMINIO_API%%.buildandserve.cl} -> $DESTINO (solo DNS, nube gris)"
fi
