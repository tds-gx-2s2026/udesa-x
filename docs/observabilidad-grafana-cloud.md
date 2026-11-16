# Conectar el primer corte a Grafana Cloud (#287)

Estado (13/11/2026): Gateway, Identity, Post, Social y Notification exportan desde EKS con `OTEL_ENABLED=true`. Dashboard, log → trace y validación en EKS: [#290](#dashboard-290). Diseño: [ADR 0009](adr/0009-observabilidad-en-grafana-cloud.md).

## Lo que necesita aportar Fran

1. Stack creado: `https://dreamypepper2579.grafana.net`. Registrar el plan y su retención real. No hace falta crear otro stack.
2. Desde la configuración OpenTelemetry/OTLP del stack, obtener endpoint y autorización de ingesta de métricas, logs y traces. Usar una credencial limitada a escritura de esas señales en ese stack.
3. Guardar los valores en **Settings → Secrets and variables → Actions** del repo `udesa-x`:
   - Secret `GRAFANA_OTLP_ENDPOINT`: endpoint HTTPS base de OTLP que muestra Grafana, normalmente terminado en `/otlp`; sin `/v1/traces`, `/v1/metrics` ni `/v1/logs`.
   - Secret `GRAFANA_OTLP_AUTHORIZATION`: valor completo de Authorization, `Basic ...`. Si la guía presenta `OTEL_EXPORTER_OTLP_HEADERS`, extraer el valor de Authorization, sin el prefijo `Authorization=` y sin codificación de espacios. No pegarlo en chats, issues o PRs.
4. Cuando código/configuración estén revisados y los secrets cargados, establecer la variable Actions `OTEL_ENABLED=true`. Por defecto es `false`. Cambiar la variable no redespliega: hace falta una nueva ejecución autorizada del workflow de deploy.
5. Acceso del tutor: dashboard compartido con link público de solo lectura (#290). No se invita a nadie a la org: el plan Free admite 3 usuarios activos por mes y ya están ocupados. No compartir credenciales personales.

No hace falta compartir contraseñas, tokens de Grafana ni credenciales de AWS conmigo en el chat. Puedo preparar y probar código, contrato y manifiestos sin ellos; la recepción en Cloud necesita esos pasos.

## Variables de la aplicación

| Variable | Uso |
| --- | --- |
| `OTEL_ENABLED` | Solo `true` habilita SDKs; ausente/false no exporta |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Base HTTPS, sin credenciales ni query |
| `OTEL_EXPORTER_OTLP_AUTHORIZATION` | Authorization privado del exporter |
| `OTEL_TRACES_SAMPLER_ARG` | 1 durante la validación inicial aprobada; rango 0–1. Antes de reducirlo, resolver conservación de errores |
| `OTEL_DEPLOYMENT_ENVIRONMENT` | production en EKS, local en desarrollo |
| `APP_VERSION` | Label de versión del pod, poblado con SHA por deploy |

Pino escribe logs JSON en stdout y el SDK de Node envía las señales por OTLP, como en la demo. El muestreo inicial del 100% permite validar errores y log → trace sin perderlos por muestreo. Las tres rutas de señal se derivan del endpoint base. La política no registra PII y no captura headers/bodies/URLs. Para esta instrumentación no hace falta preload de Node ni auto-instrumentación global.

## Verificación local

En `api-gateway`: `npm ci`, `npm run lint`, `npm run build`, `npm run test:unit`, `npm run test:integration`.

Las pruebas nuevas verifican correlación real Gateway → Identity/proxy, ID externo reemplazado, autorización vigente, ausencia de datos sensibles, rutas plantilla, señales en memoria y exportación OTLP/protobuf de las tres señales a un receptor HTTP local aislado. El receptor HTTP se inyecta solo en el test: la configuración productiva exige HTTPS. También se prueba un destino que responde 503, sin modificar las respuestas de negocio.

El handshake del WebSocket de mensajes (`/api/ws/messages`, #135) se registra cuando responde el servicio y no cuando se cierra el túnel, que puede durar horas. Log, métrica y span llevan el status real: `101` si se abre el túnel, el del servicio si lo rechaza, `502` si está caído y `499` solo si el cliente se va antes de la respuesta. El `traceparent` y el `x-request-id` del Gateway llegan al servicio igual que en un request HTTP. Lo cubre `test/integration/websocket-telemetry.test.ts`.

## Verificación pendiente con Cloud/EKS

- Registrar stack/plan/retención y verificar que las credenciales tengan solo los permisos requeridos.
- Revisar el PR y coordinar despliegue con el equipo; no aplicar Namespace/Ingress.
- Confirmar en Explore las tres señales de `service.name=api-gateway` y el SHA desplegado.
- Tráfico sintético (éxito, 401, 403, 404, rate limit y 5xx) y revisión de datos sensibles: hecho en #290. El timeout se reprodujo en local y expuso un error del Gateway, corregido en [#297](https://github.com/tds-gx-2s2026/udesa-x/pull/297).
- Verificar un trace muestreado con span SERVER y los CLIENT de Identity/proxy. Al instrumentar los backends (#288/#289), debe continuar el mismo trace.
- Dashboard y log → trace: hecho en #290. Los enlaces Loki → Tempo ya vienen configurados en el datasource de logs del stack (campo derivado `trace_id`).
- Volumen y retención: el stack está en Trial y pasa a Free (14 días de retención). Conservar evidencia sin secretos antes de cerrar #287/#268.

## Dashboard (#290)

- Fuente: [`observabilidad/dashboard-servicios.json`](observabilidad/dashboard-servicios.json). Para actualizarlo: Grafana → Dashboards → New → Import → subir el archivo → Import (Overwrite). Si se edita en Grafana, exportar el JSON y reemplazar este archivo.
- Link público de solo lectura y evidencia: [validación del 13/11/2026](evidence/290-eks-2026-11-13/README.md). Los dashboards compartidos externamente no admiten variables: los paneles muestran los cinco servicios a la vez.
- Todas las consultas filtran `deployment_environment_name="production"`.
- Cómo se cuenta: las métricas llegan cada 60 s, son acumulativas y no traen el cero inicial. Con este tráfico, `increase()`/`rate()` pierden el primer valor de cada serie y lo que cae entre ventanas, así que cada panel suma el incremento minuto a minuto de cada serie: `(x - x offset 1m >= 0) or x * 1`, dentro de `sum_over_time(...[$__interval:1m])` o `[$__range:1m]`. Una serie nueva o reiniciada aporta su valor actual; una que deja de exportar (deploy de otro SHA) sigue contando dentro del lookback. Validado contra los contadores reales en la evidencia.
- Latencia: el mismo cálculo sobre los buckets del histograma, con `histogram_quantile`.
- Tabla por ruta: las mismas consultas sobre `$__range`, agrupadas por servicio, método y ruta plantilla, unidas con la transformación *Merge*. Con pocos requests el p95 de una ruta es aproximado: se interpola dentro del bucket.

## Reparto del trabajo

Fran inicia #287 (Gateway, contrato y conexión al stack). #288 (Post/Identity), #289 (Social/Notification) y #290 (dashboard/validación conjunta) continúan como frentes separados para repartir. Este documento no da por realizados esos trabajos.

## Referencia oficial

[Configurar el endpoint OTLP de Grafana Cloud](https://grafana.com/docs/grafana-cloud/send-data/otlp/send-data-otlp/). Usar los datos que muestre el stack real, sin inventar regiones, identificadores, límites ni retención.

Alineación con el material de la cátedra: [Clase 9](specs/287-alineacion-clase-9.md). El destino Cloud y la exportación sin Collector siguen expresamente permitidos por la clase.

Evidencia de aceptación de las tres señales por Cloud: [smoke local del 10/11/2026](evidence/287-grafana-cloud-2026-11-10/README.md). No sustituye la validación en EKS.
