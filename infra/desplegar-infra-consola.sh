#!/usr/bin/env bash
# Aplica infra/consola.yml (bucket, OAC, cabeceras, distribución) desde UN
# COMMIT PUSHEADO.
#
#   infra/desplegar-infra-consola.sh <commit>
#
# Esto crea o cambia la infraestructura de la consola de administración; no
# publica su contenido. Por qué va en un stack aparte del frontend de la
# aplicación: docs/consola-infra.md.
#
# El certificado se DESCUBRE: se busca entre los emitidos de ACM uno cuyos
# nombres incluyan el dominio. Mientras no exista, la distribución se crea sin
# dominio propio y sirve en cloudfront.net, y el script lo avisa. Es el mismo
# mecanismo de desplegar-infra-frontend.sh, para que pedir el certificado y
# aplicar la infraestructura no tengan que coincidir en el tiempo.
#
# El WAF no se crea acá: se pasa su ARN con WEB_ACL_ARN si existe. Un Web ACL
# cuesta del orden de US$5 al mes y la plataforma entera cuesta US$0,11
# (docs/poc-ebco.md), así que es una decisión de presupuesto.
set -euo pipefail

COMMIT="${1:?uso: infra/desplegar-infra-consola.sh <commit>}"
[ "$#" -le 1 ] || { echo "Opción desconocida: $2 (este script no acepta opciones)." >&2; exit 1; }

STACK="${STACK_CONSOLA:-BuildAndServe-consola}"
DOMINIO="${DOMINIO_CONSOLA:-consola.buildandserve.cl}"
WEB_ACL_ARN="${WEB_ACL_ARN:-}"
EXIGIR_MFA="${EXIGIR_MFA_PUBLICADOR:-false}"

# Quien puede abrir la consola: hashes SHA-256 de "usuario:clave", separados por
# coma. NO son claves, asi que no abren nada por si mismos; los genera
# `node Backend/scripts/consola-credenciales.js`. Si esta vacio, la consola
# queda SIN PUERTA, y entonces infra/publicar-consola.sh se niega a subir datos.
HASHES="${CONSOLA_HASHES:-}"
if [ -n "$HASHES" ]; then
    # Se valida aca y no en la plantilla porque un hash mal copiado no falla:
    # la funcion lo descarta y el usuario simplemente no puede entrar, lo que
    # parece un problema de clave y no de despliegue.
    IFS=',' read -r -a _hs <<< "$HASHES"
    for _h in "${_hs[@]}"; do
        [[ "$_h" =~ ^[0-9a-fA-F]{64}$ ]] || {
            echo "CONSOLA_HASHES: \"$_h\" no es un SHA-256 de 64 hex." >&2
            echo "Genéralos con: node Backend/scripts/consola-credenciales.js" >&2
            exit 1
        }
        case "$_h" in *[A-Z]*) echo "CONSOLA_HASHES: usa minúsculas en \"$_h\"." >&2; exit 1;; esac
    done
    echo "== Puerta: ${#_hs[@]} usuario(s) autorizado(s)"
fi
[[ "$EXIGIR_MFA" == "true" || "$EXIGIR_MFA" == "false" ]] || { echo "EXIGIR_MFA_PUBLICADOR inválido: $EXIGIR_MFA (true o false)." >&2; exit 1; }
export AWS_REGION="${AWS_REGION:-us-east-1}"

RAIZ="$(git rev-parse --show-toplevel)"
git -C "$RAIZ" fetch --quiet origin
SHA="$(git -C "$RAIZ" rev-parse --verify "$COMMIT^{commit}")"

# Este script tiene que ser el del commit que despliega: si no, se estaría
# aplicando una plantilla con un procedimiento distinto del que se revisó.
cmp -s "$0" <(git -C "$RAIZ" show "$SHA:infra/$(basename "$0")" 2>/dev/null) || {
    echo "Este $(basename "$0") no es el del commit $SHA: córrelo desde un checkout de ese commit (git worktree add --detach <carpeta> $SHA)." >&2; exit 1; }

# La consola es parte de producción, así que sale de main (docs/flujo-de-trabajo.md).
source "$(dirname "$0")/rama-del-ambiente.sh"
exigir_rama_del_ambiente "$RAIZ" "$SHA" prod

# La plantilla sale de un worktree del commit, no del árbol de trabajo: es el
# mismo mecanismo de desplegar-infra-frontend.sh.
TMP="$(mktemp -d)"
trap 'git -C "$RAIZ" worktree remove --force "$TMP/wt" >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT
git -C "$RAIZ" worktree add --detach --quiet "$TMP/wt" "$SHA"

# ─── El certificado ──────────────────────────────────────────────────────────
CERT=""
for arn in $(aws acm list-certificates --certificate-statuses ISSUED --query "CertificateSummaryList[].CertificateArn" --output text); do
    if aws acm describe-certificate --certificate-arn "$arn" --query 'Certificate.SubjectAlternativeNames' --output text | tr '\t' '\n' | grep -qx "$DOMINIO"; then
        CERT="$arn"; break
    fi
done
if [ -n "$CERT" ]; then
    echo "== Certificado de $DOMINIO: $CERT"
else
    echo "== AVISO: no hay certificado EMITIDO para $DOMINIO." >&2
    echo "==        La consola queda solo en cloudfront.net." >&2
    pendiente="$(aws acm list-certificates --certificate-statuses PENDING_VALIDATION \
        --query "CertificateSummaryList[?DomainName=='$DOMINIO'].CertificateArn" --output text)"
    if [ -n "$pendiente" ] && [ "$pendiente" != "None" ]; then
        echo "==        Hay uno pendiente de validación; falta su CNAME en Cloudflare:" >&2
        aws acm describe-certificate --certificate-arn "$pendiente" \
            --query 'Certificate.DomainValidationOptions[0].ResourceRecord' --output json >&2
    fi
fi

echo "== Desplegando $STACK desde $SHA"
aws cloudformation deploy \
    --stack-name "$STACK" \
    --template-file "$TMP/wt/infra/consola.yml" \
    --parameter-overrides "Dominio=$DOMINIO" "Certificado=$CERT" "WebAclArn=$WEB_ACL_ARN" "ExigirMfaPublicador=$EXIGIR_MFA" "HashesUsuarios=$HASHES" \
    --capabilities CAPABILITY_NAMED_IAM \
    --no-fail-on-empty-changeset \
    --tags Proyecto=BuildAndServe Componente=consola Commit="$SHA"

salida() { aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
DESTINO="$(salida DominioDistribucion)"

echo
echo "== Listo."
echo "== Distribución: $DESTINO"
if [ -z "$CERT" ]; then
    echo "== Falta el certificado: cuando esté emitido, se vuelve a correr este script."
else
    echo "== En Cloudflare (nube GRIS, sin proxy):  CNAME  ${DOMINIO%%.*}  ->  $DESTINO"
    echo "== Hasta que exista ese registro, $DOMINIO no resuelve."
fi
if [ "$EXIGIR_MFA" != "true" ]; then
    echo "== AVISO: el rol de publicación NO exige MFA todavía (punto 5 de la etapa siguiente)." >&2
fi
if [ -z "$HASHES" ]; then
    echo "== AVISO: la consola quedó SIN PUERTA: cualquiera con la URL la abre." >&2
    echo "==        Por eso publicar-consola.sh no va a subir datos. Para poner la puerta:" >&2
    echo "==        node Backend/scripts/consola-credenciales.js  y volver a correr este script." >&2
fi
