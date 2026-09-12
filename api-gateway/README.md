# UdeSA-X API Gateway

Punto de entrada público y delgado para Identity, Post y Social. Vive dentro de `udesa-x` por recomendación del tutor, pero se construye, prueba y ejecuta como un componente independiente.

## Responsabilidades

- Exponer únicamente la allowlist de [rutas públicas](docs/public-routes.md).
- Reescribir los prefijos públicos antes de enviar la solicitud al servicio dueño.
- Preservar `Authorization`, `Content-Type`, `Accept` y el cuerpo de la solicitud.
- Descartar headers privilegiados provistos por el cliente (`X-Internal-Api-Key`, `X-Forwarded-*`, `X-Served-By`).
- Aplicar CORS configurable, rate limiting por IP y timeout de upstream.
- Responder `GET /health` sin depender de los backends.

El Gateway **no autoriza reglas de negocio**. Identity, Post y Social continúan autenticando y autorizando cada operación. La allowlist reduce la superficie publicada, pero no protege un backend que también sea accesible directamente.

## Desarrollo

```bash
cp .env.example .env
npm install
npm run dev
```

Validación:

```bash
npm run lint
npm run build
npm run test:coverage
docker build -t udesa-x-api-gateway .
```

Con los tres servicios ejecutándose localmente en sus puertos habituales, también puede iniciarse el Gateway mediante:

```bash
docker compose up --build
```

El compose usa `host.docker.internal` para alcanzar esos procesos sin acoplar sus repositorios ni sus bases de datos al Gateway.

## Configuración

| Variable | Default | Uso |
|---|---|---|
| `PORT` | `8088` | Puerto HTTP del Gateway. |
| `IDENTITY_SERVICE_URL` | `http://identity-service:8080` | Origen privado de Identity. |
| `POST_SERVICE_URL` | `http://post-service:3000` | Origen privado de Post. |
| `SOCIAL_SERVICE_URL` | `http://social-service:8000` | Origen privado de Social. |
| `CORS_ORIGINS` | vacío | Lista CSV de orígenes web permitidos. Las apps nativas no dependen de CORS. |
| `RATE_LIMIT_WINDOW_MS` | `900000` | Ventana del límite global. |
| `RATE_LIMIT_MAX` | `100` | Solicitudes máximas por IP y ventana. |
| `UPSTREAM_TIMEOUT_MS` | `5000` | Timeout de conexión/respuesta del backend. |

El despliegue cloud, las réplicas y un eventual load balancer quedan fuera de este bootstrap y se resolverán con el trabajo de deployment.
