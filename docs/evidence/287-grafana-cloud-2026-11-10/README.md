# #287 — Exportación a Grafana Cloud, 10/11/2026

Se ejecutó el Gateway compilado del commit `7fe45132510c8996319695679782ffeebb151f17` en un servidor local efímero y se exportó a Grafana Cloud por OTLP HTTP/protobuf. Se usó el stack creado por Fran y la credencial autorizada, sin guardarla en archivos de este repositorio ni imprimirla.

## Resultado

- Dos requests sintéticos: `/api/posts/feed` y una ruta desconocida de validación.
- `deployment.environment.name=validation`, servicio `api-gateway` y versión igual al SHA probado.
- Exportadores reales de logs, métricas y trazas: resultado `code=0` (éxito) para las tres señales. Resultado sin credenciales: [result.json](result.json).
- Endpoint y autorización cargados en los GitHub Secrets `GRAFANA_OTLP_ENDPOINT` y `GRAFANA_OTLP_AUTHORIZATION`. Su presencia se verificó por nombre, sin consultar sus valores.

## Alcance y límites

Esta prueba demuestra aceptación por el endpoint OTLP de Cloud desde un Gateway local. Los handlers upstream y autenticación del smoke fueron sustitutos sintéticos; no hubo usuarios, posts ni operaciones de negocio reales. La correlación con llamadas HTTP a Identity simulada y con el proxy del Gateway se cubre por las pruebas automatizadas del PR. No se ejecutó aquí el servicio Identity completo.

No acredita que el Gateway desplegado en EKS envíe datos, que haya instrumentación en los otros servicios, que exista dashboard, que log → trace esté configurado en la interfaz, ni que el tutor tenga acceso. No se usaron credenciales de lectura para consultar las señales desde Grafana. No se cambió `OTEL_ENABLED` del entorno productivo ni se ejecutó un deploy.

## Siguiente paso

Revisión por otro integrante y merge del PR #292; después, activación y despliegue coordinados, validación desde EKS e inspección de señales en Grafana. #287 y #268 siguen abiertos hasta completar sus criterios.
