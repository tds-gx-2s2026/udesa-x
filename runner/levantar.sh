#!/usr/bin/env bash
# Levanta (o vuelve a levantar) el runner self-hosted de esta máquina.
# Uso: runner/levantar.sh            # registra la primera vez y arranca
#      runner/levantar.sh --baja     # desregistra este runner y borra sus contenedores
# Compatible con el bash 3.2 de macOS.
#
# Son dos contenedores:
# - tds-runner-dind: un Docker propio del runner (Docker-in-Docker). Los jobs crean
#   ahí sus contenedores, redes y volúmenes, sin ver ni tocar los de la máquina.
# - tds-runner: el runner de GitHub. Comparte la red del dind, así que los puertos
#   que publican los `services:` responden en localhost, igual que en ubuntu-latest.
#   Habla con el dind por un socket unix que sólo ven estos dos contenedores.
set -euo pipefail

ORG=tds-gx-2s2026
LABELS=tds
IMAGE=tds-runner:2.338.2
DIND_IMAGE=docker:29.1.3-dind
# Nombre estable: en macOS `hostname` cambia con la red; LocalHostName no.
HOST=$(scutil --get LocalHostName 2>/dev/null || hostname -s)
NAME="${RUNNER_NAME:-tds-$(whoami)-$(echo "$HOST" | tr '[:upper:]' '[:lower:]')}"
CONTAINER=tds-runner
DIND=tds-runner-dind
STATE_VOLUME=tds-runner-state
DOCKER_VOLUME=tds-runner-docker
SOCKET_VOLUME=tds-runner-sock
SOCKET=unix:///run/dind/docker.sock
# El workspace es un volumen de Docker montado en la misma ruta en el runner y en el
# dind (los contenedores de los jobs montan rutas del workspace y el dind las
# resuelve en su filesystem). No es una carpeta de la Mac: así no depende del file
# sharing de Docker Desktop, que en algunas máquinas no deja crear symlinks.
WORKDIR=/tds-work
WORK_VOLUME=tds-runner-work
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
  docker rm -f "$CONTAINER" "$DIND" >/dev/null 2>&1 || true
  docker volume rm "$STATE_VOLUME" "$DOCKER_VOLUME" "$SOCKET_VOLUME" "$WORK_VOLUME" >/dev/null 2>&1 || true
  exit 0
fi

# Todo lo que puede fallar va antes de tocar los contenedores actuales.
docker build -t "$IMAGE" "$DIR"
docker pull -q "$DIND_IMAGE" >/dev/null

registered=no
if docker run --rm -v "$STATE_VOLUME:/s" --entrypoint test "$IMAGE" -f /s/.runner 2>/dev/null; then
  registered=yes
  # Usar el nombre con el que quedó registrado, aunque la máquina haya cambiado de nombre.
  NAME=$(docker run --rm -v "$STATE_VOLUME:/s" --entrypoint jq "$IMAGE" -r .agentName /s/.runner)
  # GitHub borra los runners que pasan ~14 días offline: si ya no existe, registrar de nuevo.
  if [ -z "${RUNNER_TOKEN:-}" ] && id=$(runner_id 2>/dev/null) && [ -z "$id" ]; then
    echo "El runner $NAME ya no existe en GitHub: lo registro de nuevo."
    docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
    docker volume rm "$STATE_VOLUME" >/dev/null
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

docker rm -f "$CONTAINER" "$DIND" >/dev/null 2>&1 || true

# Docker propio del runner. Sin puerto TCP: sólo un socket unix en un volumen que
# montan el dind y el runner, así los contenedores de los jobs no lo alcanzan.
# Privileged es requisito de dind.
# Con nofile=1024, servicios como Mongo se quedan sin descriptores; 65536 iguala a GitHub.
docker run -d --name "$DIND" --restart unless-stopped --privileged \
  -e DOCKER_TLS_CERTDIR= \
  -v "$DOCKER_VOLUME:/var/lib/docker" \
  -v "$SOCKET_VOLUME:/run/dind" \
  -v "$WORK_VOLUME:$WORKDIR" \
  "$DIND_IMAGE" dockerd --host="$SOCKET" --default-ulimit nofile=65536:524288 >/dev/null

for _ in $(seq 1 30); do
  docker exec "$DIND" docker -H "$SOCKET" info >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$DIND" docker -H "$SOCKET" info >/dev/null 2>&1 \
  || { echo "El Docker del runner no arrancó: docker logs $DIND" >&2; exit 1; }

docker run -d --name "$CONTAINER" --restart unless-stopped \
  --network "container:$DIND" \
  -e DOCKER_HOST="$SOCKET" \
  -v "$SOCKET_VOLUME:/run/dind" \
  -v "$STATE_VOLUME:/home/runner/state" \
  -v "$WORK_VOLUME:$WORKDIR" \
  -e RUNNER_ORG="$ORG" -e RUNNER_NAME="$NAME" -e RUNNER_LABELS="$LABELS" -e RUNNER_WORKDIR="$WORKDIR" \
  ${TOKEN_ENV[@]+"${TOKEN_ENV[@]}"} \
  "$IMAGE" >/dev/null

echo "Runner $NAME arrancado. Logs: docker logs -f $CONTAINER"
