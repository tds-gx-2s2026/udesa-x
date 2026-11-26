# Runner propio de GitHub Actions

En noviembre de 2026 se agotaron los 2.000 minutos mensuales de Actions del plan
Free de la organización. Por indicación de la cátedra, el CI/CD corre en las
computadoras del equipo: cada integrante registra su máquina como runner
self-hosted de la organización, y los workflows de los nueve repos piden
`runs-on: [self-hosted, tds]`.

Cualquier runner online toma el próximo job. Si no hay ninguno prendido, los jobs
quedan en cola (Queued) y GitHub los cancela a las 24 horas.

## Requisitos

- Docker Desktop abierto (con 8 GB de memoria alcanza).
- `gh` autenticado. Para registrar hace falta ser admin de la organización o
  recibir un token de registro de un admin (vale una hora).
- macOS o Linux. En Windows, correrlo desde WSL2.

## Registrar tu máquina

```bash
# Sólo admins, una vez: dar a gh el permiso para generar el token
gh auth refresh -h github.com -s admin:org

runner/levantar.sh
docker logs -f tds-runner   # debe decir "Listening for Jobs"
```

Si no sos admin, pedile un token a un admin
(`gh api -X POST orgs/tds-gx-2s2026/actions/runners/registration-token --jq .token`)
y corré `RUNNER_TOKEN=<token> runner/levantar.sh`.

El runner queda como `tds-<usuario>-<máquina>` y se reinicia solo cada vez que se
abre Docker Desktop. Para darlo de baja: `runner/levantar.sh --baja`.

## Cómo funciona

- Corre en un contenedor con la imagen oficial `ghcr.io/actions/actions-runner`
  más las herramientas que los workflows esperaban de `ubuntu-latest`: AWS CLI,
  kubectl, yq, envsubst, psql, mongosh y Docker Compose (ver `Dockerfile`).
- Usa el Docker de la máquina (socket montado) y la red del host, para que los
  `services:` de los workflows (Postgres, MongoDB, Redis) respondan en `localhost`.
- El workspace usa la misma ruta dentro y fuera del contenedor, porque los
  contenedores de servicio montan rutas del host.
- Los deploys siguen usando OIDC contra AWS: la máquina no guarda claves.

## Límites

- Un job a la vez por runner. Con varios integrantes conectados, corren en paralelo.
- Las Mac con Apple Silicon son ARM y los nodos de EKS son amd64. Los workflows de
  deploy construyen con `--platform linux/amd64` (emulado, más lento).
- El runner ejecuta lo que pidan los workflows de los repos de la organización.
  Los repos son privados y sólo el equipo pushea; no registrar el runner en repos
  públicos.
- Si la máquina se suspende en medio de un job, ese job falla y hay que relanzarlo.
