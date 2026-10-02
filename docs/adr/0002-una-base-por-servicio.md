# ADR 0002: Cada servicio tiene su base: PostgreSQL para identity y social, MongoDB para post

- Estado: aceptada
- Decidida: 2026-08-08, en la propuesta de arquitectura, y se mantuvo al implementar
- Escrita: 2026-10-02

## Contexto

El enunciado pide al menos dos tipos de base de datos. Además, en microservicios cada servicio tiene que ser dueño de sus datos para poder cambiar y desplegarse solo.

## Decisión

- Ningún servicio lee ni escribe la base de otro: lo que necesita, lo pide por API. Los ids de usuario que guardan social y post vienen de identity y no tienen FK.
- identity-service usa PostgreSQL porque sus datos tienen estructura fija y relaciones. El email y el nombre de usuario tienen que ser únicos aunque lleguen dos registros a la vez, y las sesiones y los tokens dependen del usuario.
- social-service usa PostgreSQL. Los follows y los bloqueos son relaciones entre usuarios, y la base controla sus reglas:
  - no puede haber follows repetidos;
  - nadie se puede seguir a sí mismo;
  - un bloqueo borra los follows en las dos direcciones en la misma transacción.
- post-service usa MongoDB. Un post puede ser original, repost o respuesta, puede tener imágenes o no, y guarda sus likes. Todo eso entra en un solo documento, sin que todos los posts tengan los mismos campos.

El detalle de tablas y colecciones está en [datos.md](../datos.md).

## Alternativas descartadas

- Una sola base compartida: rompe la independencia entre servicios.
- Todo en PostgreSQL: podría guardar los posts, pero el enunciado pide dos tipos de base y el modelo de documentos encaja mejor con los posts.

## Consecuencias

- No hay joins ni transacciones entre servicios. Lo que cruza servicios se resuelve con llamadas HTTP y, en la baja de cuenta, con reconciliación ([ADR 0005](0005-baja-de-cuenta-con-reconciliacion.md)).
- Cada servicio maneja los cambios de su esquema: Flyway en identity, Alembic en social y scripts de migración en post.

Fuentes: la propuesta de arquitectura del 8 de agosto (secciones 4 a 6) y las migraciones de cada servicio.
