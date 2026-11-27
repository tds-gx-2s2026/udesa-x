#!/usr/bin/env bash
# Hook del runner al terminar cada job: deja el Docker propio del runner (dind) como
# un runner de GitHub recién creado. Borra contenedores, redes y volúmenes que dejó
# el job (por ejemplo, un `docker run --name` sin limpieza o el Postgres de un
# `docker compose`). Las imágenes quedan como caché. Nunca toca el Docker de la
# máquina: DOCKER_HOST apunta al dind.
set -uo pipefail
/opt/tds/clean-credentials.sh
docker ps -aq | xargs -r docker rm -f >/dev/null 2>&1
docker network prune -f >/dev/null 2>&1
docker volume prune -af >/dev/null 2>&1
docker image prune -f >/dev/null 2>&1
exit 0
