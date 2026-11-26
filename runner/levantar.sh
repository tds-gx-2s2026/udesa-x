#!/usr/bin/env bash
# Levanta (o vuelve a levantar) el runner self-hosted de esta máquina.
# Uso: runner/levantar.sh            # registra la primera vez y arranca
#      runner/levantar.sh --baja     # detiene y desregistra este runner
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

if [ "${1:-}" = "--baja" ]; then
  id=$(gh api "orgs/$ORG/actions/runners" --jq ".runners[] | select(.name==\"$NAME\") | .id" || true)
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  docker volume rm "$VOLUME" >/dev/null 2>&1 || true
  [ -n "$id" ] && gh api -X DELETE "orgs/$ORG/actions/runners/$id" && echo "Runner $NAME desregistrado."
  exit 0
fi

docker build -t "$IMAGE" "$DIR"
mkdir -p "$WORKDIR"

TOKEN_ENV=()
if ! docker run --rm -v "$VOLUME:/s" alpine:3.20 test -f /s/.runner 2>/dev/null; then
  # Primera vez: hace falta un token de registro (vale una hora).
  # Un admin lo genera con gh; si no sos admin, pedíselo y exportalo como RUNNER_TOKEN.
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
  "${TOKEN_ENV[@]}" \
  "$IMAGE" >/dev/null

echo "Runner $NAME arrancado. Logs: docker logs -f $CONTAINER"
