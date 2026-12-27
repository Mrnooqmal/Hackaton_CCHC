#!/usr/bin/env bash
#
# Publica la consola de administracion. Ver docs/consola-infra.md.
#
#   infra/publicar-consola.sh <commit> [--datos <carpeta>]
#
# Construye `Consola/` y la sube al bucket de la consola. Con `--datos` sube
# tambien los JSON reales de esa carpeta.
#
# ── Los datos no viven en el repositorio ─────────────────────────────────────
#
# `Consola/public/datos/*.json` esta en .gitignore y una prueba exige que siga
# fuera (Consola/tests/forma-datos.test.mjs). Los numeros de todas las
# constructoras no se commitean: se pasan por `--datos` en el momento de
# publicar, desde una carpeta del disco de quien publica.
#
# ── Y no se suben a una consola sin puerta ───────────────────────────────────
#
# Si el stack no exige clave, este script se niega a subirlos. Un sitio estatico
# sin puerta entrega `datos/agregados.json` a cualquiera que pida ese archivo,
# sin pasar por ninguna pantalla.

set -euo pipefail

COMMIT="${1:?uso: infra/publicar-consola.sh <commit> [--datos <carpeta>]}"
shift
DATOS=""
while [ "$#" -gt 0 ]; do
    case "$1" in
        --datos) DATOS="${2:?--datos necesita una carpeta}"; shift 2 ;;
        *) echo "Opción desconocida: $1" >&2; exit 1 ;;
    esac
done

STACK="${STACK_CONSOLA:-BuildAndServe-consola}"
API_CONSOLA="https://api.buildandserve.cl"
export AWS_REGION="${AWS_REGION:-us-east-1}"

RAIZ="$(git rev-parse --show-toplevel)"
git -C "$RAIZ" fetch --quiet origin
SHA="$(git -C "$RAIZ" rev-parse --verify "$COMMIT^{commit}")"
cmp -s "$0" <(git -C "$RAIZ" show "$SHA:infra/$(basename "$0")" 2>/dev/null) || {
    echo "Este $(basename "$0") no es el del commit $SHA: córrelo desde un checkout de ese commit (git worktree add --detach <carpeta> $SHA)." >&2; exit 1; }
source "$(dirname "$0")/rama-del-ambiente.sh"
exigir_rama_del_ambiente "$RAIZ" "$SHA" prod

salida() { aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
BUCKET="$(salida Bucket)"
DISTRIBUCION="$(salida IdDistribucion)"
PUERTA="$(salida TienePuerta)"
[ -n "$BUCKET" ] && [ "$BUCKET" != "None" ] || { echo "No encontré el bucket en $STACK: despliega antes infra/desplegar-infra-consola.sh $SHA." >&2; exit 1; }

# ── La negativa ──────────────────────────────────────────────────────────────
if [ -n "$DATOS" ] && [ "$PUERTA" != "true" ]; then
    echo "NO subo datos reales: $STACK no exige clave (TienePuerta=$PUERTA)." >&2
    echo "Sin puerta, cualquiera que pida /datos/agregados.json se lleva los números de" >&2
    echo "todas las constructoras, sin pasar por la pantalla de la consola." >&2
    echo >&2
    echo "  node Backend/scripts/consola-credenciales.js" >&2
    echo "  export CONSOLA_HASHES='<los hashes que imprime>'" >&2
    echo "  infra/desplegar-infra-consola.sh $SHA" >&2
    exit 1
fi

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
git -C "$RAIZ" worktree add --quiet --detach "$TMP/wt" "$SHA"
trap 'git -C "$RAIZ" worktree remove --force "$TMP/wt" >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT

echo "== Construyendo la consola desde $SHA"
( cd "$TMP/wt/Consola" && npm ci --silent && npm test --silent && VITE_API_CONSOLA="$API_CONSOLA" npm run build --silent )
DIST="$TMP/wt/Consola/dist"
[ -f "$DIST/index.html" ] || { echo "El build no dejó un index.html." >&2; exit 1; }

# Los datos se copian al build recién ahora, nunca al repositorio.
if [ -n "$DATOS" ]; then
    [ -d "$DATOS" ] || { echo "No existe la carpeta $DATOS." >&2; exit 1; }
    n=0
    for f in "$DATOS"/*.json; do
        [ -e "$f" ] || { echo "No hay ningún .json en $DATOS." >&2; exit 1; }
        python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "$f" \
            || { echo "$f no es JSON válido." >&2; exit 1; }
        mkdir -p "$DIST/datos"; cp "$f" "$DIST/datos/"; n=$((n + 1))
    done
    echo "== $n archivo(s) de datos, detrás de la puerta"
else
    echo "== sin --datos: la consola va vacía y lo explica en pantalla"
fi

# ── El rol de publicacion NO es opcional ─────────────────────────────────────
#
# La politica del bucket niega la escritura a cualquiera que no sea este rol, y
# un Deny explicito le gana hasta a un administrador. Asi que no hay camino
# alternativo: o se asume el rol, o no se publica.
#
# La version anterior solo lo asumia si encontraba un dispositivo MFA y, si no,
# avisaba "publicando con tus credenciales" y seguia. Ese respaldo venia del
# script del frontend, donde funciona porque aquel bucket no tiene ese Deny.
# Aca no podia funcionar nunca: construia, subia, y recien ahi fallaba con
# AccessDenied, despues de un aviso que sonaba tranquilizador.
ROL="$(salida RolPublicador)"
EXIGE_MFA="$(salida ExigeMfaPublicador)"
[ -n "$ROL" ] && [ "$ROL" != "None" ] || {
    echo "El stack $STACK no expone el rol de publicación. ¿Está desplegada su infraestructura?" >&2; exit 1; }

YA_SOY_EL_ROL=false
case "$(aws sts get-caller-identity --query Arn --output text 2>/dev/null)" in
    *":assumed-role/${ROL##*/}/"*) YA_SOY_EL_ROL=true ;;
esac

if [ "$YA_SOY_EL_ROL" = true ]; then
    # Alguien ya lo asumio antes de llamar al script; no hace falta otra vez.
    echo "== ya estás con el rol de publicación"
else
    MFA="$(aws iam list-mfa-devices --query 'MFADevices[0].SerialNumber' --output text 2>/dev/null || true)"
    ARGS=(--role-arn "$ROL" --role-session-name "publicar-consola-${SHA:0:12}" --duration-seconds 3600)
    if [ -n "$MFA" ] && [ "$MFA" != "None" ]; then
        CODIGO="${MFA_CODIGO:-}"
        [ -n "$CODIGO" ] || read -rp "Código MFA de $MFA: " CODIGO </dev/tty
        ARGS+=(--serial-number "$MFA" --token-code "$CODIGO")
    elif [ "$EXIGE_MFA" = "true" ]; then
        echo "El stack exige MFA para publicar y tu usuario no tiene un dispositivo registrado." >&2; exit 1
    fi

    if ! read -r AK SK ST < <(aws sts assume-role "${ARGS[@]}" \
            --query 'Credentials.[AccessKeyId,SecretAccessKey,SessionToken]' --output text 2>/dev/null) \
            || [ -z "${ST:-}" ]; then
        echo "No se pudo asumir $ROL, y es el único que puede escribir en el bucket." >&2
        echo "Quién eres ahora: $(aws sts get-caller-identity --query Arn --output text 2>/dev/null)" >&2
        echo "Quiénes pueden asumirlo: el parámetro Publicadores de $STACK." >&2
        exit 1
    fi
    export AWS_ACCESS_KEY_ID="$AK" AWS_SECRET_ACCESS_KEY="$SK" AWS_SESSION_TOKEN="$ST"
    unset AWS_PROFILE
    echo "== publicando como $(aws sts get-caller-identity --query Arn --output text)"
fi

echo "== subida a s3://$BUCKET e invalidación de $DISTRIBUCION"
aws s3 sync "$DIST" "s3://$BUCKET" --delete --only-show-errors
ID="$(aws cloudfront create-invalidation --distribution-id "$DISTRIBUCION" --paths '/*' --query Invalidation.Id --output text)"
aws cloudfront wait invalidation-completed --distribution-id "$DISTRIBUCION" --id "$ID"

# Verificacion: la puerta tiene que estar cerrada desde afuera.
DOM="$(salida Dominio)"; [ -n "$DOM" ] && [ "$DOM" != "None" ] || DOM="$(salida DominioDistribucion)"
if [ "$PUERTA" = "true" ]; then
    COD="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://$DOM/datos/agregados.json" || echo 000)"
    [ "$COD" = "401" ] || { echo "La consola respondió $COD sin credenciales en /datos/agregados.json; esperaba 401." >&2; exit 1; }
    echo "== verificado: sin clave, /datos/agregados.json responde 401"
fi

echo
echo "== Listo: https://$DOM"
