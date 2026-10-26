# Arquitectura y despliegue

UdeSA-X tiene:
- dos clientes: la app mobile para estudiantes y el backoffice web para administradores;
- un API Gateway;
- tres servicios de backend desplegados, cada uno con su base.

El Gateway y los servicios corren en AWS. Las bases son servicios administrados aparte: Neon y MongoDB Atlas. Por qué está dividido así está en el [ADR 0001](adr/0001-tres-servicios-por-dominio.md).

![Arquitectura del sistema](img/arquitectura-sistema.jpeg)

Este es el diagrama de la entrega intermedia. Abajo está el mismo recorrido en texto, para poder actualizarlo junto con el código.

| Componente | Repo | Stack | Puerto |
|---|---|---|---|
| App mobile | `udesa-x-mobile` | React Native, Expo | — |
| Backoffice | `backoffice-web` | React, Vite | — |
| API Gateway | `udesa-x` (`api-gateway/`) | Node, Express | 8088 |
| identity-service | `identity-service` | Java 17, Spring Boot, PostgreSQL | 8080 |
| post-service | `post-service` | TypeScript, NestJS, MongoDB | 3000 |
| social-service | `social-service` | Python, FastAPI, PostgreSQL | 8000 |

Además, `notification-service` ya recibe y guarda eventos sin duplicar `eventId`, manda el push de
nuevo seguidor y registra dispositivos FCM (#145). La API del centro se agrega en #146, sobre esa
misma recepción y colección ([spec #47](specs/47-centro-de-notificaciones.md)). El despliegue de
notification-service queda fuera de #47; todavía no está en el recorrido desplegado de abajo.

## Cómo llega un request

Todo entra por un solo dominio: `https://tds-group-2.tds-linar.udesa.edu.ar`.

```mermaid
flowchart LR
    U[App mobile / navegador] --> R53[Route 53<br/>tds-group-2.tds-linar.udesa.edu.ar]
    R53 --> CF[CloudFront]
    CF -- "resto de las rutas" --> S3F[(S3<br/>tds-group-2-frontend<br/>backoffice)]
    CF -- "/api/*" --> ALB[ALB compartido]
    subgraph EKS ["Cluster EKS compartido · namespace tds-group-2"]
        ING[Ingress<br/>/api] --> GW[api-gateway :8088]
        GW -- "/api/identity" --> ID[identity-service :8080]
        GW -- "/api/posts y /api/profiles" --> PO[post-service :3000]
        GW -- "/api/social" --> SO[social-service :8000]
    end
    ALB --> ING
    ID --> PGI[(PostgreSQL<br/>Neon)]
    SO --> PGS[(PostgreSQL<br/>Neon)]
    PO --> MDB[(MongoDB<br/>Atlas)]
    ID --> S3A[(S3<br/>tds-group-2-assets)]
    ID -.-> SMTP[Gmail SMTP<br/>mails de verificación y reset]
    PO --> S3A
```

1. El dominio resuelve en Route 53 a una distribución de CloudFront.
2. CloudFront sirve el backoffice desde el bucket `tds-group-2-frontend`. Lo que empieza con `/api/` lo manda sin caché al ALB.
3. El ALB es compartido con los otros grupos de la materia. Nuestro Ingress (`k8s/ingress.yaml`) solo publica `/api`, y lo manda al Service del Gateway.
4. El Gateway valida el token y la sesión, y reenvía al servicio que corresponde según el prefijo ([ADR 0003](adr/0003-gateway-unica-entrada-y-sesion-en-cada-request.md)).

La app mobile usa una sola URL base, la del Gateway (`EXPO_PUBLIC_GATEWAY_URL`). En el entorno desplegado ningún cliente llama directo a los servicios.

Cada pieza de la entrada cumple un rol distinto:

| Pieza | Rol |
|---|---|
| CloudFront | CDN del backoffice: cachea sus archivos de S3. Para `/api/*` funciona como reverse proxy hacia el ALB, sin caché |
| ALB | Balanceador de capa 7: termina HTTPS y decide por host y path. Lo comparten todos los grupos |
| Ingress | Las reglas del grupo dentro del ALB: solo `/api`, hacia el Service del Gateway |
| API Gateway | Ruteo por prefijo, autenticación y autorización, rate limiting, CORS y timeouts ([ADR 0003](adr/0003-gateway-unica-entrada-y-sesion-en-cada-request.md)) |
| Services de Kubernetes | Un nombre DNS estable para cada servicio, que reparte entre sus pods |

## Llamadas entre servicios

Dentro del cluster, los servicios se llaman por HTTP con el nombre del Service (por ejemplo `http://identity-service:8080`). Usan rutas `/internal` con API key, salvo dos llamadas de post a social que reenvían el token del usuario ([ADR 0004](adr/0004-llamadas-internas-por-http-con-api-key.md)).

| Quién llama | A quién | Para qué |
|---|---|---|
| Gateway | identity | Estado de la sesión en cada request autenticado |
| post, social | identity | Validar el token del usuario, privacidad de una cuenta, perfiles de autores |
| post | social | Qué autores puede ver el usuario en su feed (`/internal/feed-authors`) y la relación con un perfil (`/profiles/{id}/social`) |
| identity | social | Los bloqueados de un usuario (para la búsqueda), aceptar los follows pendientes cuando una cuenta pasa a pública, la baja de cuenta y la cantidad de seguidores para el detalle del backoffice ([#53](specs/53-buscador-de-usuarios.md)) |
| identity | post | La baja de cuenta ([ADR 0005](adr/0005-baja-de-cuenta-con-reconciliacion.md)) y la cantidad de posts para el detalle del backoffice ([#53](specs/53-buscador-de-usuarios.md)) |

## Qué es compartido y qué es del grupo

| Compartido con la materia | Propio del grupo `tds-group-2` |
|---|---|
| Cuenta de AWS y región `us-east-2` | Namespace `tds-group-2`, con su quota (`k8s/namespace.yaml`) |
| Cluster EKS | Deployments, Services, ConfigMaps y Secrets de cada servicio |
| ALB, compartido entre grupos mediante `group.name: tds-shared` | Ingress `tds-group-2-ingress` |
| Zona DNS `tds-linar.udesa.edu.ar` y certificado | Registro `tds-group-2` en Route 53 y la distribución de CloudFront |
| Permissions boundary `tds-group-boundary` (tope de permisos de IAM) | Repos de ECR `tds-group-2/<servicio>` |
| | Buckets `tds-group-2-frontend` (backoffice) y `tds-group-2-assets` (imágenes) |
| | Role de IAM de GitHub Actions (OIDC) y role de S3 con su ServiceAccount (IRSA, [ADR 0006](adr/0006-media-en-s3-con-irsa.md)) |

Las bases (PostgreSQL en Neon y MongoDB Atlas) son servicios administrados, fuera del cluster. Si una base filtra por IP, tiene que aceptar la IP de salida del cluster: la del NAT Gateway de AWS, que no tiene nada que ver con nuestro API Gateway. Los mails de verificación y de recuperación de contraseña de identity salen por Gmail SMTP.

Fuentes: [#218](https://github.com/tds-gx-2s2026/udesa-x/issues/218) (infraestructura AWS del grupo), `k8s/` y los workflows de deploy de cada repo.

## Cómo se despliega

Cada servicio y el backoffice tienen su workflow de deploy, que corre en cada push a `main`. Las decisiones de Continuous Deployment están en revisión en el PR [#223](https://github.com/tds-gx-2s2026/udesa-x/pull/223).

GitHub Actions entra a AWS por OIDC: en cada corrida, GitHub le pasa a AWS un token temporal y AWS le da permisos de un role. No hay access keys fijas guardadas en GitHub.

```mermaid
flowchart LR
    P[push a main] --> GA[GitHub Actions]
    GA --> OIDC[Asume el role de AWS<br/>por OIDC]
    OIDC --> B[Build de la imagen<br/>con tag = SHA]
    B --> ECR[(ECR<br/>tds-group-2/servicio)]
    ECR --> K[kubectl apply<br/>ConfigMap, Secret,<br/>Deployment, Service]
    K --> RS[Espera el rollout]
```

- Servicios (identity, post, social y el Gateway): la imagen se etiqueta con el SHA del commit. El Secret se completa desde los GitHub Secrets en el momento del deploy, a partir de `k8s/secret.template.yaml`. Cada Deployment tiene 1 réplica y estrategia `Recreate`: baja el pod viejo antes de levantar el nuevo.
- Rollback: se corre el workflow a mano (`workflow_dispatch`) con el SHA anterior.
- Backoffice: corre los tests y hace el build con la URL pública del Gateway. Después sube `dist/` al bucket `tds-group-2-frontend`, invalida la caché de CloudFront y verifica la URL pública.
- App mobile: no tiene deploy automático.

## Atributos de calidad

| Atributo | Cómo lo cubrimos | Qué falta o qué cuesta |
|---|---|---|
| Seguridad | Una sola entrada pública. El Gateway valida token, sesión y rol, y si no puede verificar rechaza el request (503). Cada servicio vuelve a validar. Las rutas internas no se publican y piden credencial: API key, o el token del usuario en la que depende de quién mira. Ni el pipeline ni los pods tienen access keys de AWS (OIDC e IRSA) | El Gateway tiene la clave de firma del JWT ([ADR 0003](adr/0003-gateway-unica-entrada-y-sesion-en-cada-request.md)) |
| Disponibilidad | Cada Deployment tiene probes: Kubernetes reinicia un pod que no responde y no le manda tráfico hasta que está listo | Una réplica por servicio con estrategia `Recreate`: en cada deploy el servicio no responde hasta que el pod nuevo está listo. Si identity se cae, no anda nada que requiera sesión |
| Performance | El feed se pagina por cursor y pide los perfiles de una página en un solo request. Hay un benchmark del feed ([#190](https://github.com/tds-gx-2s2026/post-service/blob/main/benchmarks/results/issue-190-mongodb-8.0.29-macos-arm64.md)) | |
| Protección ante abuso | Rate limiting por IP en el Gateway, y como máximo 50 solicitudes de follow por hora en social | El límite del Gateway vive en memoria: alcanza con un solo pod, no con varios |
| Testeabilidad | Cada repo corta el CI si la cobertura unitaria baja del 85%. Los tests de integración corren contra PostgreSQL y MongoDB reales en contenedores | |
| Observabilidad | Healthchecks y logs de cada pod | Faltan métricas y trazas |
