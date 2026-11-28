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

El runner queda como `tds-<usuario>-<máquina>` (o el nombre que pongas en
`RUNNER_NAME`) y se reinicia solo cada vez que se abre Docker Desktop. Volver a
correr `levantar.sh` conserva la registración. Para darlo de baja:
`runner/levantar.sh --baja`.

## Cómo funciona

Son dos contenedores:

- `tds-runner-dind`: un Docker propio del runner (Docker-in-Docker). Los jobs crean
  ahí sus contenedores, redes, volúmenes y puertos. **No ven ni tocan los de tu
  máquina**: un `docker compose` del CI no puede reusar tu Postgres local ni tus
  volúmenes aunque el proyecto se llame igual, y un `services:` en el 5432 no
  choca con el tuyo.
- `tds-runner`: el runner de GitHub, con la imagen oficial
  `ghcr.io/actions/actions-runner` más las herramientas que los workflows esperaban
  de `ubuntu-latest`: AWS CLI, kubectl, yq, envsubst, psql, mongosh y Docker Compose
  (ver `Dockerfile`). Comparte la red del dind, así que los puertos de los
  `services:` responden en `localhost`, igual que en GitHub. Le habla al dind por un
  socket unix que sólo ven estos dos contenedores.

Además:

- Al terminar cada job, un hook (`job-completed.sh`) borra los contenedores,
  redes y volúmenes que quedaron en el dind, como si el runner fuera nuevo. Las
  imágenes quedan como caché (en el volumen `tds-runner-docker`).
- Al empezar y al terminar cada job se borran `~/.kube`, `~/.aws`, el login de
  Docker y `$RUNNER_TEMP` (`clean-credentials.sh`): un job no hereda el kubeconfig
  de producción ni el login a ECR de un deploy anterior.
- El workspace es un volumen de Docker (`tds-runner-work`) montado en `/tds-work` en
  los dos contenedores, porque los contenedores de los jobs montan rutas del
  workspace. No usa carpetas de la Mac.
- Los deploys siguen usando OIDC contra AWS: la máquina no guarda claves.

## Seguridad: leé esto antes de registrar tu máquina

Los jobs ya no usan el Docker de tu máquina, así que no pueden montar tus carpetas
ni tocar tus contenedores por accidente; el workspace vive en un volumen de Docker. Pero el
dind corre como contenedor **privilegiado** (es requisito de Docker-in-Docker): un
workflow escrito con mala intención podría escapar a la VM de Docker Desktop, que
tiene acceso a lo que Docker Desktop comparta (por defecto, `/Users`). En la
práctica, **quien puede pushear un workflow a los repos del proyecto podría leer
archivos de tu máquina**.

Lo que lo acota:

- El runner group sólo habilita los nueve repos del proyecto, todos privados, y
  sólo el equipo pushea. No hay PRs desde forks.
- Si querés reducirlo más: en Docker Desktop → Settings → Resources → File sharing,
  podés dejar de compartir `/Users`: el runner no lo necesita (afecta a otros proyectos con Docker), o
  registrá el runner en una VM o una máquina sin tus credenciales personales.

Si no estás de acuerdo con ese riesgo, no registres tu máquina: alcanza con que
otro integrante tenga su runner online.

## Límites

- Un job a la vez por runner. Con varios integrantes conectados, corren en paralelo.
- Las Mac con Apple Silicon son ARM y los nodos de EKS son amd64. Los workflows de
  deploy construyen con `--platform linux/amd64` (emulado, más lento): acá
  `api-gateway-deploy.yml`, y en cada servicio su `deploy.yml`, en los PRs de
  runner propio de cada repo.
- La primera vez, el dind baja todas las imágenes de nuevo (no comparte caché con
  tu Docker): los primeros jobs tardan más.
- Los contenedores de los jobs pueden tener hasta 65536 archivos abiertos, como en
  GitHub (con el default de Docker, 1024, Mongo se caía en los tests). Un runner
  levantado antes de ese cambio lo toma al correr `runner/levantar.sh` de nuevo.
- Si la máquina se suspende en medio de un job, ese job falla y hay que relanzarlo.
- Si la máquina se suspende, GitHub invalida la sesión: el runner se reinicia solo
  y se reconecta. Si pasa ~14 días offline, GitHub lo borra: corré
  `runner/levantar.sh` de nuevo para registrarlo.
