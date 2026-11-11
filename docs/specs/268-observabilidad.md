# #268 Observabilidad — relevamiento y decisiones pendientes

Relevamiento inicial (histórico): Grafana Cloud confirmado por Fran el 07/11/2026 como destino acordado con el tutor. Sin instrumentación ni despliegue nuevos.
Fecha: 07/11/2026. [Issue #268](https://github.com/tds-gx-2s2026/udesa-x/issues/268).

## Alcance de la issue

La issue pide confirmar con el tutor el alcance temporal antes de arrancar la implementación. La asignación a Fran no decide el destino de las señales, la retención, el sampling ni el acceso del tutor.

Resultado esperado: métricas, logs y trazas de Gateway, Identity, Post, Social y Notification; dashboard Grafana con requests, errores y latencia; navegación de log a trace; acceso del tutor. Es trabajo técnico obligatorio sin SP optativos.

## Evidencia inicial

- Gateway actual usa Express y `http-proxy-middleware`; el bootstrap escribe un mensaje con `console.log`. En `api-gateway/src` no se encontró instrumentación OpenTelemetry ni métricas ni un logger estructurado de requests.
- `/api/health` comprueba el propio Gateway. No acredita conectividad de los backends ni entrega de telemetría.
- El Gateway consulta Identity en cada request protegido y luego hace proxy: ambas comunicaciones deben quedar correlacionadas con el request entrante.
- El manifiesto compartido limita el namespace a 8 pods, 2 CPU/2 GiB de requests y 4 CPU/4 GiB de limits. No se consultó el uso real del cluster: estos límites no prueban capacidad libre.
- No se verificó instrumentación actual del `main` remoto de Identity, Social ni Notification. Completar ese inventario antes de elegir dependencias.

## Opciones evaluadas: destino elegido Grafana Cloud

| Destino | Ventajas | Costos y decisiones pendientes |
| --- | --- | --- |
| Grafana Cloud | Evita desplegar backends de métricas, logs y trazas dentro de la cuota del curso | Validar límites vigentes, cuenta del equipo, acceso del tutor, retención, datos enviados y manejo de credenciales |
| Infraestructura propia | Control de almacenamiento y acceso dentro del entorno del equipo | Medir capacidad libre, dimensionar backends y Collector, persistencia, retención, disponibilidad y acceso; todo dentro de `tds-group-2` |

Se eligió Grafana Cloud. No se verificaron límites comerciales ni se consultaron credenciales de la cuenta. Un Collector es una decisión separada del destino: permite procesar/exportar señales, pero consume recursos y requiere operación.

## Propuesta de entrega incremental

1. Acordar destino, alcance y acceso con tutor/equipo y registrarlos en un ADR nuevo.
2. Completar inventario de dependencias y mecanismos de logs/HTTP/DB de cada `main` remoto.
3. Implementar un recorrido Gateway → Post → Identity/Social como primer caso verificable. Este corte no cumple por sí solo el criterio de todos los servicios.
4. Extender a Notification e instrumentar DBs y llamadas salientes sin registrar contenidos sensibles.
5. Verificar en EKS la correlación, el dashboard y el acceso del tutor; registrar evidencia y límites conocidos.

## Contrato de señales a definir en el ADR

- Servicio/entorno/versión como atributos estables. Ruta como plantilla, nunca URL completa con IDs o query strings.
- Logs JSON: `timestamp`, `level`, `service`, `route`, `status`, `duration_ms`, `msg`, `request_id`, `trace_id`, `span_id`.
- No registrar Authorization, cookies, contraseñas, tokens, API keys, cuerpos de requests, emails ni parámetros potencialmente sensibles.
- IDs individuales no son etiquetas de métricas. Trace y span IDs solo sirven para correlación en logs/traces.
- Decidir generación/validación de request IDs y propagación de contexto entre HTTP entrante, cliente Identity y proxy. El contexto recibido del cliente no prueba identidad.
- Definir política para rutas desconocidas, healthchecks, fallos de autenticación, timeouts y caídas del exportador.
- Sampling, retención, límites de volumen y conducta ante caída del destino quedan pendientes de acuerdo. La telemetría no debe impedir servir requests de negocio.
- Secretos mediante GitHub Secrets y plantillas existentes; ningún secreto o endpoint con credenciales en el código ni en la documentación.

## Verificación prevista

- Un request por Gateway produce un trace con spans de las dependencias que realmente atraviesa.
- Requests exitosos, 401, 403, 404, rate limit, 5xx y timeout quedan representados sin cardinalidad ilimitada.
- Desde un log de error se abre el trace correspondiente.
- Un fallo del destino de telemetría no cambia las respuestas del negocio ni genera crecimiento de memoria sin límite.
- Dashboard con requests, errores y latencia por servicio, y acceso probado por el tutor.
- Revisión de logs/traces con datos sintéticos para comprobar ausencia de credenciales y PII.
- Lint/build/tests y gate de cobertura por servicio; validación de manifiestos y recursos dentro de la cuota antes de cualquier despliegue.

No se modificaron dependencias, instrumentación ni manifiestos. No se publicó un ADR como si las opciones ya estuvieran acordadas.

## Actualización 11/11/2026

El diseño vigente y el primer corte de Gateway se integraron en #292. Seguir [ADR 0009](../adr/0009-observabilidad-en-grafana-cloud.md), [alineación con Clase 9](287-alineacion-clase-9.md) y [guía de conexión](../observabilidad-grafana-cloud.md). Pino y NodeSDK están implementados; el muestreo inicial acordado es 100%. Este relevamiento no reemplaza esas decisiones ni acredita la validación en EKS.
