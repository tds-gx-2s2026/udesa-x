#!/usr/bin/env bash
# Borra las credenciales que un job puede dejar en el home del runner, para que el
# job siguiente (de cualquier repo o PR) no las herede: el kubeconfig que escribe
# `aws eks update-kubeconfig`, el login a ECR en la config de Docker y cualquier
# config de AWS. Los secret.yaml de los deploys van a $RUNNER_TEMP, que el runner
# vacía en cada job; igual se limpia por si un job se cortó.
set -uo pipefail
rm -rf "$HOME/.kube" "$HOME/.aws" "$HOME/.docker/config.json" 2>/dev/null
if [ -n "${RUNNER_TEMP:-}" ] && [ -d "$RUNNER_TEMP" ]; then
  find "$RUNNER_TEMP" -mindepth 1 -maxdepth 1 -exec rm -rf {} + 2>/dev/null
fi
exit 0
