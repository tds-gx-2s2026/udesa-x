# #287 — Alineación con la Clase 9 de Observabilidad

Revisión: 10/11/2026. Fuente local leída completa: `consigna/[Clase 9] Taller de Desarrollo de Software - Observabilidad.pdf` (25 páginas), y código de [la demo oficial](https://github.com/tds-udesa/clase-observabilidad).

La clase agrega contexto a #268; no convierte la demo de un servicio Express 4 en arquitectura obligatoria para todo UdeSA-X.

| Fuente | Qué enseña o exige | Aplicación a UdeSA-X |
| --- | --- | --- |
| Slides 9–11 | Cardinalidad y logs JSON con campos de correlación | Rutas plantilla, nunca IDs en métricas. Pino para stdout más exportación OTLP. Campos timestamp, level, service, route, method, status, duration_ms, msg, request_id, trace_id y span_id |
| Slide 14 y `src/observability/otel.ts` | OTel y auto-instrumentación para HTTP/DB; spans manuales para pasos propios | Se usa `NodeSDK`. Gateway mantiene spans explícitos para controlar PII/contexto y evitar duplicación en el proxy. #288/#289 deben evaluar primero auto-instrumentación HTTP/DB de NestJS, Spring y FastAPI |
| Slide 15 y README de demo | Collector opcional; la demo también exporta directo | Se mantiene la decisión acordada de no agregar Collector en este primer corte |
| Slide 16 | Victoria es un ejemplo; Grafana Cloud o Loki/Prometheus/Tempo también sirven | Se mantiene el stack Cloud ya creado. No hace falta desplegar los tres Victoria dentro de la cuota de EKS |
| Slide 17 | 100% en test; muestra más errores en producción; retención por señal y PII filtrada | Fran aprobó 100% para validar el primer corte. Retención efectiva pendiente del plan. Antes de reducir sampling, resolver cómo conservar errores; head sampling al 10% no alcanza |
| Slide 18 | Diagnóstico de pods con get/describe/logs/events | Pino deja logs JSON en stdout. Usar siempre `-n tds-group-2`. No exponer datos sensibles al guardar evidencia |
| Slide 25, punto 1 | Las tres señales de todos los servicios desplegados, dashboard de requests/errores/latencia, enlace log → trace | #287 es solo Gateway; #288/#289 agregan los demás servicios y #290 valida dashboard y recorrido en EKS. Incluir nuevos servicios si se despliegan; no declarar el TP terminado con Gateway solo |
| Slides 20–25 | Observabilidad de IA: Langfuse, tokens/costo y preferentemente un score; acceso del tutor a ambos | Registrar como entrega del frente de IA, aparte del Gateway. No se crea cuenta ni se implementa Langfuse en este PR |

## Cambios de código de esta revisión

- Pino con convenciones JSON de la demo; campos de request seleccionados explícitamente y redacción defensiva de objetos/credenciales. Stdout asíncrono con buffer acotado y sin caída de la API por error del destino.
- `NodeSDK` como composición de los exportadores/procesadores de las tres señales. Se conservan colas, timeouts y pruebas de privacidad/correlación.
- Traces al 100% por defecto y en el manifiesto del Gateway para la validación inicial acordada; el exportador sigue deshabilitado hasta configurar la ingesta.
- Se conserva el endpoint OTLP de Grafana Cloud: no se sustituye por URLs locales de Victoria ni se copian credenciales de la demo.

## Decisiones y validación pendientes

- Configurar ingesta de Cloud y acceso Viewer del tutor; registrar retención/volumen real.
- Completar instrumentación y validación de todos los servicios en EKS y el dashboard de #290.
- Validar las tres señales, log → trace y errores con 100% de muestreo. Antes de usar muestreo reducido, resolver conservación de errores y correlación entre servicios.
- Langfuse y observabilidad de IA tienen que cumplirse para la entrega final, aunque no sean implementación de #287.
- No copiar a producción login anónimo, credenciales de ejemplo, bodies, prompts o stacks de error que puedan exponer datos sensibles.
