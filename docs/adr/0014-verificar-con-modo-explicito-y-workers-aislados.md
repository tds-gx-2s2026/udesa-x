# ADR 0014: Verificar con modo explícito, workers aislados y búsqueda web con Tavily

- Estado: acordado por el equipo el 27/11/2026. Implementación en revisión.
- Issue: #285, parte de #279.
- Implementación: rama `feat/285-verify-worker` de ai-service y `feat/285-gateway-verificar` de este repo.

## Contexto

La Propuesta IA v2 agrega al asistente un modo que verifica afirmaciones buscando en la web.
Sumar web a un agente que lee posts privados reuniría las tres patas de la trifecta letal
(datos privados, contenido no confiable y canal de salida). La propuesta aplica la regla de dos:
el orquestador ve posts pero no tiene red; cada worker tiene red pero sólo recibe el texto de una
afirmación. Además fija una subcuota de 10 verificaciones por usuario y día dentro de las 20
consultas, y un tope global de 200 búsquedas web por día.

Quedaban abiertas tres decisiones: cómo se sabe que una consulta es una verificación, qué
proveedor web se usa y con qué dominios, y el alcance de la primera entrega.

## Decisión

- **Modo explícito.** El body de `POST /api/ai/assistant` acepta `modo: "explorar" | "verificar"`
  (por defecto `explorar`). Lo envía la app: el botón «Verificar» de un post público o el selector
  del asistente. El Gateway valida el campo y, con `verificar`, consume la subcuota de
  verificación en la misma operación atómica de Redis antes de reenviar. Explorar nunca usa la web,
  aunque el texto lo pida.
- **Proveedor: Tavily.** Búsqueda `advanced` con `include_raw_content` y `/extract` como respaldo
  de lectura. El sitio de UdeSA bloquea fetches directos (403), así que no se lee la web desde el
  pod. Allowlist: `udesa.edu.ar` y sus subdominios, `chequeado.com`, `infobae.com` y
  `lanacion.com.ar`, validada de nuevo en código sobre cada URL.
- **Aislamiento en código.** Un worker por afirmación (máx. 3, en paralelo), con sólo
  `web_search` y `web_fetch`; `web_fetch` acepta únicamente URLs devueltas por un `web_search` del
  mismo worker. Su salida es un veredicto enumerado con fuentes cuya cita debe aparecer textual en
  lo leído. Antes de lanzar workers, ai-service lee el post con el JWT del usuario y descarta posts
  de cuentas protegidas.
- **Alcance de la primera entrega:** veredictos con fuentes, sin resumen, sin caché de
  verificaciones y sin notas de contexto. El tope de 200 búsquedas vive en memoria del pod
  (una réplica); reiniciarlo lo resetea, igual que las cuotas de Redis.

## Alternativas descartadas

- **Que el LLM decida verificar:** el Gateway no sabría de antemano qué cuota cobrar y ai-service
  necesitaría acceso al Redis de cuotas; además dejaría en manos del modelo qué sale a la web.
- **Brave Search:** sin plan gratuito y sólo snippets, lo que obliga a hacer fetch y parseo propios.
- **Fetch directo desde el pod:** el sitio de UdeSA responde 403 a pedidos automatizados.
- **Reusar el umbral 0,92 de la propuesta para la caché:** el spike de embeddings mostró que no
  separa paráfrasis de afirmaciones distintas; la caché queda fuera hasta acordar otro criterio.

## Consecuencias y validación

El Gateway tiene su propio flag `ASSISTANT_VERIFY_ENABLED` (apagado por defecto): sin él, `modo: "verificar"` responde 404 sin cobrar cuota. Orden de activación: ai-service (`AI_VERIFY_ENABLED`, tras el smoke en el pod), Gateway, app. La app debe enviar `modo` y aceptar `tipo: "verificar"`, la fase `verificando` y `afirmaciones`
no vacías (#286). Clientes que no envían `modo` siguen en Explorar sin cambios. Tests con modelo y
búsqueda simulados cubren aislamiento, allowlist, citas, límites y cuotas. La prueba con Haiku real
se hace con el smoke opt-in desde el pod, porque la identidad CLI no tiene permiso de Bedrock.
