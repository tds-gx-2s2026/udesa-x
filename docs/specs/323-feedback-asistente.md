# #323 — Feedback 👍/👎 del asistente

Corte siguiente de [#323](https://github.com/tds-gx-2s2026/udesa-x/issues/323): el voto del usuario sobre una
respuesta del asistente llega a Langfuse como tercer score (`feedback`), junto a `citas_validas` y `fidelidad`.

## Flujo

1. ai-service cierra cada consulta con `event: fin` y `data: {"consulta_id": "…"}` cuando hay trace y Langfuse.
   Sin alguno de los dos, `fin` llega vacío y la app no muestra los botones.
2. La app pregunta «¿Te sirvió esta respuesta?» y manda
   `POST /api/ai/assistant/feedback` con `{ "consulta_id": "…", "valor": "positivo" | "negativo" }`.
3. El Gateway valida JWT, sesión y forma del body, y reenvía a `POST /ai/assistant/feedback` sin consumir cuota.
4. ai-service verifica la firma del id contra el usuario autenticado y publica el score `feedback`
   (BOOLEAN, `1` positivo, `0` negativo) en el trace de la consulta, con id fijo: votar de nuevo lo reemplaza.
   También suma la métrica `ai.assistant.feedback` por modo y valor.

## `consulta_id`

`<traceId>.<explorar|verificar>.<firma>`: la firma es un HMAC-SHA256 de `traceId.modo.usuario`, truncado a 32
caracteres base64url, con una clave que vive sólo en memoria de ai-service. Nadie puede votar una consulta ajena
(404), y un reinicio de ai-service invalida los ids pendientes, lo que es aceptable para un voto opcional.

## Respuestas

| Caso | Gateway | ai-service |
|---|---|---|
| Voto válido | reenvía | 204 |
| Body inválido, con claves extra o de más de 1 KiB | 400 `Invalid assistant feedback` | 400 |
| Sin sesión | 401 | 401 |
| Id ajeno, alterado o de antes de un reinicio | reenvía | 404 `Consulta no encontrada` |
| Asistente apagado | 404 | 404 |
| AI caído o con 5xx | 502 | — |
| Identity caído | 503 | 503 |

Sin Langfuse configurado, ai-service acepta el voto (204) y no lo envía.

## Implementación

- ai-service: `src/explore/feedback.ts` ([ai-service#17](https://github.com/tds-gx-2s2026/ai-service/pull/17)).
- Gateway: ruta en `routes.ts`, validación en `app.ts` y respuesta acotada en `assistant-proxy.ts` (#327).
- App: botones debajo de la respuesta ([udesa-x-mobile#77](https://github.com/tds-gx-2s2026/udesa-x-mobile/pull/77)).
