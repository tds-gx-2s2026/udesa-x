# Kubernetes — tds-group-2

Manifiestos del despliegue de UdeSA-X en el cluster compartido de la cátedra
(`tds-cluster`, región `us-east-2`). Preparados para [#203](https://github.com/tds-gx-2s2026/udesa-x/issues/203).

## Quién aplica qué

El permiso que tenemos en el cluster define la división, y no es negociable:

- **Nosotros**: solo lectura. `kubectl apply` desde nuestra máquina responde
  `Forbidden`. **No es un error nuestro.**
- **El rol de CI**: puede editar objetos **únicamente dentro de `tds-group-2`**
  (EKS Access Entry con `AmazonEKSEditPolicy` scopeada al namespace).
- **La cátedra**: todo lo demás.

| Archivo | Lo aplica | Por qué |
|---|---|---|
| `k8s/namespace.yaml` | **Un docente**, vía PR | Crear un Namespace y su ResourceQuota está fuera del scope del rol de CI |
| `k8s/ingress.yaml` | **Un docente**, vía PR | Agrega una regla al ALB **compartido** por los seis equipos |
| `<repo>/k8s/configmap.yaml` | El pipeline | Objeto del namespace |
| `<repo>/k8s/secret.yaml` | El pipeline | Objeto del namespace, renderizado en el runner |
| `<repo>/k8s/deployment.yaml` | El pipeline | Objeto del namespace |
| `<repo>/k8s/service.yaml` | El pipeline | Objeto del namespace |

Todo PR que toque Kubernetes lleva a **Mati como reviewer** y no se mergea sin su
aprobación.

## Dónde vive cada `k8s/`

| Servicio | Manifiestos |
|---|---|
| API Gateway | `udesa-x/api-gateway/k8s/` (el Gateway vive en este repo) |
| Identity | `identity-service/k8s/` |
| Post | `post-service/k8s/` |
| Social | `social-service/k8s/` |
| Namespace + Ingress | `udesa-x/k8s/` (este directorio) |

## El recorrido de un request

```
Internet → Route 53 → CloudFront → (/api/*) → ALB compartido
        → regla del Ingress (Host: tds-group-2.tds-linar.udesa.edu.ar, path /api)
        → Service api-gateway:8088 → pod del Gateway
        → Service identity-service:8080 / post-service:3000 / social-service:8000
```

El ALB **no reescribe el path**: al Gateway le llega `/api/...` completo. Por eso
`api-gateway` monta su router bajo `/api` y recién ahí saca el prefijo antes de
llamar al upstream. Ver `api-gateway/docs/public-routes.md`.

## Parámetros del equipo

| Qué | Valor |
|---|---|
| Namespace | `tds-group-2` |
| Host público | `tds-group-2.tds-linar.udesa.edu.ar` |
| IngressGroup | `tds-shared` (un solo ALB para los seis equipos) |
| `group.order` | `202` — **único por equipo**; si se repite, las reglas del ALB se pisan |
| `healthcheck-path` | `/api/health` — el default del ALB es `/`, que el Gateway responde 404 |
| Región | `us-east-2` |

## Recursos vs. la quota

La `ResourceQuota` del equipo permite 2 CPU / 2Gi de *requests* y 8 pods. El
`LimitRange` limita cada contenedor a 500m / 512Mi.

| Servicio | requests | limits |
|---|---|---|
| api-gateway | 250m / 256Mi | 500m / 512Mi |
| identity-service | 250m / **384Mi** | 500m / 512Mi |
| post-service | 250m / 256Mi | 500m / 512Mi |
| social-service | 250m / 256Mi | 500m / 512Mi |
| **Total** | **1 CPU / 1152Mi** | 2 CPU / 2Gi |

Identity pide más memoria porque es la única JVM del stack, y por eso lleva
`-XX:MaxRAMPercentage=75.0`: sin eso la JVM dimensiona su heap contra la RAM del
**nodo** en vez del límite del contenedor, y termina `OOMKilled`.

Queda margen para el `maxSurge: 1` del rolling update: el peor caso es el rollout
de identity, que suma un segundo pod de 384Mi → 1536Mi y 5 pods.

## Probes

`livenessProbe` es un `tcpSocket` y `readinessProbe` un `httpGet` al health real.
Es una desviación deliberada del ejemplo de la Clase 6, que usa `httpGet` en las
dos.

El motivo: los health de identity, post y social tocan la base (`SELECT 1` en social, ping a Mongo en
post, datasource en `/actuator/health`). Con `httpGet` en liveness, una base caída
haría que los pods fallen 3 probes y se reinicien en loop — sin arreglar nada, con
cold starts, entrando en `CrashLoopBackOff` (backoff de hasta 5 min, así que el
servicio sigue caído **después** de que vuelve la base) y apuntando el diagnóstico
al servicio equivocado.

La readiness sí mira la base: si no podemos atender, queremos salir del Service.
(El `/api/health` del Gateway es la excepción: es estático y no toca nada, porque el
Gateway no tiene base propia.)

Si la cátedra prefiere seguir el ejemplo al pie de la letra, se revierte cambiando
`tcpSocket` por `httpGet` en los cuatro Deployments.

## Secretos

Ningún valor real vive en Git. El patrón es el de la Clase 6:

```bash
envsubst < <repo>/k8s/secret.template.yaml > <repo>/k8s/secret.yaml
kubectl apply -f <repo>/k8s/secret.yaml -n tds-group-2
rm <repo>/k8s/secret.yaml
```

`k8s/secret.yaml` está en el `.gitignore` de los cuatro repos.

`INTERNAL_API_KEY` tiene que ser **el mismo valor** en identity, post y social: es
el secreto compartido de las llamadas internas.

## Imágenes

```yaml
image: ${ECR_REGISTRY}/tds-group-2/<servicio>:${IMAGE_TAG}
```

`IMAGE_TAG` es el **SHA del commit**, nunca `latest`, así la imagen es inmutable y
se puede saber exactamente qué commit está desplegado. El pipeline renderiza el
Deployment con `envsubst`, igual que el Secret. Como el tag es inmutable,
`imagePullPolicy` es `IfNotPresent` y no `Always`.

## Validar los manifiestos

Sin cluster, contra los esquemas de la API:

```bash
kubeconform -strict -summary $(find . -path '*/k8s/*.yaml' -not -name 'secret.yaml')
```

Los `${...}` no rompen la validación: son strings válidos en YAML.

## Pendiente antes del primer deploy real

Nada de esto bloquea la revisión de los manifiestos, pero sí el deploy:

- [ ] **Bases de datos**: no existen todavía. `identity-service-config` tiene
      `REEMPLAZAR-endpoint-postgres` y falta crear la Postgres de social y la
      Mongo de post. Hasta que se completen, identity entra en `CrashLoopBackOff`
      (Flyway y `ddl-auto=validate` corren antes de que levante la app), y post y
      social arrancan pero no pasan la readiness. Ninguno de los tres queda
      sirviendo tráfico roto, que es lo que importa.
- [ ] **ARN del certificado de ACM** en `ingress.yaml` (lo provee la cátedra).
- [ ] **SMTP real** para identity (hoy `REEMPLAZAR-smtp-host`; Mailpit es solo
      local).
- [ ] **Migraciones**: Flyway corre solo al bootear identity, pero Alembic
      (social) y los scripts de `post-service/migrations/` **no corren solos**.
      Ojo con social: su `/health` solo hace `SELECT 1`, así que el pod queda
      `Ready` sin tablas y falla recién en el primer request real. Fuera del
      alcance de #203; la opción más simple es un step del pipeline antes del
      `kubectl apply`.
- [ ] **Media en disco efímero**: `MEDIA_ROOT` de identity y post apunta al disco
      del contenedor, así que las imágenes se pierden en cada reinicio. Lo
      resuelve [#204](https://github.com/tds-gx-2s2026/udesa-x/issues/204).
