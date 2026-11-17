# Spec — #48 [E.4 H4] Notificación de mención

Estado: aceptada · Issues: tds-gx-2s2026/udesa-x#48 (historia), #147 (back), #155 (front)
Alcance: notification-service y udesa-x-mobile. El emisor del evento queda para Menciones a usuarios (#28, #108).
Base revisada: notification-service `06e299e`, udesa-x-mobile `3a5fc32`, post-service `afdb995`, udesa-x `4bbf160`.

Vive en `udesa-x` porque define un contrato entre servicios: el que lo consume se construye ahora y el que lo emite, después.

---

## 1. Problema y resultado esperado

La historia pide una alerta push cuando otro usuario te menciona con tu `@handle`. Debe incluir un preview del post de hasta 100 caracteres, no enviarse si tenés silenciado al autor y no repetirse por menciones del mismo autor en el mismo hilo.

Hoy nadie detecta menciones: el parser de post-service sólo extrae hashtags y #28 no está hecha. notification-service descarta en silencio los tipos que no conoce (`202` sin guardar) e ignora los campos extra, así que no tiene dónde poner un preview. La app no tiene texto para una mención ni muestra el texto del post en una notificación.

Resultado de este corte: notification-service acepta el evento `post.mentioned`, guarda el preview cortado, aplica el silenciado y la regla de "una vez por autor e hilo", y manda el push. La app muestra la notificación con su preview y abre el post. Cuando #108 emita el evento con este contrato, la historia funciona de punta a punta sin tocar estos dos repos.

## 2. Decisiones aceptadas

| ID | Decisión |
|---|---|
| D1 | Este corte cubre el receptor (notification-service) y la app. Detectar `@handle`, resolver usuarios, calcular el hilo y emitir el evento corresponde a #108. Esta spec fija lo que #108 tiene que mandar (§4). |
| D2 | Silenciado: igual que el resto de las notificaciones (#44). Se consulta Social justo antes del push. Si el destinatario silenció al autor, o Social no responde, no hay push, pero la notificación queda en la campanita. |
| D3 | Una sola notificación por `(destinatario, autor, hilo)` para siempre. La primera mención crea la notificación (campanita y push). Las siguientes del mismo autor en el mismo hilo se ignoran: no crean notificación ni push, aunque cambie el post, pase el tiempo, la primera esté leída o borrada, o su push se haya suprimido por silenciado. |
| D4 | El emisor manda el texto visible del post. notification-service lo normaliza y lo corta a 100 caracteres; la regla vive en un solo lugar. |
| D5 | El texto del post nunca sale a logs, traces ni métricas (ADR 0009). Sólo se guarda en la notificación y viaja en el push. |

---

## 3. Contrato de notification-service

### 3.1 Evento `post.mentioned`

`POST /internal/events`, con la misma autenticación y el mismo sobre que los demás eventos (spec 47, §4.1). Lleva dos campos más:

```json
{
  "eventId": "5a1c4c0e-8f5e-4b5e-9a39-2f0c1d1b7e11",
  "type": "post.mentioned",
  "occurredAt": "2026-11-17T12:00:00Z",
  "actorId": "<UUID del autor del post>",
  "actorUsername": "fran",
  "recipientId": "<UUID del usuario mencionado>",
  "target": { "type": "POST", "id": "<id del post que contiene la mención>" },
  "threadId": "<id del post raíz del hilo>",
  "preview": "Hola @martin, mirá esto"
}
```

- `target.type` tiene que ser `POST`. Otro valor responde `422`, igual que hoy para los tipos conocidos.
- `threadId` es obligatorio: string no vacío y sin sólo espacios, de hasta 64 caracteres (la misma regla que `target.id`).
- `preview` es obligatorio: string con al menos un carácter que no sea espacio y hasta 280 puntos de código, el máximo de un post.
- Si falta alguno de los dos, o no cumple, responde `422` y no guarda nada.
- En los demás tipos, `threadId` y `preview` se ignoran como cualquier campo extra y no se guardan.
- Las demás reglas no cambian: eventos propios ignorados, deduplicación por `eventId`, `503` ante fallas de Mongo o de índices.

### 3.2 Preview

notification-service guarda el preview ya normalizado:

1. Reemplaza cada secuencia de espacios en blanco (incluidos los saltos de línea) por un espacio y recorta los extremos.
2. Si quedan más de 100 puntos de código, se queda con los primeros 99 y agrega `…`, para un total de 100.

Se cuentan puntos de código, como cuenta post-service el límite de 280. Un emoji compuesto puede quedar partido en el borde: es una limitación aceptada. Se guarda sólo el preview cortado, nunca el texto completo.

### 3.3 Una vez por autor e hilo

- Clave: `(recipientId, actorId, threadId)`, sólo para `post.mentioned`.
- Si ya existe una notificación de mención con esa clave, borrada o no, el evento responde `202` sin insertar, sin modificar la existente y sin push.
- Tiene que ser atómico: dos eventos simultáneos con la misma clave dejan una sola notificación y un solo push. El índice de `eventId` ya resuelve los reintentos del mismo evento.
- Requisito de implementación (no de contrato): un índice único parcial filtrado por `type`, creado al arrancar y antes de insertar, como los demás. Es una excepción explícita a la regla "sin índices únicos" del AGENTS.md, que habla del agrupamiento de #263. Si el índice no se puede crear, responde `503`.
- El agrupamiento de 24 h de #263 no aplica a `post.mentioned`: una mención nunca actualiza otra notificación.

### 3.4 Push

- Título: `Nueva mención`. Cuerpo: `{actorUsername} te mencionó: {preview}`.
- `data`: `notificationId`, `targetType` (`POST`) y `targetId`, igual que las interacciones. La app ya sabe abrir ese destino.
- Silenciado y falta de Social: como hoy en `/internal/events` (D2). La regla de §3.3 cuenta desde que se crea la notificación, no desde que el push se entrega.

### 3.5 Lectura

`GET /notifications` agrega `preview` a cada ítem: el preview guardado en las menciones y `null` en los demás tipos y en los documentos anteriores. Los demás endpoints no cambian.

### 3.6 Privacidad

Ningún log, span, métrica ni mensaje de error incluye el preview ni `threadId`. Los mensajes de log siguen siendo plantillas fijas (ADR 0009 y la regla de logs del AGENTS.md).

---

## 4. Lo que tiene que mandar el emisor (#108)

Requisitos para quien haga Menciones a usuarios. No se implementan en este corte:

- Un evento por cada usuario mencionado que exista, sin repetir dentro del mismo post.
- No emitir por autor mencionándose a sí mismo, a usuarios dados de baja ni a destinatarios que bloquearon al autor (regla de spec 65).
- Emitir por outbox, en la misma transacción que crea el post, la respuesta o la cita, como `post.replied` y `post.quoted`.
- `target.id`: el post donde está la mención.
- `threadId`: el post raíz del hilo. Para un post original o una cita es el mismo post; para una respuesta, la raíz de su cadena. Hoy los posts sólo guardan el padre inmediato (`referencedPostId`): calcular o guardar la raíz es parte de #108.
- `preview`: el texto como lo escribió el autor, sin escapar HTML. post-service guarda el contenido escapado.
- Hoy no existe la edición de posts. Si se agrega, volver a emitir para el mismo hilo no genera otra notificación (§3.3).

## 5. App (udesa-x-mobile)

- El tipo `Notification` suma `preview: string | null`. Si falta, se trata como `null`.
- Texto de la fila para `post.mentioned`: `{actorUsername} te mencionó`. Debajo, el preview en texto secundario, en hasta dos líneas. El nombre accesible de la fila incluye el preview.
- Tocar la fila hace lo mismo que con los `POST` de hoy: marca leída y abre `/post/{target.id}`.
- El push no necesita código nuevo: ya abre `targetType: POST`. Se cubre con tests.
- Los ítems sin preview se ven igual que hoy.

---

## 6. Alcance

- notification-service: modelo y validación del evento, preview, regla de §3.3 con su índice, push, `preview` en la lectura, tests y README/AGENTS.md.
- udesa-x-mobile: tipo, texto, fila con preview, tests y README si describe los tipos de notificación.
- udesa-x: esta spec y una fila `post.mentioned` en la tabla de eventos de la spec 65 que apunte acá.

## 7. Fuera de alcance

- Detectar `@handle`, resolver usuarios, calcular el hilo y emitir el evento (#108).
- Mostrar menciones como links en los posts (#111).
- El texto de `post.quoted` en la app: hoy no se muestra. Es un hueco previo, aparte de esta historia.
- Cambiar la regla de silenciado de #44, las preferencias de notificación (#49) y el push en iOS.

## 8. Dependencias, riesgos y rollback

- **Dependencia:** la historia no se puede probar de punta a punta hasta que #108 emita el evento. Mientras tanto se valida mandando `post.mentioned` directo a `/internal/events`.
- **Índice nuevo:** se crea solo en Mongo al arrancar; si falla, la recepción responde `503`, igual que con los índices actuales.
- **Rollback:** revertir el código. Una versión anterior descarta `post.mentioned` (`202` sin guardar) e ignora el campo `preview` de los documentos ya guardados. El índice parcial no afecta a los otros tipos.

## 9. Criterios de aceptación

| ID | Criterio | Origen |
|---|---|---|
| AC.1 | Un `post.mentioned` válido responde `202`, se guarda una notificación y `GET /notifications` la devuelve con `type`, `target` `POST` y `preview`. | CA.1 |
| AC.2 | Preview: 100 puntos de código se conservan; 101 quedan en 99 más `…`; espacios y saltos de línea se colapsan; 280 se aceptan y 281 responden `422`. | CA.1, D4 |
| AC.3 | Sin `threadId` o sin `preview`, vacíos, sólo espacios, `threadId` de más de 64 o `target` que no sea `POST`: `422` y nada guardado. | 3.1 |
| AC.4 | El push de una mención nueva tiene título `Nueva mención`, cuerpo `{handle} te mencionó: {preview}` y `data` con `notificationId`, `POST` y el id del post. | CA.1 |
| AC.5 | Si el destinatario silenció al autor, o Social falla, no hay push y la notificación queda. | CA.2, D2 |
| AC.6 | Una segunda mención con el mismo `(destinatario, autor, threadId)` responde `202` sin notificación nueva ni push, aunque cambie el `target`, pase más de un día o la primera esté leída, borrada o con el push suprimido. Distinto autor, hilo o destinatario sí notifica. Dos eventos simultáneos con la misma clave dejan una sola. | CA.3, D3 |
| AC.7 | Reintentar el mismo `eventId` sigue respondiendo `202` sin duplicar. Los demás tipos devuelven `preview: null`, ignoran `threadId`/`preview` y conservan el agrupamiento de #263. | 3.1, 3.5 |
| AC.8 | El texto del preview y el `threadId` no aparecen en logs, spans ni métricas en ninguno de los caminos (aceptado, `422`, push, silenciado). | D5 |
| AC.9 | En la app, una mención muestra `{handle} te mencionó` y su preview; tocarla marca leída y abre `/post/{id}`; tocar su push abre el mismo post. Una notificación sin preview se ve igual que hoy. | CA.1, #155 |
| AC.10 | Las suites y gates de cobertura de notification-service y udesa-x-mobile quedan en verde. | DoD |

## 10. Validación

- **notification-service:** `ruff check app tests`, `ruff format --check app tests`, `pytest tests/unit --cov=app --cov-fail-under=85` y `pytest tests/integration` (con MongoDB). La concurrencia de AC.6 y el índice se prueban en integración.
- **udesa-x-mobile:** `npm run lint`, `npm run typecheck`, `npm run test:coverage` y `npm run test:component`.
- **Smoke local:** notification-service levantado con el gateway de push falso; un `post.mentioned` por `curl` a `/internal/events`, otro repetido en el mismo hilo y uno con preview largo; `GET /notifications` muestra una sola mención con el preview cortado.

Queda pendiente, explícitamente, el E2E con push real hasta que exista #108: mencionar desde la app, recibir el push y abrir el post.

## 11. Impacto en documentación

- notification-service: `README.md` (evento `post.mentioned`, preview, regla por hilo) y `AGENTS.md` (índice nuevo como excepción, agrupamiento que no aplica, preview fuera de logs).
- udesa-x: fila `post.mentioned` en la tabla de eventos de `65-base-de-notificaciones.md` y entrada en el índice de specs si existe.
- udesa-x-mobile: `README.md`, si describe los tipos de notificación.
