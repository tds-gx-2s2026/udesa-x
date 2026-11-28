# Propuestas de funcionalidades con IA

Issue de propuestas: [#255](https://github.com/tds-gx-2s2026/udesa-x/issues/255) · Estado: propuesta v2 elegida, implementación parcial

El enunciado pide al menos una funcionalidad de IA acordada con el tutor. Se prepararon las tres alternativas históricas de la tabla. Los trackers #280 y #279 registran como aprobada la propuesta v2 de feed y asistente: recomendaciones, explorar publicaciones, verificar afirmaciones y proponer notas de contexto con confirmación humana. No se implementan las tres alternativas de la tabla.

| Propuesta | Qué hace | Dónde vive | PDF |
|---|---|---|---|
| Feed «Para vos» y «Explorar con IA» | Fase 1: embeddings de los posts en MongoDB Atlas (índice vectorial) para recomendar posts según los likes, reposts y respuestas del usuario, sin llamar a un modelo en cada request. Fase 2: un agente que responde preguntas sobre lo publicado con herramientas de búsqueda de solo lectura y cita sus fuentes | post-service (feed y job de embeddings) y un `ai-service` nuevo para el agente. Bedrock: embeddings y un modelo chico | [PDF](https://drive.google.com/file/d/1uekgoQ5o7elPqXtCKkQOASj23ZQzTnrE/view) |
| Copiloto de moderación | Cuando una cuenta recibe denuncias, un modelo lee sus posts recientes y le muestra al moderador cuáles podrían violar las normas, con categoría, citas textuales y un resumen. Cada caso suma una «Severidad IA» para atender primero lo grave. La IA ordena y sugiere: suspender, borrar o descartar siempre lo decide una persona | social-service (evaluación de los casos), post-service (ruta interna con los últimos posts) y backoffice. Bedrock: Claude Haiku | [PDF](https://drive.google.com/file/d/1oxkzBD8G4hUy70hWj9kndWWGctVJqipi/view) |
| Texto alternativo de imágenes | Fase 1: cada imagen de un post recibe una descripción generada por un modelo con visión, que el lector de pantalla lee, que la app muestra con un botón «ALT» y que el autor puede corregir. Publicar no espera al modelo. Fase 2: la búsqueda de posts también encuentra lo que se ve o está escrito en las imágenes, y se marca el contenido sensible | post-service (job de descripción, edición y búsqueda) y mobile. Sin servicio ni base nuevos. Bedrock: Claude Haiku con visión | [PDF](https://drive.google.com/file/d/1sARo15JCrxH4kI6IT2CvZS__E3_lU1_Z/view) |

Los enlaces de la tabla conservan las alternativas históricas. La versión aprobada referenciada por los trackers es la [Propuesta IA v2](https://drive.google.com/file/d/1J0_mQXZmVabPJBwq-39QUvoKYceYzBvi/view). Sus criterios implementables están desglosados en #280–#286 y #294. Deben verificarse los modelos disponibles, permisos y costos; un nombre escrito en un tracker no prueba disponibilidad en la cuenta.


## Estado contrastado el 25/11/2026

Auditoría de los trackers, código y recursos AWS/EKS. La propuesta vigente es la [Propuesta IA v2 enlazada por #285](https://drive.google.com/file/d/1J0_mQXZmVabPJBwq-39QUvoKYceYzBvi/view). Su §9 establece un tope global de 200 búsquedas web por día, registrado en #285. La copia local de cinco páginas utilizada inicialmente para la auditoría no debe confundirse con esa fuente vigente; se retira la afirmación de que el presupuesto no existe en la propuesta.

| Trabajo | Sprint actual | Hecho / pendiente |
|---|---|---|
| #281 Embeddings y búsqueda semántica | 12 | Cliente Bedrock, job de pendientes, guardado BSON float32 y protección frente a borrado/cambio integrados. Modelo elegido en el spike: Cohere Embed v4, 512 dimensiones. En main todavía falta la búsqueda semántica. [Post #66 de Martín](https://github.com/tds-gx-2s2026/post-service/pull/66) implementa el endpoint; [Post #68](https://github.com/tds-gx-2s2026/post-service/pull/68) agrega cancelación y prueba HTTP/Atlas real sobre su rama. [Gateway #307](https://github.com/tds-gx-2s2026/udesa-x/pull/307) agrega la ruta pública bajo cuota Redis y flag apagado. Faltan revisión/merge y evidencia productiva. |
| #282 Backend «Para vos» | 11 | Tracker cerrado y backend/Gateway integrados. El cierre no sustituye la evidencia de evaluación: comprobar precision@10 >= 0,7 frente a popularidad con los usuarios sintéticos de la propuesta; el spike de vecinos no mide ese recorrido completo. |
| #283 Pestaña «Para vos» | 12 | Mobile #61 sigue Draft. [Mobile #64](https://github.com/tds-gx-2s2026/udesa-x-mobile/pull/64) corrige refresh/paginación, mute/unmute y compatibilidad de temas/main, con 1.093 tests locales aprobados y revisión solicitada a Fede. Falta integrar/revisar el arreglo y verificar la feature nativa con el backend desplegado. |
| #280 Conjunto de embeddings/feed/búsqueda | 12 | No se cierra hasta completar #281/#283 y el E2E productivo. Este documento actualiza el estado antiguo de propuestas. |
| #284 ai-service y Explorar | 13 | En main sólo está el spike. [AI #1](https://github.com/tds-gx-2s2026/ai-service/pull/1) agrega la base HTTP, imagen, CI y CD por SHA con activación explícita, sin rutas de usuario ni AWS runtime. [AI #2](https://github.com/tds-gx-2s2026/ai-service/pull/2) agrega agente privado con JWT delegado a Identity, tools read-only, SSE, citas validadas y fallbacks; límites confirmados en ADR 0012 (4 llamadas de modelo, hasta 3 tools/ronda, 45 s). El rol dedicado Haiku ya fue creado con autorización explícita de Fran y permisos mínimos; ai-service-sa ya fue creada por la cátedra y verificada. Los tags group=tds-group-2 de AI/Post ya se agregaron y verificaron; falta smoke IRSA. [Gateway #307](https://github.com/tds-gx-2s2026/udesa-x/pull/307) implementa SSE y cuotas Redis sin persistencia, actualizadas por indicación de la cátedra el 25/11: reiniciar Redis resetea las cuotas del día. Faltan revisión/merge, despliegue Redis por workflow propio, #281 productivo, evals y evidencia desplegada. |
| #285 Verificar y notas de contexto | 13 | Verificar en producción desde el 27/11 ([ADR 0014](adr/0014-verificar-con-modo-explicito-y-workers-aislados.md)). Notas de contexto: diseño en la [spec](superpowers/specs/2026-11-27-notas-de-contexto-design.md) y [ADR 0015](adr/0015-notas-de-contexto-como-respuestas.md); implementadas en cuatro ramas (post-service, ai-service, Gateway y app) con flags apagados (`CONTEXT_NOTES_ENABLED`, `AI_NOTES_ENABLED`, `ASSISTANT_NOTES_ENABLED`, `EXPO_PUBLIC_ASSISTANT_NOTES_ENABLED`). Pendientes: PRs y revisión, evals del redactor, smoke en el pod y activación. La caché de verificaciones sigue fuera (ver abajo). |
| #286 App del asistente | 13 | [Mobile #65](https://github.com/tds-gx-2s2026/udesa-x-mobile/pull/65) prepara interfaz Explorar/SSE con entrada en Buscar, citas, cancelación y errores, en Draft: pruebas locales aprobadas (558 unitarios, 554 componentes), correcciones de refresh ante 401 sin repetir POST, BOM y enlaces Android; visual/nativo/E2E pendientes. Falta revisar/integrar y habilitar #284; Verificar, feedback y notas siguen dependiendo de contratos #285/observabilidad. |
| #294 Langfuse | 12 | Base e instrumentación de embeddings integradas (#59/#63 de Post). Pendientes evidencia real de tokens/costo, acceso del tutor y criterio de correlación. #279 agrega evals, scores y observabilidad de agentes. |
| #277 Cola | 12 | [Post #64](https://github.com/tds-gx-2s2026/post-service/pull/64) contiene implementación y CI aprobado con SQS emulado/Mongo, lotes de diez y recuperación automática de pendientes a los 90 minutos confirmada por Fran el 25/11, reemplazando el umbral inicial de 30. SQS, DLQ, rol dedicado y post-service-sa ya están creados; faltan revisión/merge y prueba real de IRSA/embeddings desplegados. |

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

Fran confirmó SQS con IRSA el 23/11/2026. El [ADR 0011](adr/0011-embeddings-por-sqs-con-irsa.md) registra el flujo y sus garantías. No cambia los eventos de notificaciones del ADR 0007. SQS, DLQ y rol dedicado con boundary y confianza restringida a `tds-group-2:post-service-sa` fueron creados y verificados. El envío/recepción/eliminación de un mensaje de prueba con la identidad CLI pasó; eso no acredita IRSA desde EKS. La cátedra ya aplicó post-service-sa y su anotación al rol correcto fue verificada el 24/11. Faltan revisión/merge de Post #64, activación y evidencia productiva.

## Decisiones y evidencia faltantes de IA

- **Caché de verificaciones:** el [spike](https://github.com/tds-gx-2s2026/ai-service/blob/main/spikes/embeddings/README.md) demuestra que el umbral 0,92 no separa paráfrasis de afirmaciones distintas. No implementar ese umbral como garantía de equivalencia. La alternativa candidata (recuperar candidatos y confirmar equivalencia con LLM) requiere acuerdo y evals antes de reemplazar el criterio de #285.
- **Agentes:** elegir proveedor web (Brave/Tavily) e implementar el presupuesto global de 200 búsquedas web/día de #285; los límites de Explorar ya están confirmados en ADR 0012; verificar invocación runtime al modelo solicitado en #284. El perfil `tds-group-2-haiku-55-eks` ya figura ACTIVE; no recrearlo ni tomar ese estado como prueba de acceso desde un pod.
- **Evaluación:** completar dataset de feed con usuarios/interacciones, fechas y popularidad. Las métricas del spike de embeddings no acreditan precision@10 del feed ni las evals de agentes (incluidos pass^3 y seguridad).
- **Observabilidad:** validar Langfuse en producción y luego incorporar spans, tokens/costo, versión de prompt, scores y alertas que pide #279. No cerrar #294 sólo por integrar el adaptador.

## Orden de ejecución

1. Completar revisión/merge de #64 (ServiceAccount de Post ya aplicada); habilitar SQS y probar el flujo productivo. La tecnología y los permisos del rol ya fueron acordados.
2. Completar búsqueda semántica #281 y corregir/mergear Mobile #61; verificar el conjunto #280 en producción y la evaluación del feed.
3. Revisar la base AI #1 y configurar su despliegue; completar #284 sobre los contratos de búsqueda, con las decisiones operativas acordadas.
4. Resolver el diseño de caché y proveedor web; implementar #285 y después integrar #286.
5. Completar evals, observabilidad, accesos y fallbacks del conjunto #279/#294.

## Infraestructura pendiente de IA (sprints 12–14)

- **Base AI:** ECR `tds-group-2/ai-service` existe sin imágenes al auditar. AI #1 prepara el servicio privado, CI y despliegue; `AI_DEPLOY_ENABLED` desactivado por defecto. No despliega el asistente ni consume AWS. El rol OIDC de Actions ya confía en los repos del grupo/main; verificar sus permisos y secrets para este repo.
- **Quota:** EKS tenía 6/8 pods, 1 CPU y 1 GiB libres en límites. La base pide 100m/128Mi y limita 500m/512Mi, una réplica Recreate. Revisar de nuevo antes del deploy y medir para el orquestador real. Los tres workers de la propuesta son agentes lógicos dentro de ai-service, no tres pods nuevos.
- **Identidad runtime AI:** preparar y revisar IRSA dedicado para el perfil Haiku existente, con boundary del curso. No usar el rol compartido S3 ni ampliar el rol de embeddings Titan/Cohere. La base no monta tokens y no necesita esta identidad todavía.
- **Gateway:** rutas nuevas, streaming SSE y límites diarios específicos; probar tiempos de espera/cierre de streams. No exponer rutas hasta cumplir autorización y cuotas.
- **Atlas:** `claim_checks` con segundo índice vectorial y TTL 24h, y borradores `context_notes` con TTL 24h. No se inspeccionó Atlas productivo: verificar índices y capacidad antes de afirmar que están listos. La propuesta reutiliza Atlas; no pide otra base.
- **Web:** proveedor, credenciales, presupuesto, allowlist de dominios y web_fetch restringido a URLs encontradas por el mismo worker; nunca enviar publicaciones protegidas a los workers.
- **Observabilidad:** integrar trazas de agentes/tools/modelo, costo/tokens/prompt version, correlación OTEL, scores, métricas y alertas; enmascarar usernames/email y verificar acceso del tutor. La instrumentación Post ya integrada no acredita todo este recorrido.
- **Entrega:** completar datasets (~300 posts, 10 usuarios sintéticos, 50 afirmaciones), fixtures web en CI, pass^3 y criterios de seguridad; ampliar regresión/smoke a AI y cola y repetir sobre SHAs finales en Sprint 14. Existen pruebas generales previas; falta extenderlas y evidenciar la entrega nueva.

No se cierran #277/#279/#284 por tener infraestructura preparada o un health check verde.

La implementación de Explorar recibió 403 AccessDenied al probar el perfil Haiku con la identidad CLI y posts ficticios. Se verificó fallback; no se obtuvo respuesta exitosa del modelo ni se ampliaron permisos IAM. No confundir pruebas simuladas aprobadas con integración Bedrock/IRSA productiva.


### Permisos concretos pendientes — 24/11

- AI: el rol `tds-group-2-ai-haiku` y su política dedicada ya existen. La cátedra aplicó la ServiceAccount de [AI #2, ops/haiku](https://github.com/tds-gx-2s2026/ai-service/tree/feat/284-explore-agent/ops/haiku). No recrear el perfil ni ampliar el rol de Post. El boundary y la invocación efectiva se comprueban desde el pod, todavía no desplegado.
- Redis: por indicación de la cátedra se elimina PVC/AOF y se acepta el reset diario al reiniciar Redis. [Gateway #307](https://github.com/tds-gx-2s2026/udesa-x/pull/307) incluye workflow manual propio para Secret/Deployment/Service desde main tras CI; requiere configurar Secret e imagen por digest. La prueba real sin persistencia aprobó: reconectar Gateway conserva cuotas, reiniciar Redis las resetea. No se desplegó EKS. La NetworkPolicy sigue siendo del operador, si se aplica.
- Quota: AI+Redis completarían 8/8 pods; los seis Deployments actuales usan Recreate, verificado por lectura. No se pidió ampliar Namespace ni tocar Ingress.
- Ningún issue se cierra con las pruebas locales. El asistente conserva el flag apagado hasta dependencias, revisión y E2E.
