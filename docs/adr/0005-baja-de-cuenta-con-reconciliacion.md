# ADR 0005: La baja de cuenta se propaga con reintentos, no con una transacción entre servicios

- Estado: aceptada
- Decidida: 2026-09-20, en la spec de baja de cuenta
- Escrita: 2026-10-02

## Contexto

Los datos de un usuario están en tres bases distintas: identity, social y post. No hay una transacción que las abarque a todas.

Identity ya marcaba la cuenta como eliminada, pero no avisaba a nadie. La cuenta seguía apareciendo en el feed, en los seguidores y en los hilos.

## Decisión

- Cuando alguien borra su cuenta, identity la marca como eliminada y la baja queda confirmada. Nunca se revierte porque otro servicio esté caído.
- Identity les avisa a social y a post por HTTP, en rutas `/internal` con API key (ver [ADR 0004](0004-llamadas-internas-por-http-con-api-key.md)), y guarda por separado qué servicio confirmó.
- Cada 60 segundos, un proceso busca los avisos que quedaron pendientes y los vuelve a mandar. A eso le decimos reconciliación. El intervalo es configurable.
- Social borra los follows en las dos direcciones y conserva los bloqueos. Post saca los posts del usuario del feed y, en los hilos, muestra al autor como `[Usuario eliminado]`.

Es consistencia eventual: identity confirma la baja enseguida, y social y post quedan al día cuando reciben el aviso.

## Alternativas descartadas

- Revertir la baja en identity si falla el aviso a otro servicio.
- Un broker de mensajes o un outbox (guardar los eventos en una tabla y publicarlos después): no teníamos esa infraestructura.
- Que cada servicio le pregunte a identity por las bajas pendientes, o guardar los fallos en una tabla aparte. Elegimos la reconciliación.

## Consecuencias

- Hasta que llega el aviso, la cuenta borrada puede seguir viéndose en social o en post.
- Cuando social y post vuelven a responder, la baja se completa sola, sin que nadie haga nada.
- Si se agrega un servicio que guarda datos de usuarios, hay que sumarlo a los servicios que identity avisa.

Fuentes: la spec [#9](../specs/9-eliminacion-de-cuenta.md) (decisiones D1 a D3) y los PRs [identity-service#41](https://github.com/tds-gx-2s2026/identity-service/pull/41), [post-service#32](https://github.com/tds-gx-2s2026/post-service/pull/32) y [social-service#16](https://github.com/tds-gx-2s2026/social-service/pull/16).
