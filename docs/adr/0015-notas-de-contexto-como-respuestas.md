# ADR 0015: Notas de contexto como respuestas redactadas con IA

- Estado: Propuesto: decisiones de Fede (27/11/2026), pendiente de revisión del equipo. Implementación en curso con flags apagados.
- Issue: #285, parte de #279.
- Implementación: rama `feat/285-notas-contexto` en udesa-x y las ramas homónimas de post-service, ai-service y udesa-x-mobile.

## Contexto

Verificar ya está en producción ([ADR 0014](0014-verificar-con-modo-explicito-y-workers-aislados.md)),
pero su resultado queda en quien verificó. La Propuesta IA v2 lo cierra con una nota de contexto
pegada al post, con una nota activa por post. Eso abre preguntas sin dueño: quién gana si dos
personas proponen, quién la baja si está mal y qué hace el autor del post. El detalle del diseño
está en la [spec](../superpowers/specs/2026-11-27-notas-de-contexto-design.md).

## Decisión

- **La nota es una respuesta común** (`REPLY`) del usuario que verificó, con el campo
  `aiNote: {sources, edited}`. No hay nota pegada al post ni «una nota activa por post». Quien
  publica es responsable; la moderación es la de cualquier respuesta. Publicar sobre un post
  borrado responde 404 `draft_not_found`, y un retweet se resuelve al post original (se publica
  en el `postId` del borrador).
- **Borrador a pedido** (botón «Sugerir respuesta»), no automático, coherente con el modo
  explícito de ADR 0014.
- **La verificación vive en memoria de ai-service**: 30 min, hasta 1.000 entradas, atada al `sub`
  del usuario, con un borrador por `verificacion_id` (hasta 3 intentos de borrador). El texto
  base y las fuentes nunca vienen de la app. Deja de servir con más de una réplica; entonces se
  pasa a resultado firmado (HMAC).
- **La ruta `POST /internal/posts/:id/context-notes/drafts` exige, en este orden, el flag, una
  API key dedicada (`CONTEXT_NOTES_API_KEY`) y el JWT del usuario**, porque el cluster es
  compartido y no hay NetworkPolicy. La key debe cumplir `/^[A-Za-z0-9._~+\/=-]{32,512}$/`
  (se genera con `openssl rand -hex 32`; `"` y `\` romperían el Secret YAML que arma `envsubst`).
  post-service acepta esa key sólo en la ruta de borradores; ai-service guarda sólo esa key
  (Secret `ai-service-context-notes`), nunca la `INTERNAL_API_KEY` compartida. La ruta nunca
  entra al allowlist del Gateway. ai-service no tiene cliente de publicación.
- **Origen de las afirmaciones:** con `post_id`, Verificar extrae afirmaciones **sólo del post**
  (prompt `verificar-extractor-v2`; la pregunta del usuario no aporta afirmaciones), así ninguna
  afirmación ajena al post termina en una respuesta «Redactada con IA» a ese post. Sin `post_id`
  no cambia.
- **Marca «Redactada con IA»** y, si el texto cambió (`edited = text !== draft.text` tras
  `trim`), «Redactada con IA · editada por @usuario». Nunca hay marca sin al menos una fuente.
- **Sólo cuentas públicas** proponen notas (403 `private_account`).
- **Límites:** 5 notas publicadas por usuario por día en post-service, como tope blando; en el
  Gateway, el borrador no cobra cuota del asistente (cada verificación da un borrador y ya tiene
  tope de 10/día) y la publicación tiene 10 por usuario por hora.
- **Flags apagados por defecto:** `CONTEXT_NOTES_ENABLED`, `NOTES_ENABLED` (`AI_NOTES_ENABLED`),
  `ASSISTANT_NOTES_ENABLED` y `EXPO_PUBLIC_ASSISTANT_NOTES_ENABLED`. Orden de activación:
  post-service, ai-service, Gateway, app.

## Alternativas descartadas

- **Nota pegada al post:** exige reglas nuevas de unicidad y moderación.
- **Respuesta precargada sin borrador en el servidor:** no cumple el borrador con vencimiento ni
  la ruta de publicación de #285.
- **Resultado firmado (HMAC) que reenvía la app:** sobrevive reinicios, pero suma un secreto
  nuevo; queda para cuando haya más de una réplica.
- **Guardar cada verificación en post-service:** una escritura por verificación aunque nadie la use.

## Consecuencias y validación

Con los flags apagados nada cambia para los clientes actuales. Si el pod de ai-service se reinicia
dentro de los 30 min, el usuario tiene que volver a verificar. El tope de 5 notas por día es
blando: no es una garantía transaccional. Cada repo prueba su parte con tests; la activación en
producción sigue el orden indicado y se valida con el smoke de cada servicio antes de pasar al
siguiente.
