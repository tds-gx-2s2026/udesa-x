#!/usr/bin/env bash
# Configura el runner la primera vez y después sólo lo arranca.
# La configuración queda en el volumen montado en /home/runner/state.
set -euo pipefail
cd /home/runner
export RUNNER_ALLOW_RUNASROOT=1
STATE=/home/runner/state

for f in .runner .credentials .credentials_rsaparams; do
  [ -f "$STATE/$f" ] && cp "$STATE/$f" "./$f"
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

exec ./run.sh
