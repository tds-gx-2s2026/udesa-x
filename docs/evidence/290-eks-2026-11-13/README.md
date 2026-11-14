# #290 — Dashboard, log → trace y validación en EKS, 13/11/2026

Validación en EKS de los cinco servicios desplegados con `OTEL_ENABLED=true` (Gateway `7c9db17`, Identity `abe4d53`, Post `0df600f`, Social `c43f293`, Notification `bac1fb6`). Spec: [290-dashboard-y-validacion-eks.md](../../specs/290-dashboard-y-validacion-eks.md). Horarios en UTC; las capturas muestran hora de Argentina (UTC-3).

## Dashboard

- Fuente versionada: [`docs/observabilidad/dashboard-servicios.json`](../../observabilidad/dashboard-servicios.json), importada en Grafana como «UdeSA-X · Servicios» (uid `udesa-x-servicios`).
- Link público de solo lectura (sin login, sin variables, solo métricas): https://dreamypepper2579.grafana.net/public-dashboards/5b62586f7dc54cbdb2a0642c795f10d7
- Importado con `POST /api/dashboards/db` (versión 7 en Grafana). Lo guardado coincide con el archivo del repo salvo `id` y `version`: mismo SHA-256 del JSON con claves ordenadas (`44023465…`), comparado contra `GET /api/dashboards/uid/udesa-x-servicios`.
- Verificado sin sesión: la página responde 200, sirve la versión 7 y los diez paneles devuelven datos por `/api/public/dashboards/<token>/panels/<id>/query`. Captura: [08-dashboard-publico-sin-sesion.jpg](08-dashboard-publico-sin-sesion.jpg).
- Paneles: requests por intervalo y en el rango por servicio; 5xx por servicio y status; 4xx del Gateway por status; % de 5xx; latencia p95 y p50; tabla por ruta; eventos de negocio (posts, respuestas, retweets, likes, follows y registros). Capturas: [04](04-dashboard-trafico-errores.jpg), [05](05-dashboard-errores-4xx-5xx.jpg), [06](06-dashboard-latencia-negocio.jpg), [07](07-dashboard-negocio.jpg).
- Tabla por ruta: una fila por servicio, método y ruta plantilla con requests, 4xx, 5xx y p95 del rango, para ubicar el endpoint y no solo el servicio. En las últimas 6 horas lo más lento fue registrarse y loguearse (Identity `POST /auth/register` p95 9,75 s con 1 request; `POST /auth/login` 4,63 s con 3), y los 9 errores 5xx están en `GET /api/notifications/unread-count` del Gateway. El p95 se interpola dentro de los buckets del histograma, así que con tan pocos requests es aproximado. Capturas desde el link público: [09, por p95](09-dashboard-rutas-p95.jpg) y [10, por 5xx](10-dashboard-rutas-5xx.jpg).

Los totales se contrastaron con el valor de los contadores de servicios reiniciados ese día (identity 192, post 15, social 5): coinciden exactamente en el rango y en la suma de intervalos de 5 y 30 minutos. Ver [cómo se cuenta](../../observabilidad-grafana-cloud.md#dashboard-290).

## Casos de tráfico

| Caso | Cómo se generó | Resultado |
|---|---|---|
| 200, 401, 403, 404 | Smoke de udesa-x: runs 43436526037, 43438146385 y 43447495116 (éxito) | En el dashboard: 401 = 13, 403 = 3; posts creados y borrados por el smoke en la fila de negocio |
| 404 y 429 | ~480 `GET /api/no-existe` desde una IP entre 15:01 y 15:03 | 404 = 491; 429 = 3 a las 15:03:47 con `{"error":"Too many requests, please try again later"}` y `RateLimit: r=0` (request `e8335c34-504b-4937-b0ef-72b64861962d`) |
| 5xx | Dos reinicios controlados de notification (runs 43447830653 y 43447945747) mientras se pedía `GET /api/notifications/unread-count` cada 3 s | 9 respuestas 502 del Gateway entre 14:58:27 y 14:59:19; el panel de 5xx muestra `api-gateway 502 = 9` |
| Timeout | Gateway local con un upstream que acepta la conexión y no responde (`upstreamTimeoutMs=150`) | Ver «Timeout» abajo: el Gateway corta la conexión y registra 499 |

El rate limit lleva un contador por IP: un cliente con IPv4 e IPv6 tiene dos contadores de 300 requests.

## Log → trace

1. Explore → Loki: `{service_name="api-gateway"} | json | level="error"` muestra los nueve 502. [01-log-error-502.jpg](01-log-error-502.jpg)
2. El campo derivado `trace_id` del datasource abre el trace en Tempo al lado del log. [02-log-a-trace.jpg](02-log-a-trace.jpg)
3. Trace `209c9cc135423666f3d277ccc099480c`: SERVER del Gateway con error 502, CLIENT de sesión a Identity (200, con sus dos spans de PostgreSQL) y CLIENT del proxy en error. Notification no aparece porque estaba reiniciándose. [03-trace-spans.jpg](03-trace-spans.jpg)

Correlación entre servicios con requests exitosos: `25090f2dad3510c6ed9e54cbe81a4151` (Gateway → Post → Social) y `4f091ea3a378642253e4817f4f01797f` (Gateway → Notification → Identity), registrados en #288 y #289.

## Diagnóstico de pods

El mismo 502 visto desde el cluster, con los comandos de la clase (`get`, `describe`, `events`, `logs`). Con el usuario IAM del grupo funcionan en `tds-group-2`; `top`, `exec` y `port-forward` están denegados. Corrido el 13/11 a las 15:42 UTC.

1. `kubectl -n tds-group-2 get pods`: los cinco pods `Running` y listos, sin reinicios, cada uno con la imagen del SHA validado. Notification arrancó a las 14:59:12, apenas después de los 502.

   | Pod | Listo | Reinicios | Inicio (UTC) | Imagen |
   |---|---|---|---|---|
   | `api-gateway-6d7d5868d4-pjnnm` | sí | 0 | 11/11 18:43:08 | `api-gateway:7c9db17` |
   | `identity-service-567f588f5-95cqt` | sí | 0 | 13/11 13:53:45 | `identity-service:abe4d53` |
   | `notification-service-847c988dbf-fl6qb` | sí | 0 | 13/11 14:59:12 | `notification-service:bac1fb6` |
   | `post-service-c569ccd84-tlhfh` | sí | 0 | 13/11 13:44:48 | `post-service:0df600f` |
   | `social-service-6479cc767b-7558b` | sí | 0 | 13/11 13:43:11 | `social-service:c43f293` |

2. `kubectl -n tds-group-2 get events --sort-by=.lastTimestamp`: los dos reinicios controlados de notification, en el mismo minuto que los 502. Los eventos duran alrededor de una hora en el cluster; quedan copiados acá.

   ```text
   14:58:27  Killing    notification-service-847c988dbf-rjhvp
   14:58:29  Scheduled  notification-service-7fff5f6d95-hdvmr
   14:58:31  Started    notification-service-7fff5f6d95-hdvmr
   14:59:11  Killing    notification-service-7fff5f6d95-hdvmr
   14:59:12  Scheduled  notification-service-847c988dbf-fl6qb
   14:59:13  Started    notification-service-847c988dbf-fl6qb
   ```

3. `kubectl -n tds-group-2 describe pod notification-service-847c988dbf-fl6qb`: `Status: Running`, `Restart Count: 0`, requests 100m / 128Mi y limits 500m / 512Mi, liveness por TCP y readiness `GET /health`. Sus eventos van de `Scheduled` a `Started` sin errores ni reintentos de imagen.

4. `kubectl -n tds-group-2 logs deploy/api-gateway --since=1h | grep '"level":"error"'`: los nueve 502 en el stdout del Gateway, con el `trace_id` que se abre en Tempo:

   ```text
   {"level":"error","timestamp":"2026-11-13T14:58:27.953Z","service":"api-gateway","route":"/api/notifications/unread-count","method":"GET","status":502,"duration_ms":20,"request_id":"7031a21d-51b8-4d6f-b644-4db8f523fb2e","trace_id":"bba5262a6b471e8dbb1fc6d78e6f14bc","span_id":"389759c3965a3256","trace_sampled":true,"msg":"HTTP request completed"}
   ```

Recorrido: el dashboard marca 502 en una ruta del Gateway, los eventos muestran que notification se estaba reiniciando a esa hora y el log del pod da el `trace_id` para ver el request en Tempo.

## Revisión de datos sensibles

Período 13:40–15:10 UTC:

- Logs: 944 líneas de los cinco servicios. Campos: `timestamp`, `level`, `service`, `route`, `method`, `status`, `duration_ms`, `msg`, `request_id`, `trace_id`, `span_id`, `trace_sampled` y `logger`. Sin coincidencias de email, JWT, `Bearer`/`Basic`, IPv4/IPv6 ni contraseñas.
- Traces: 165 traces y 1014 spans. Recursos: `service.name`, `service.version`, `deployment.environment.name`. Atributos: método, ruta plantilla, status, sistema/nombre de base y colección u operación. Sin coincidencias de email, JWT, credenciales, IPs, UUIDs, ObjectIds ni sentencias SQL.

## Timeout

En EKS no se indujo: ninguna ruta tarda 30 s y no se cambió configuración productiva para provocarlo.

Reproducido en local con la telemetría en memoria del Gateway (`main` en `7c9db17`): `createApp` con `upstreamTimeoutMs: 150`, un upstream `createServer(() => {})` que acepta la conexión y nunca responde, y `GET /api/posts/feed` con autenticación omitida, corrido con `npx vitest run` desde un test temporal en `api-gateway/test/unit/`. Resultado:

```text
CLIENT error "socket hang up" after_ms 157
LOG {"level":"warn","service":"api-gateway","route":"/api/posts/feed","method":"GET","status":499,"duration_ms":156,"msg":"HTTP request completed","trace_sampled":true, ...}
SPAN Proxy upstream request status.code=0
SPAN GET /api/posts/feed status.code=0
```

- El cliente recibe `socket hang up` en vez del 502 `{"error":"Upstream service unavailable"}`.
- El log queda `level=warn`, `status=499`, y los dos spans sin error (`status.code=0`, UNSET).

Causa: el proxy recibe el mismo valor en `timeout` (socket entrante) y `proxyTimeout` (request al servicio). El timer del socket entrante vence primero y destruye la conexión del cliente; http-proxy trata el `ECONNRESET` resultante como cliente desconectado y no llama al manejador que responde 502. En EKS, detrás del ALB, el usuario vería un 502 del ALB y en Grafana un 499 sin error; en el dashboard ese caso cae en «Respuestas 4xx del Gateway» como 499. Corrección: [#297](https://github.com/tds-gx-2s2026/udesa-x/pull/297). El socket del cliente dura un segundo más que el del servicio, así vence primero el timeout del upstream y sale el 502. Su test de regresión en `api-gateway/test/unit/telemetry.test.ts` falla en `main` con `socket hang up` y pasa con el cambio.

## Límites

- Retención de 14 días al pasar a Free: los links a datos de esta fecha dejan de funcionar; por eso las capturas.
- El link público se probó con el stack en Trial. No está verificado que los dashboards compartidos externamente sigan disponibles en Free; si no lo están, el dashboard se muestra en clase desde una cuenta de la org.
- Messaging y ai-service no forman parte de este corte.
- Gateway: `npm run lint`, `npm run build` y `npx vitest run --coverage` en verde sobre esta rama (407 tests; cobertura 96,7 % statements, 95,1 % branches, 96,6 % functions, 98,2 % lines). Esta rama no cambia código.
