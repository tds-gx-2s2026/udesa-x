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

# Si GitHub borró el registro (por ejemplo, tras ~14 días offline), reiniciar no
# sirve: el contenedor quedaría en un loop. Se queda quieto y explica qué hacer.
# Sólo el mensaje exacto de GitHub: un error de red no debe descartar la registración.
if grep -qF "registration has been deleted from the server" /tmp/run.log; then
  rm -f "$STATE/.runner" "$STATE/.credentials" "$STATE/.credentials_rsaparams"
  echo "El registro de este runner ya no existe en GitHub. Corré runner/levantar.sh para registrarlo de nuevo."
  exec sleep infinity
fi
exit "$status"
