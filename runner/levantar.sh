#!/usr/bin/env bash
# Levanta (o vuelve a levantar) el runner self-hosted de esta máquina.
# Uso: runner/levantar.sh            # registra la primera vez y arranca
#      runner/levantar.sh --baja     # desregistra este runner y borra su contenedor
# Compatible con el bash 3.2 de macOS.
set -euo pipefail

ORG=tds-gx-2s2026
LABELS=tds
IMAGE=tds-runner:2.338.2
NAME="tds-$(whoami)-$(hostname -s | tr '[:upper:]' '[:lower:]')"
CONTAINER=tds-runner
VOLUME=tds-runner-state
# Los jobs con `container:` y `services:` montan rutas del workspace en contenedores
# hermanos: la ruta tiene que ser la misma dentro del runner y en el host.
WORKDIR="$HOME/.tds-runner/work"
DIR="$(cd "$(dirname "$0")" && pwd)"

docker info >/dev/null 2>&1 || { echo "Docker no está corriendo. Abrí Docker Desktop y reintentá." >&2; exit 1; }

# id del runner en GitHub, vacío si no existe. Falla si gh no puede consultar.
runner_id() {
  gh api "orgs/$ORG/actions/runners" --paginate --jq ".runners[] | select(.name==\"$NAME\") | .id"
}

if [ "${1:-}" = "--baja" ]; then
  if ! id=$(runner_id); then
    echo "No pude consultar los runners en GitHub (¿falta admin:org?). No borro nada." >&2
    exit 1
  fi
  if [ -n "$id" ]; then
    gh api -X DELETE "orgs/$ORG/actions/runners/$id"
    echo "Runner $NAME desregistrado en GitHub."
  else
    echo "Runner $NAME no figura en GitHub; sólo limpio lo local."
  fi
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  docker volume rm "$VOLUME" >/dev/null 2>&1 || true
  exit 0
fi

# Todo lo que puede fallar va antes de tocar el contenedor actual.
docker build -t "$IMAGE" "$DIR"
mkdir -p "$WORKDIR"

registered=no
if docker run --rm -v "$VOLUME:/s" --entrypoint test "$IMAGE" -f /s/.runner 2>/dev/null; then
  registered=yes
  # GitHub borra los runners que pasan ~14 días offline: si ya no existe, registrar de nuevo.
  if [ -z "${RUNNER_TOKEN:-}" ] && id=$(runner_id 2>/dev/null) && [ -z "$id" ]; then
    echo "El runner $NAME ya no existe en GitHub: lo registro de nuevo."
    docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
    docker volume rm "$VOLUME" >/dev/null
    registered=no
  fi
fi

TOKEN_ENV=()
if [ "$registered" = no ]; then
  # Token de registro (vale una hora). Lo genera un admin con gh; si no sos admin,
  # pedíselo y exportalo como RUNNER_TOKEN.
  TOKEN="${RUNNER_TOKEN:-$(gh api -X POST "orgs/$ORG/actions/runners/registration-token" --jq .token)}"
  TOKEN_ENV=(-e "RUNNER_TOKEN=$TOKEN")
fi

docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
docker run -d --name "$CONTAINER" --restart unless-stopped \
  --network host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$VOLUME:/home/runner/state" \
  -v "$WORKDIR:$WORKDIR" \
  -e RUNNER_ORG="$ORG" -e RUNNER_NAME="$NAME" -e RUNNER_LABELS="$LABELS" -e RUNNER_WORKDIR="$WORKDIR" \
  ${TOKEN_ENV[@]+"${TOKEN_ENV[@]}"} \
  "$IMAGE" >/dev/null

echo "Runner $NAME arrancado. Logs: docker logs -f $CONTAINER"
