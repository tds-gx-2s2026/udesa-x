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

## Seguridad: leé esto antes de registrar tu máquina

El runner corre como root dentro de su contenedor y tiene montado el socket de
Docker. Con el socket, un job puede crear un contenedor que monte cualquier carpeta
que Docker Desktop comparta con la VM (por defecto, todo `/Users`) y leer, por
ejemplo, `~/.ssh`, `~/.aws` o tokens guardados. En la práctica, **quien puede
correr un workflow en la organización puede leer archivos de tu máquina**.

Lo que lo acota:

- El runner group sólo habilita los repos del proyecto (no cualquier repo nuevo
  de la organización), y todos son privados. Sólo el equipo pushea.
- Los PRs desde forks no aplican: los repos son privados.
- Si querés reducirlo más: en Docker Desktop → Settings → Resources → File sharing,
  dejá compartido sólo `~/.tds-runner` (esto afecta a otros proyectos con Docker),
  o registrá el runner en una VM o una máquina sin tus credenciales personales.

Si no estás de acuerdo con ese riesgo, no registres tu máquina: alcanza con que
otro integrante tenga su runner online.

## Límites

- Un job a la vez por runner. Con varios integrantes conectados, corren en paralelo.
- Las Mac con Apple Silicon son ARM y los nodos de EKS son amd64. Los workflows de
  deploy construyen con `--platform linux/amd64` (emulado, más lento): acá
  `api-gateway-deploy.yml`, y en cada servicio su `deploy.yml`, en los PRs de
  runner propio de cada repo.
- La red del runner es la de la VM de Docker (`--network host`). Los `services:` de
  los workflows usan puertos elegidos por Docker, así que no chocan con lo que tengas
  corriendo. Algunos pasos de humo todavía publican puertos fijos con `docker run`
  (3000 en ai-service, 8000 en messaging, 8080 y 8025 en social): si tenés algo
  local escuchando ahí, ese paso falla.
- Si la máquina se suspende en medio de un job, ese job falla y hay que relanzarlo.
- Si el runner pasa ~14 días offline, GitHub lo borra. El contenedor lo detecta,
  queda quieto y `docker logs tds-runner` lo explica; corré `runner/levantar.sh`
  de nuevo para registrarlo.
