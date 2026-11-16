# Gateway: recepción de tres señales desde EKS

Validado el 11/11/2026, 17:44–17:46 UTC, mediante el Gateway público y la sesión de Grafana del usuario.

- Actions variable `OTEL_ENABLED=true`.
- Deploy exitoso: https://github.com/tds-gx-2s2026/udesa-x/actions/runs/43070653761
- SHA: `76a649e7c1c166ba70c72608b1f6b0120d449890`.
- Rollout EKS y health público verificados por el workflow. No se modificaron Namespace ni Ingress.
- Stack: https://dreamypepper2579.grafana.net

## Tráfico y recepción observada

Requests GET sin credenciales ni datos personales:

| Hora UTC | Ruta | HTTP | request_id |
|---|---|---|---|
| 17:44:43 | /api/health | 200 | no aplica: health excluido |
| 17:44:44 | /api/posts | 404 | 8727d902-194f-4019-a699-f415052c2e69 |
| 17:44:44 | /api/observability-validation | 404 | 8381160c-9727-41c9-b1fa-6981bcbf80b8 |

La ruta `/api/posts` no coincide con una ruta GET de la allowlist: esta prueba no valida un listado de posts.

**Logs, datasource `grafanacloud-logs`:** consulta `{service_name="api-gateway"}` mostró las dos líneas correspondientes, entorno `production`, status 404, route `unmatched`, duración, request_id, trace_id y span_id. Los IDs devueltos por HTTP coinciden con los logs.

**Métricas, datasource `grafanacloud-prom`:** `http_server_requests_total{service_name="api-gateway"}` mostró una serie instantánea con valor 2, `deployment_environment_name="production"`, `http_request_method="GET"`, `http_response_status_code="404"`, `http_route="unmatched"` y `service_version` igual al SHA desplegado. El gráfico todavía decía No data por la cantidad inicial de muestras; el resultado instantáneo sí contenía la serie.

**Trazas, datasource `grafanacloud-traces`:** búsqueda por Trace ID `83416c104f7413915304bf3e80842139` devolvió `api-gateway GET unmatched`, HTTP 404, inicio 17:44:45.057 UTC, duración 1.62 ms, un servicio y un span. Es el mismo trace_id del log del request `8381160c-9727-41c9-b1fa-6981bcbf80b8`.

## Alcance y pendientes

Esto verifica recepción real de logs, métricas y trazas del Gateway de EKS y correlación HTTP → log → trace para el caso 404. No valida todavía un request autenticado con spans cliente de Identity y proxy, histogramas de latencia, todos los códigos de error, caída del destino en EKS, instrumentación de otros servicios, dashboard, acceso del tutor, plan o retención. No cierra por sí solo #287 ni #268.

La sesión AWS local estaba vencida; la verificación del rollout se obtuvo del workflow con OIDC y la de recepción desde Grafana. No se copiaron secretos a esta evidencia.

## Smoke autenticado adicional

La suite desplegada pasó el 11/11/2026: https://github.com/tds-gx-2s2026/udesa-x/actions/runs/43091847135 . Ejecuta login, consulta protegida, control de roles, creación/lectura/eliminación de un post de prueba, perfil compuesto, media y revocación de sesión. Esto comprueba el flujo funcional contra EKS; no sustituye inspeccionar la jerarquía de spans en Tempo.

## Correlación autenticada verificada en Tempo

Inspección directa desde Explore con la sesión del stack el 11/11/2026:

- Trace ID: `203e2416462e3aa24b56b25a24f01853`.
- Inicio: 16:57:21.718 Argentina (19:57:21.718 UTC).
- Ruta: `GET /api/profiles/:id`, respuesta **200**.
- Span raíz Gateway: **109.15 ms**.
- Span hijo `POST /internal/auth/session-state`: **5.85 ms**.
- Span hijo `Proxy upstream request`: **100.42 ms**.
- Tempo muestra **3 spans, 1 servicio**. Los spans cliente pertenecen al Gateway; esto no afirma que los backends tengan spans internos instrumentados.

Se verificó el árbol compartido de los tres spans en una misma traza real de EKS, completando la comprobación desplegada de correlación de #287.

## Plan observado

El stack muestra Trial (13 días restantes). El aviso de prueba indica paso automático al plan Free el 24 de noviembre si no se contrata Pro. La página de uso muestra costo actual, plan y excedentes en $0.00, pero aún no ofrece datos de consumo por producto. Otra sección muestra una fecha distinta de plan (11 de diciembre); se conserva esta discrepancia y no se infiere una fecha de facturación definitiva. Retención efectiva por señal y límites efectivos aún no confirmados. No se cambió ni contrató ningún plan.
