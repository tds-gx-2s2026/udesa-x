# Alertas en Grafana (#323)

Las tres primeras son las de la sección 6 de la [Propuesta IA v2](https://drive.google.com/file/d/1J0_mQXZmVabPJBwq-39QUvoKYceYzBvi/view). La cuarta cubre a todos los servicios. Se cargan en Grafana Cloud como reglas administradas por Grafana (*Alerting → Alert rules*), sobre el datasource `grafanacloud-prom`, y avisan por el contact point por defecto del stack.

Todas filtran `deployment_environment_name="production"` y se evalúan cada minuto.

| Alerta | Consulta | Dispara si | Por qué ese umbral |
|---|---|---|---|
| Costo diario del asistente | `0.10e-6 * sum(increase(ai_model_tokens_total{type="input"}[24h])) + 0.50e-6 * sum(increase(ai_model_tokens_total{type="output"}[24h]))` | > 1 (US$) durante 5 min | La propuesta (sección 9) estima unos US$14 por mes de modelo, US$0,50 por día. La alerta salta al doble. Precio de lista de Claude Haiku 5.5 en Bedrock: US$0,10 y US$0,50 por millón de tokens de entrada y salida |
| Errores del asistente | `sum(increase(ai_assistant_requests_total{outcome="error"}[10m])) / sum(increase(ai_assistant_requests_total[10m]))` | > 0,05 durante 10 min, con al menos 5 consultas en la ventana | Lo fija la propuesta: más de 5% de errores en 10 minutos. El mínimo de consultas evita que un solo error con poco tráfico la dispare |
| Citas inválidas | `sum(increase(ai_citations_invalid_total[1h]))` | > 0 | Equivale al score de regla `citas_validas` menor a 1: el modelo citó algo que no salió de una tool o de una búsqueda. La respuesta igual se corrige antes de mostrarse, pero hay que mirar el trace en Langfuse |
| 5xx por servicio | `sum by (job) (increase(http_server_requests_total{http_response_status_code=~"5.."}[10m])) / sum by (job) (increase(http_server_requests_total[10m]))` | > 0,05 durante 10 min, con al menos 20 requests del servicio en la ventana | El mismo criterio de la propuesta, aplicado a los siete servicios |

`increase()` pierde el primer valor de una serie nueva (ver «Cómo se cuenta» en [observabilidad-grafana-cloud.md](../observabilidad-grafana-cloud.md#dashboard-290)). Para una alerta alcanza: subestima un poco al principio y nunca dispara de más.

## Qué hacer cuando salta

- **Costo:** abrir Langfuse, ordenar los traces del día por costo y ver si hay consultas con muchas vueltas o un modo que se disparó. La cuota del Gateway (20 consultas por usuario y día) acota el gasto por cuenta.
- **Errores del asistente:** la fila «Asistente» del dashboard muestra si son 429 de Bedrock (`throttled`) o errores propios; desde el log del error se llega al trace.
- **Citas inválidas:** en Langfuse, filtrar `citas_validas = 0` y revisar el prompt y la respuesta. Si se repite, el caso va al dataset de evals.
- **5xx:** la tabla por ruta del dashboard dice qué endpoint falla; desde el log, el trace.
