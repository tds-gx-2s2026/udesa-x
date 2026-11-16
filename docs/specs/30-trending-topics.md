# #30 Trending Topics

Estado: alcance de privacidad y ubicación en Buscar acordados con Fran el 07/11/2026. Implementación en ramas de trabajo, pendiente de revisión y validación nativa/productiva.
Relevamiento: 07/11/2026. Historia: [#30](https://github.com/tds-gx-2s2026/udesa-x/issues/30), BACK #114, FRONT #117. Los tres issues representan 3 SP en total.

## Requisito confirmado

- Contar publicaciones con cada hashtag en las últimas 24 horas.
- Mostrar hasta 10 hashtags, ordenados por popularidad, y su cantidad de posts.
- Actualizar al menos cada 15 minutos.

## Base existente verificada

Se revisaron copias de `main`: Post `dbfe6e36f63bd601234939c1203494c72b140b86` y Mobile `ab1266bd40cbdc7294aba4d3cdd0d501a6c6ab75`.

- Post almacena `hashtags` normalizados y sin repeticiones por publicación. Usa Unicode NFC y minúsculas, conservando acentos.
- Los tipos con contenido propio son ORIGINAL, REPLY y QUOTE. RETWEET tiene hashtags vacíos; no debe incrementar artificialmente el conteo del original.
- Existe búsqueda por hashtag con paginación y controles de visibilidad: `GET /posts/search?hashtag=...`.
- MongoDB tiene índices de hashtag/fecha y de fecha de publicación. Evaluar el plan de ejecución del agregado antes de agregar índices.
- Post obtiene perfiles de Identity y decisiones de visibilidad de Social mediante clientes existentes. El listado por lote de Identity admite `isPrivate` opcional: su ausencia no prueba que una cuenta sea pública.
- Mobile ya tiene `/hashtag/[tag]` y `searchPostsByHashtag`; no requiere crear otro buscador.
- El Gateway tiene una ruta genérica `/posts/:id`. Una futura ruta de trending debe declararse antes y excluirse de la expresión genérica, siguiendo feed/search/bookmarks.

## Decisiones de implementación

| Tema | Propuesta | Alternativa / implicación |
| --- | --- | --- |
| Privacidad | Contar exclusivamente autores públicos y visibles para el solicitante; respetar bloqueos | Contar solo autores seguidos cambia el ranking a tendencias de la audiencia del feed |
| Fallos de dependencias | Devolver 503 ante fallo de Identity/Social; excluir perfiles ausentes o sin visibilidad | No servir un ranking parcial como si fuera completo |
| Actualización | Recalcular al consultar; Mobile refresca al abrir, al volver a primer plano y cada 15 minutos mientras está visible | Snapshot periódico requiere invalidar borrados, cambios de privacidad y bloqueos antes de servirlo |
| Desempates | Conteo descendente y hashtag ascendente con orden estable | Otro criterio requiere especificarlo y testearlo |
| Ventana | `[ahora - 24 h, ahora]`, usando un único instante UTC por cálculo | Definir explícitamente ambos límites evita contar publicaciones futuras |
| Tipos | Contar texto propio de ORIGINAL, REPLY y QUOTE; una vez por hashtag por post | Excluir respuestas sería una restricción nueva |
| UI | Sección «Tendencias» en Buscar cuando no hay una consulta escrita; tocar abre el hashtag existente | Pantalla dedicada implica otro punto de navegación |

Nunca reutilizar un resultado entre usuarios sin volver a aplicar autorización. Filtrar solo después de elegir el top 10 puede omitir tendencias válidas: primero se determina el conjunto elegible y luego se ordena y limita.

## Contrato implementado

`GET /api/posts/trending`, autenticado. Upstream: `GET /posts/trending`.

```json
{
  "items": [{ "hashtag": "udesa", "postsCount": 12 }],
  "generatedAt": "2026-11-07T15:00:00.000Z"
}
```

- Entre 0 y 10 elementos. Lista vacía es un resultado válido.
- No expone autores ni IDs de publicaciones. Los conteos también requieren autorización.
- Sin parámetros de identidad del cliente. Identidad confiable provista por el guard.
- `Cache-Control: private, no-store` si el resultado depende del solicitante.
- Mantener los contratos vigentes de 401 y 503 y el rate limit del Gateway.

## Secuencia y evidencia requerida

1. Alcance acordado: posts públicos, respetando bloqueos, sección en Buscar.
2. BACK: repositorio MongoDB para conteos, servicio de elegibilidad/ranking y controlador autenticado; respetar Controller → Service → Repository.
3. Gateway: allowlist y tests de método/ruta, sesión revocada y protección de rutas internas.
4. FRONT: adaptación del contrato y sección con carga, vacío, error/reintento y refresco con limpieza del temporizador; navegación existente al hashtag.
5. Integración con MongoDB real y validación de Mobile contra servicios reales.

| Criterio | Evidencia prevista |
| --- | --- |
| CA.1: últimas 24 h | MongoDB: posts dentro/fuera, límites exactos, futuros, hashtags repetidos/normalizados, posts borrados y autor eliminado |
| CA.2: top 10 y cantidad | Más de 10 candidatos, empates, lista vacía, conteos por publicación y presentación Mobile |
| CA.3: actualización | Reloj controlado: nuevos posts, salida de ventana, consulta posterior y refresco de Mobile a los 15 min |
| Autorización | Cuentas públicas/protegidas, bloqueos en ambas direcciones, cambio de privacidad, fallo de Identity/Social, usuario sin sesión |
| Integración | Gateway → Post → Mongo/Identity/Social y navegación desde tendencia al hashtag |

## Implementación y verificación local

- Backend: agregado MongoDB por autor/hashtag, elegibilidad antes del top 10 y controlador autenticado. Sin caché entre requests ni usuarios. Identidad y visibilidad se consultan nuevamente en cada pedido.
- Un fallo de Identity o Social conserva el error del cliente existente (503); no se devuelve un ranking parcial como si fuera completo. Un autor sin perfil público explícito o sin permiso queda fuera.
- Mobile: sección en Buscar, carga/vacío/error/reintento, navegación al hashtag, refresco cada 15 minutos mientras tiene foco, y al volver al primer plano. Descarta respuestas viejas y retira el temporizador al salir.
- Gateway: GET `/api/posts/trending`; la ruta se reserva para impedir DELETE mediante el matcher genérico de posts.
- Post: 715 pruebas pasan, cobertura global 96.63% statements / 92.19% branches / 95.10% functions / 97.40% lines. Build y lint pasan.
- MongoDB 8.2.6 temporal: 130 pruebas de integración pasan. La prueba nueva incluye extremos de ventana, posts futuros, duplicados por post, replies/quotes, reposts, borrados y autor eliminado.
- Gateway: 310 pruebas unitarias y 73 de integración pasan; cobertura global por encima de 85% en las cuatro métricas. Lint y build pasan.
- Mobile: 938 pruebas pasan y 11 quedan omitidas por la configuración existente. TypeScript y lint pasan. Gate unitario aprobado: 97.22% statements / 91.65% branches / 97.92% functions / 98.37% lines. Se agregaron además pruebas focalizadas de segundo plano y descarte de respuestas viejas.

Estos números son evidencia local; no prueban CI remoto ni despliegue. No se ejecutó emulador/dispositivo ni el recorrido completo contra producción. Mantener #30/#114/#117 abiertos hasta cumplir la Definition of Done.

## Límite operativo

El primer corte lee los conteos de las últimas 24 horas y comprueba los autores candidatos con lotes Identity de 100 y concurrencia Social de 8. No precalcula snapshots ni agrega infraestructura de cron. El costo crece con la cantidad de autores candidatos: medir latencia y plan Mongo con volumen representativo antes de darlo por validado para carga real. Cualquier optimización posterior debe conservar la reevaluación de privacidad y bloqueos.
