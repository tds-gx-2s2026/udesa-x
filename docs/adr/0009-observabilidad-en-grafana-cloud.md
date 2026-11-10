# ADR 0009: observabilidad en Grafana Cloud con exportación OTLP directa

Fecha: 10/11/2026. Decisiones base aceptadas por Fran: Grafana Cloud, sin Collector para el primer corte, muestreo de trazas del 10% y retención del plan disponible. Implementación incremental en revisión; no desplegada ni conectada a Cloud.

El número 0008 está reservado por el ADR de mensajes directos del PR #274.

## Contexto

#268 requiere métricas, logs y trazas de Gateway, Identity, Post, Social y Notification. La cuota compartida de `tds-group-2` es limitada. Todavía no existe un stack de Grafana Cloud del equipo.

El API Gateway consulta Identity en cada request protegido y luego hace proxy. El primer corte (#287) debe correlacionar esas tres operaciones y preservar la respuesta de negocio ante fallos de telemetría. #288/#289 agregan los otros servicios; #290 valida el dashboard y el recorrido en EKS.

## Decisión

- Enviar las tres señales por OTLP HTTP/protobuf directo al endpoint HTTPS de Grafana Cloud. No agregar Collector, backend de almacenamiento ni nuevos pods al cluster en este corte.
- SDKs oficiales de OpenTelemetry con versiones compatibles fijadas en el lockfile. Instrumentación explícita: no capturar automáticamente URLs, queries, headers, bodies, errores o atributos de base potencialmente sensibles.
- Recursos: `service.name`, `service.version` (SHA desplegado) y `deployment.environment.name`.
- Traces: sampler parent-based, raíz al 10%. El Gateway público inicia un contexto propio; no confía en traceparent/tracestate/baggage ni request IDs externos. El resto de los servicios debe continuar el contexto generado por el Gateway.
- Cada request de producto tiene un span SERVER; la consulta a Identity y el proxy generan spans CLIENT, con el mismo trace ID. No cambia la validación de sesión ni se cachea autenticación.
- El Gateway genera UUIDs de request, devuelve `X-Request-Id` y propaga ese ID al servicio proxied. No es un atributo de métricas.
- Métricas: contador `http.server.requests` e histograma `http.server.request.duration` en segundos, con método acotado, ruta plantilla declarada en la allowlist y status. Las rutas desconocidas usan `unmatched`. Probes `/api/health` excluidas para evitar volumen constante de healthchecks.
- Logs: registro JSON de finalización con `timestamp`, `level`, `service`, `route`, `status`, `duration_ms`, `msg`, `request_id`, `trace_id`, `span_id` y `trace_sampled`. Se exporta por el SDK de logs a OTLP. No se agrega un segundo transporte stdout de estos registros para evitar duplicación.
- No registrar usuario, email, IP, handle, token, cookie, credenciales, body, query ni URL completa. No exportar texto de excepciones. Fallos de transporte se representan como status de span, sin mensaje original.
- Colas de spans/logs limitadas a 512 elementos por señal, lotes de 64, exportación cada segundo; exporter con concurrencia 1 y timeout de 3 segundos. Métricas cada 60 segundos, timeout de 3 segundos. Se permite perder telemetría al saturar las colas: nunca bloquear requests para esperar exportación.
- Los logs se conservan aunque su trace no haya sido muestreado; `trace_sampled=false` indica que ese trace puede no existir en Tempo. Para validar log → trace, usar un registro muestreado.
- Retención: la del plan contratado/disponible, pendiente de registrar al crear el stack. No se afirma una cantidad de días sin consultar la cuenta. Revisar volumen/ingesta en el portal antes de activar todos los servicios.
- Telemetría deshabilitada por defecto. Habilitarla requiere endpoint y autorización válidos; nunca guardar credenciales reales en Git. Las credenciales quedan en GitHub Secrets y el Secret del Gateway renderizado por su workflow.
- Apagado: cerrar servidor, drenar SDKs y limitar el proceso a 5 segundos ante SIGTERM.

## Alternativas descartadas para el primer corte

- Stack Grafana/Loki/Tempo/Prometheus propio: requiere capacidad, almacenamiento y operación adicionales dentro de una cuota reducida.
- Collector en EKS: simplifica procesamiento central, pero consume recursos y agrega un componente operativo. Se puede reconsiderar con volumen medido y capacidad disponible.
- Auto-instrumentación sin revisión: podría exportar datos que el contrato de PII excluye.
- Exportar sin límites o esperar al destino en cada request: acopla disponibilidad/latencia del negocio al proveedor de telemetría.

## Consecuencias y límites

Los SDKs de los demás servicios deben aplicar la misma política de propagación y datos sensibles. Sin un Collector, cada servicio administra exportación y credenciales. El muestreo del 10% no garantiza conservar trazas de todos los errores; si el tutor requiere esa garantía, revisar sampling y costo antes de cambiarlo.

Este primer corte no cumple #268 completo. Quedan stack y credenciales, acceso del tutor como Viewer, instrumentación de servicios/DB, dashboard, revisión del volumen real, retención efectiva y evidencia en EKS. #287 tampoco debe cerrarse hasta comprobar las tres señales en Grafana Cloud.

## Fuentes

- [Grafana: endpoint OTLP de Cloud](https://grafana.com/docs/grafana-cloud/send-data/otlp/send-data-otlp/).
- [OpenTelemetry JavaScript](https://opentelemetry.io/docs/languages/js/instrumentation/).
- #268, #287–#290 y cuota del namespace en `k8s/namespace.yaml`.
