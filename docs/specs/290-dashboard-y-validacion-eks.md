# #290 Dashboard, log → trace y validación en EKS

Estado: alcance acordado con Martín el 13/11/2026. Issue: [#290](https://github.com/tds-gx-2s2026/udesa-x/issues/290), hija de #268. Depende de #287, #288 y #289; #288 y #289 están cerrados y los cinco servicios exportan con `OTEL_ENABLED=true` desde el 13/11.

## Qué cambia

Se agrega un dashboard de Grafana versionado en este repo, compartido con un link público de solo lectura, y la evidencia de validación en EKS. No cambia código de servicios, instrumentación, manifiestos ni configuración productiva. Diseño de señales: [ADR 0009](../adr/0009-observabilidad-en-grafana-cloud.md).

## Base verificada (13/11/2026)

- Stack `dreamypepper2579.grafana.net` en Cloud Trial; después pasa a Free: 14 días de retención y 3 usuarios activos por mes. La org ya tiene 3 usuarios.
- Métricas por servicio (`job` = `service.name`): `http_server_requests_total` y `http_server_request_duration_seconds_{bucket,sum,count}` con `http_request_method`, `http_route` (plantilla), `http_response_status_code`, `service_version` y `deployment_environment_name`.
- El datasource de logs trae campos derivados `trace_id` → Tempo: log → trace funciona sin configurar nada. El Gateway escribe `level=error` con status ≥ 500.
- Gateway: rate limit de 300 requests cada 15 minutos por IP (excepto health y media); proxy con timeout de 30 s que debería responder 502 tanto por timeout como por upstream caído (el timeout no lo hace: ver [Hallazgo](#hallazgo-de-la-validación)); consulta de sesión a Identity con timeout de 2 s que responde 503.
- Una muestra de traces de los cinco servicios no tuvo emails, tokens, IPs, IDs ni sentencias de base en los atributos.

## Decisiones

1. Acceso del tutor: dashboard compartido externamente (link público, solo lectura). No se invita a nadie a la org. Log → trace se muestra en clase y queda en capturas.
2. El dashboard público no usa variables (no las soporta) ni paneles de logs: solo métricas agregadas.
3. Requests por intervalo, nunca contadores acumulados: cada panel suma el incremento minuto a minuto de cada serie, porque `rate()`/`increase()` pierden el primer valor de cada serie con este tráfico ([cómo se cuenta](../observabilidad-grafana-cloud.md#dashboard-290)). Todas las consultas filtran `deployment_environment_name="production"`.
4. Métricas de negocio derivadas de HTTP, sin código nuevo: posts (`POST /posts`), respuestas (`/posts/:id/replies`), retweets (`/posts/:id/retweet`), likes (`PUT /posts/:id/like`), follows (`POST /follows/{user_id}`) y registros (`POST /auth/register`), contando solo respuestas 2xx.
5. 5xx en EKS con un redeploy controlado de notification (Deployment `Recreate`): requests a `/api/notifications` durante el reinicio devuelven 502 desde el Gateway. Ese error es el que se usa para log → trace. Un redeploy del mismo SHA no reinicia el pod (no cambia la plantilla); se forzó cambiando `OTEL_ENABLED` a `false` y de vuelta a `true`, dos deploys.
6. Timeout: se reproduce en local con el Gateway apuntando a un upstream que no responde y un timeout bajo, más los tests del Gateway. En EKS no se induce (no hay ruta lenta y no se cambia configuración productiva para eso).
7. El JSON del dashboard vive en `docs/observabilidad/dashboard-servicios.json` y se importa a Grafana desde ahí. La evidencia va en `docs/evidence/290-eks-2026-11-13/` con capturas, porque los datos se borran a los 14 días.

## Alcance

- Dashboard con una fila por señal para los cinco servicios desplegados (Gateway, Identity, Post, Social, Notification):
  - requests por intervalo por servicio;
  - errores: 5xx por servicio y 4xx del Gateway por status (401, 403, 404, 429);
  - latencia p50 y p95 por servicio;
  - tabla por servicio, método y ruta plantilla con requests, 4xx, 5xx y p95 del rango, para ubicar el endpoint;
  - fila de negocio con los eventos de la decisión 4.
- Tráfico de validación: smoke (200, 401, 403, 404), 429 superando el rate limit desde una IP, 502 por el redeploy de notification y timeout local.
- Revisión de logs y traces del período validado buscando emails, tokens, IPs y credenciales.
- Link público, evidencia en el repo y resumen en la issue.

Fuera de alcance: messaging y ai-service, instrumentación o métricas nuevas, invitar al tutor, alertas, cambios de muestreo, distinguir timeout de upstream caído en la telemetría, Collector.

## Criterios de aceptación

- El dashboard importado muestra requests, errores y latencia de los cinco servicios, por intervalo y solo de producción, y se ve con datos por el link público sin iniciar sesión.
- El JSON versionado es el mismo que está importado y no contiene credenciales ni variables.
- Hay evidencia (consulta y captura) de requests exitosos, 401, 403, 404, 429 y 5xx en EKS, y de timeout en local con los tests del Gateway en verde.
- Desde un log `level=error` del Gateway en EKS se abre su trace en Tempo, y el trace muestra los servicios que el request atravesó.
- La revisión de logs y traces del período validado no encuentra PII ni credenciales; si encuentra algo, se reporta y se corrige en el servicio que corresponda antes de cerrar.
- `docs/README.md` y `docs/observabilidad-grafana-cloud.md` apuntan al dashboard y a la evidencia.

## Hallazgo de la validación

El timeout local mostró que el Gateway corta la conexión del cliente y registra 499 (`warn`, spans sin error) en vez de responder 502: `timeout` y `proxyTimeout` del proxy usan el mismo valor y vence primero el del socket entrante. Queda fuera de este cambio (no toca código): se corrige con su test de regresión en [#297](https://github.com/tds-gx-2s2026/udesa-x/pull/297). Detalle en la [evidencia](../evidence/290-eks-2026-11-13/README.md#timeout).

## Riesgos y reversión

- El 429 bloquea por hasta 15 minutos la IP desde la que se genera, incluida la app local que use esa IP.
- El redeploy de notification deja ese servicio sin responder durante el reinicio (segundos); las demás funciones siguen.
- Reversión: borrar el dashboard y su link público en Grafana; los archivos del repo no afectan a ningún servicio.

## Validación

- `jq` valida el JSON; una consulta de cada panel devuelve datos en Grafana; el link público abre en una ventana sin sesión.
- Consultas Loki/Tempo/Prometheus guardadas en la evidencia para repetir cada caso.
- Gateway local: `npm run test:unit` y `npm run test:integration` en `api-gateway`, y la corrida de timeout con su log JSON.
