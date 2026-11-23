# Propuestas de funcionalidades con IA

Issue de propuestas: [#255](https://github.com/tds-gx-2s2026/udesa-x/issues/255) · Estado: propuesta v2 elegida, implementación parcial

El enunciado pide al menos una funcionalidad de IA acordada con el tutor. Se prepararon las tres alternativas históricas de la tabla. Los trackers #280 y #279 registran como aprobada la propuesta v2 de feed y asistente: recomendaciones, explorar publicaciones, verificar afirmaciones y proponer notas de contexto con confirmación humana. No se implementan las tres alternativas de la tabla.

| Propuesta | Qué hace | Dónde vive | PDF |
|---|---|---|---|
| Feed «Para vos» y «Explorar con IA» | Fase 1: embeddings de los posts en MongoDB Atlas (índice vectorial) para recomendar posts según los likes, reposts y respuestas del usuario, sin llamar a un modelo en cada request. Fase 2: un agente que responde preguntas sobre lo publicado con herramientas de búsqueda de solo lectura y cita sus fuentes | post-service (feed y job de embeddings) y un `ai-service` nuevo para el agente. Bedrock: embeddings y un modelo chico | [PDF](https://drive.google.com/file/d/1uekgoQ5o7elPqXtCKkQOASj23ZQzTnrE/view) |
| Copiloto de moderación | Cuando una cuenta recibe denuncias, un modelo lee sus posts recientes y le muestra al moderador cuáles podrían violar las normas, con categoría, citas textuales y un resumen. Cada caso suma una «Severidad IA» para atender primero lo grave. La IA ordena y sugiere: suspender, borrar o descartar siempre lo decide una persona | social-service (evaluación de los casos), post-service (ruta interna con los últimos posts) y backoffice. Bedrock: Claude Haiku | [PDF](https://drive.google.com/file/d/1oxkzBD8G4hUy70hWj9kndWWGctVJqipi/view) |
| Texto alternativo de imágenes | Fase 1: cada imagen de un post recibe una descripción generada por un modelo con visión, que el lector de pantalla lee, que la app muestra con un botón «ALT» y que el autor puede corregir. Publicar no espera al modelo. Fase 2: la búsqueda de posts también encuentra lo que se ve o está escrito en las imágenes, y se marca el contenido sensible | post-service (job de descripción, edición y búsqueda) y mobile. Sin servicio ni base nuevos. Bedrock: Claude Haiku con visión | [PDF](https://drive.google.com/file/d/1sARo15JCrxH4kI6IT2CvZS__E3_lU1_Z/view) |

Los enlaces de la tabla conservan las alternativas históricas. La versión aprobada referenciada por los trackers es la [Propuesta IA v2](https://drive.google.com/file/d/1J0_mQXZmVabPJBwq-39QUvoKYceYzBvi/view). Sus criterios implementables están desglosados en #280–#286 y #294. Deben verificarse los modelos disponibles, permisos y costos; un nombre escrito en un tracker no prueba disponibilidad en la cuenta.


## Estado contrastado el 23/11/2026

Auditoría de los trackers y de `main` en post-service, udesa-x y ai-service. El PDF v2 no pudo recuperarse con la cuenta Drive disponible: este resumen se apoya en los criterios de los issues, contratos y código, y no afirma haber leído el documento completo.

| Trabajo | Sprint actual | Hecho / pendiente |
|---|---|---|
| #281 Embeddings y búsqueda semántica | 12 | Cliente Bedrock, job de pendientes, guardado BSON float32 y protección frente a borrado/cambio integrados. Modelo elegido en el spike: Cohere Embed v4, 512 dimensiones. No existe todavía `GET /posts/semantic-search` ni su ruta Gateway. Faltan integración productiva y criterios completos. |
| #282 Backend «Para vos» | 11 | Tracker cerrado y backend/Gateway integrados. El cierre no sustituye la evidencia de evaluación: comprobar precision@10 >= 0,7 frente a popularidad con los usuarios sintéticos de la propuesta; el spike de vecinos no mide ese recorrido completo. |
| #283 Pestaña «Para vos» | 12 | Mobile #61 sigue Draft: pendientes carrera refresh/paginación y sincronización de mute/unmute. Falta integración nativa con el backend desplegado. |
| #280 Conjunto de embeddings/feed/búsqueda | 12 | No se cierra hasta completar #281/#283 y el E2E productivo. Este documento actualiza el estado antiguo de propuestas. |
| #284 ai-service y Explorar | 13 | El repo sólo contiene `spikes/embeddings`: falta servicio ejecutable, autenticación delegada a Identity, tools read-only, SSE, límites, fallbacks, CI y despliegue. |
| #285 Verificar y notas de contexto | 13 | Faltan workers, proveedor web, caché, borradores y publicación humana de notas. La política de caché de la propuesta requiere una decisión nueva (ver abajo). |
| #286 App del asistente | 13 | Falta interfaz del asistente/SSE, Verificar, resultados/fuentes, feedback y edición/confirmación de notas. Depende de los contratos #284/#285. |
| #294 Langfuse | 12 | Base e instrumentación de embeddings integradas (#59/#63 de Post). Pendientes evidencia real de tokens/costo, acceso del tutor y criterio de correlación. #279 agrega evals, scores y observabilidad de agentes. |
| #277 Cola | 12 | Fran eligió el flujo de generación de embeddings el 23/11. Tecnología y permisos por confirmar; no hay implementación ni despliegue de cola acreditados. |

Los sprints son la asignación actual del backlog, incluidos arrastres de sprints anteriores; no equivalen a estado Done.

## Cola elegida: generación de embeddings (#277)

Flujo funcional confirmado por Fran el 23/11/2026:

```text
Publicar -> guardar post y trabajo pendiente -> publicar mensaje en la cola
         -> worker -> Bedrock -> guardar embedding
```

Hoy el post ya se guarda sin esperar a Bedrock: `PostEmbeddingsJob` busca pendientes cada minuto. La cola cambia el mecanismo de entrega/procesamiento, sin hacer depender la publicación de la disponibilidad del modelo o del broker.

La implementación debe conservar el límite de dominio de Post y el formato de embeddings existente. El diseño concreto requiere:

- Persistir el post y su trabajo pendiente de forma atómica; una caída entre guardar y publicar en la cola no puede perder el trabajo.
- Publicar desde ese pendiente y marcarlo entregado sólo después de confirmación del broker.
- Definir mensajes versionados, reintentos, duplicados, confirmación de procesamiento y mensajes fallidos. Preferir identificadores frente a copiar el texto del post a la cola; el worker debe releer el estado vigente desde el dueño del dato.
- Mantener la validación de elegibilidad y la escritura condicional: un post borrado/cambiado no debe recibir un vector obsoleto. Evitar doble procesamiento con el job anterior y definir el backfill.
- Conservar observabilidad saneada, permisos mínimos y credenciales fuera de Git. Probar productor/consumidor contra broker o emulador en CI y demostrar el flujo desplegado.

La elección entre SQS/IRSA y RabbitMQ sigue pendiente. Este apartado no la aprueba implícitamente ni cambia los eventos de notificaciones del ADR 0007. Antes de implementar el adaptador y la infraestructura se registra el acuerdo en un ADR nuevo; después se actualizan #277 y el criterio de job de #281 para reflejar la cola.

## Decisiones y evidencia faltantes de IA

- **Caché de verificaciones:** el [spike](https://github.com/tds-gx-2s2026/ai-service/blob/main/spikes/embeddings/README.md) demuestra que el umbral 0,92 no separa paráfrasis de afirmaciones distintas. No implementar ese umbral como garantía de equivalencia. La alternativa candidata (recuperar candidatos y confirmar equivalencia con LLM) requiere acuerdo y evals antes de reemplazar el criterio de #285.
- **Agentes:** elegir proveedor web (Brave/Tavily), tope de vueltas del orquestador y presupuesto diario; confirmar disponibilidad/acceso al modelo solicitado en #284.
- **Evaluación:** completar dataset de feed con usuarios/interacciones, fechas y popularidad. Las métricas del spike de embeddings no acreditan precision@10 del feed ni las evals de agentes (incluidos pass^3 y seguridad).
- **Observabilidad:** validar Langfuse en producción y luego incorporar spans, tokens/costo, versión de prompt, scores y alertas que pide #279. No cerrar #294 sólo por integrar el adaptador.

## Orden de ejecución

1. Acordar tecnología de cola y verificar permisos; integrar la cola de embeddings sobre el código de Post existente.
2. Completar búsqueda semántica #281 y corregir/mergear Mobile #61; verificar el conjunto #280 en producción y la evaluación del feed.
3. Implementar #284 sobre los contratos de búsqueda, con las decisiones operativas acordadas.
4. Resolver el diseño de caché y proveedor web; implementar #285 y después integrar #286.
5. Completar evals, observabilidad, accesos y fallbacks del conjunto #279/#294.
