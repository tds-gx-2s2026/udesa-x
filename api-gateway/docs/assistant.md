# #284 — Entrada pública del asistente

Implementación en PR, deshabilitada por defecto. Requiere revisión, Redis sin persistencia, ai-service con IRSA/Haiku y búsqueda semántica #281. No acredita producción ni los criterios completos de #284/#286.

`POST /api/ai/assistant` acepta JSON `{pregunta, post_id?, modo?}`. Pregunta de 2–2000 caracteres, post ID Mongo de 24 hex opcional, `modo` `explorar` (por defecto) o `verificar`, sin campos extra; body máximo 16 KiB. `modo: "verificar"` requiere además `ASSISTANT_VERIFY_ENABLED=true` (variable de repo homónima, apagada por defecto): si no, responde 404 sin cobrar cuota. Orden de activación: ai-service con `AI_VERIFY_ENABLED`, después este flag, después la app. No expone rutas internas. GET y rutas de herramientas no están en la allowlist.

El Gateway valida JWT y sesión vigente en Identity, toma el sub verificado, valida body y consume atómicamente la cuota Redis. Un cliente no puede cambiar su identidad con headers ni pedir un contador alternativo. Sin sesión, no hay consumo ni llamada a AI. Redis indisponible responde 503; agotado responde 429 con Retry-After. Cupo: 20 consultas por usuario/día UTC, de las cuales 10 pueden ser verificaciones (`modo: "verificar"`, #285): ese pedido consume ambos contadores de forma atómica. Sin reembolso de admisiones fallidas posteriores.

Tras admisión, envía JWT y JSON al endpoint privado `/ai/assistant`, sin parámetros de query, headers de identidad falsificados ni credenciales internas. No reintenta POST. Retransmite SSE incremental con backpressure y Cache-Control no-store / X-Accel-Buffering no. Deadline 50 s y máximo 512 KiB. Cerrar la vista o drenar Gateway cancela el fetch upstream; una interrupción posterior a los headers emite un error SSE, sin fingir fin exitoso.

Variables:

- `ASSISTANT_ENABLED`: `false` por defecto, sólo `true` habilita la ruta.
- `ASSISTANT_REDIS_URL`: Secret obligatorio al habilitar. Redis dedicado con ACL, sin PVC ni persistencia; sin fallback a memoria.
- `AI_SERVICE_URL`: origen interno; default `http://ai-service:3000`.

[Decisión y presupuesto](../../docs/adr/0013-cuotas-del-asistente-en-redis-persistente.md) · [Templates y pasos Redis](../../assistant-redis/README.md).

Verificación local: `npm ci`, `npm run lint`, `npm run build`, `npm run test:unit`, `REDIS_TEST_URL=redis://127.0.0.1:16379 npm run test:integration` contra Redis aislado de prueba. Las integraciones crean UUID/usuarios ACL sintéticos; no apuntarlas a producción.

`GET /api/posts/semantic-search?q=&days=&limit=` comparte el cupo de 20 consultas y el flag. Valida q (2–200), days (1–30), limit (1–20) antes de cobrar y deriva a Post con el JWT. La herramienta privada de AI llama directamente a Post y no cobra una segunda admisión pública. El resultado de Post usa el contrato mínimo `{items:[{id,content,createdAt}]}` de Post #66 y requiere la implementación #281 revisada antes de habilitar el flag.

Actualización 25/11: por indicación de la cátedra, reiniciar Redis resetea las cuotas del día. Reiniciar sólo Gateway no las borra. El workflow de Redis despliega Secret/Deployment/Service propios.
