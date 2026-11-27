#!/usr/bin/env bash
# Configura el runner la primera vez y después sólo lo arranca.
# La configuración queda en el volumen montado en /home/runner/state.
set -euo pipefail
cd /home/runner
export RUNNER_ALLOW_RUNASROOT=1
STATE=/home/runner/state

for f in .runner .credentials .credentials_rsaparams; do
  if [ -f "$STATE/$f" ]; then cp "$STATE/$f" "./$f"; fi
done

if [ ! -f .runner ]; then
  : "${RUNNER_TOKEN:?Falta RUNNER_TOKEN para registrar el runner}"
  ./config.sh --unattended --replace \
    --url "https://github.com/${RUNNER_ORG}" \
    --token "$RUNNER_TOKEN" \
    --name "$RUNNER_NAME" \
    --labels "$RUNNER_LABELS" \
    --work "$RUNNER_WORKDIR"
  mkdir -p "$STATE"
  cp .runner .credentials .credentials_rsaparams "$STATE/"
fi

set +e
./run.sh 2>&1 | tee /tmp/run.log
status=${PIPESTATUS[0]}
set -e

# Nunca se borra la registración desde acá: tras una suspensión de la máquina,
# GitHub responde "registration has been deleted" aunque siga existiendo, y la
# sesión se recupera al reiniciar. Si de verdad la borró (~14 días offline), se
# espera un minuto para no reiniciar en loop y levantar.sh la registra de nuevo.
if grep -qF "registration has been deleted from the server" /tmp/run.log; then
  echo "GitHub rechazó la sesión. Reintento en 60 s; si sigue, corré runner/levantar.sh."
  sleep 60
fi
exit "$status"
