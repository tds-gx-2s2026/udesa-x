# Alertas en Grafana (#323)

Las tres primeras son las de la sección 6 de la [Propuesta IA v2](https://drive.google.com/file/d/1J0_mQXZmVabPJBwq-39QUvoKYceYzBvi/view). La cuarta cubre a todos los servicios. Están cargadas en Grafana Cloud como reglas administradas por Grafana (*Alerting → Alert rules*, carpeta `UdeSA-X`, grupo `udesa-x`), sobre el datasource `grafanacloud-prom`.

Todas filtran `deployment_environment_name="production"`, se evalúan cada minuto y quedan en OK cuando no hay datos. Cada regla enlaza a esta página como runbook.

**Sin aviso todavía:** la política de notificación del stack no tiene destino. Las alertas se ven en *Alerting → Alert rules*, pero no le llegan a nadie hasta que se cargue un contact point (mail o Slack) en la política por defecto.

## Reglas

En la tabla, `Δ(x, v)` es el incremento de `x` en la ventana `v`, contado como en el dashboard:

```
Δ(x, v) = sum_over_time(((x - x offset 1m >= 0) or x * 1)[v:1m])
```

| Alerta | Consulta | Dispara si | Por qué ese umbral |
|---|---|---|---|
| Costo diario del asistente | `0.10e-6 * sum(Δ(ai_model_tokens_total{type="input"}, 24h)) + 0.50e-6 * sum(Δ(ai_model_tokens_total{type="output"}, 24h))` | > 1 (US$) durante 5 min | La propuesta (sección 9) estima unos US$14 por mes de modelo, US$0,50 por día. La alerta salta al doble. Precio de lista de Claude Haiku 5.5 en Bedrock: US$0,10 y US$0,50 por millón de tokens de entrada y salida |
| Errores del asistente | `sum(Δ(ai_assistant_requests_total{outcome="error"}, 10m)) / sum(Δ(ai_assistant_requests_total, 10m))` | > 0,05 durante 10 min, con al menos 5 consultas en la ventana | Lo fija la propuesta: más de 5% de errores en 10 minutos. El mínimo de consultas evita que un solo error con poco tráfico la dispare |
| Citas inválidas del asistente | `sum(Δ(ai_citations_invalid_total, 1h))` | > 0 | Equivale al score de regla `citas_validas` menor a 1: el modelo citó algo que no salió de una tool o de una búsqueda |
| 5xx por servicio | `sum by (job) (Δ(http_server_requests_total{http_response_status_code=~"5.."}, 10m)) / sum by (job) (Δ(http_server_requests_total, 10m))` | > 0,05 durante 10 min, con al menos 20 requests del servicio en la ventana | El mismo criterio de la propuesta, aplicado a los siete servicios |

### Por qué no `increase()`

`increase()` pierde el primer valor de cada serie, y con este tráfico casi todo el dato está ahí: cada pod nuevo arranca sus contadores con la primera consulta. Al cargar las reglas, con `increase()` la de citas daba 0 con una cita inválida real, y el costo del día daba cinco veces menos que el panel del dashboard. Con `Δ` coinciden. Más detalle en «Cómo se cuenta», en [observabilidad-grafana-cloud.md](../observabilidad-grafana-cloud.md#dashboard-290).

### Citas inválidas: qué cuenta

Cuenta cada salida del modelo rechazada por sus fuentes.

- **En Verificar:**
  - una URL que no leyó;
  - una cita que no está en la página, o que es demasiado corta o larga;
  - fuentes de más, mal formadas o repetidas;
  - un link en la explicación;
  - un `web_fetch` a una URL que no devolvió la búsqueda.
- **En Explorar:**
  - un post que no salió de sus tools;
  - un link externo en el resumen;
  - citas que no coinciden con las marcas `[post:…]`.

El worker vuelve a pedir la respuesta, así que la persona nunca ve la cita rechazada. Por eso la alerta puede saltar con consultas que terminaron bien: pasó con la primera verificación en producción, que terminó en «Verdadero». Si salta seguido, conviene pasarla a una proporción por consulta.

## Qué hacer cuando salta

- **Costo:** abrir Langfuse, ordenar los traces del día por costo y ver si hay consultas con muchas vueltas o un modo que se disparó. La cuota del Gateway (20 consultas por usuario y día) acota el gasto por cuenta.
- **Errores del asistente:** la fila «Asistente» del dashboard muestra si son 429 de Bedrock (`throttled`) o errores propios; desde el log del error se llega al trace.
- **Citas inválidas:** en Langfuse, filtrar `citas_validas = 0` y revisar el prompt y la respuesta. El motivo del rechazo está en el log del worker. Si se repite, el caso va al dataset de evals.
- **5xx:** la tabla por ruta del dashboard dice qué endpoint falla; desde el log, el trace.
