# ADR 0012: Agente Explorar de lectura y límites de ejecución

- Estado: alcance de lectura acordado en Propuesta IA v2; límites confirmados por Fran el 23/11/2026. Implementación en revisión.
- Issue: #284, parte de #279.
- Implementación: [ai-service #2](https://github.com/tds-gx-2s2026/ai-service/pull/2), sobre la base #1.

## Contexto

La propuesta v2 separa exploración de posts visibles y verificación web. Explorar
puede leer posts privados visibles para quien consulta, por lo que no debe tener
herramientas web ni publicación. #284 dejaba pendiente el máximo de vueltas. Fran
confirmó cuatro rondas de modelo, hasta tres herramientas por ronda y 45 segundos
totales por consulta, con devolución de posts sin resumen al alcanzar el límite.

## Decisión

- Orquestación dentro de ai-service. Sólo tres tools de lectura:
  `buscar_posts_semanticos`, `buscar_posts_texto`, `obtener_respuestas`.
- Validación del Bearer delegada a Identity como Post, sin distribuir JWT_SECRET
  a AI. Cada tool conserva el JWT del usuario y Post conserva la autorización y
  visibilidad de dominio; el modelo no puede elegir método, URL, headers o actor.
- Búsqueda semántica inicial para obtener evidencia/fallback; después como máximo
  cuatro llamadas al modelo, incluyendo reintentos/corrección. Hasta tres tools
  por ronda; lotes mayores se rechazan completos. 45 segundos totales y cancelación
  al desconectar, con timeouts subordinados para Identity, Post y Bedrock.
- No hay herramientas de escritura, web ni acceso a bases ajenas. Posts/resultados
  se tratan como datos no confiables. Citas/IDs se validan contra evidencia real;
  posts de salida se construyen en servidor y no desde objetos inventados por LLM.
- Al fallar el modelo/llegar a límites se entregan posts recuperados sin resumen,
  con aviso. Salida inválida se corrige una vez y luego se descarta; throttling o
  timeout se reintenta una vez con espera dentro del mismo presupuesto global.
- El endpoint privado `/ai/assistant` devuelve SSE. La ruta pública prevista
  `/api/ai/assistant` sigue pendiente de integración Gateway, cuotas y revisión.
  El agente queda apagado por defecto y sin despliegue productivo en esta entrega.

## Alternativas descartadas

- Dar web/publicación al mismo orquestador con acceso a posts protegidos: contradice
  la separación de herramientas/datos de la propuesta.
- Confiar sólo en el prompt para controlar tools o citas: no impide ejecutar una
  operación no permitida ni acredita una referencia.
- Reintentos o loops sin límite: costo y tiempo impredecibles.
- Publicar el puerto de AI para evitar integrar Gateway/cuotas: rompe la entrada única.

## Consecuencias y validación

El alcance no cubre #285 ni decide proveedor web, presupuesto global o criterio de
caché. Quedan pendientes #281 productivo, IRSA/Haiku, Gateway/cuotas y evaluaciones
reales/observabilidad. Tests con modelo simulado ejercitan permisos, aislamiento,
citas, deadlines y SSE; no prueban fidelidad semántica ni pass^3 con Haiku real.
La prueba con perfil Haiku y posts ficticios recibió 403 AccessDenied de la identidad
CLI; se comprobó fallback, sin modificar IAM ni acreditar acceso runtime desde EKS.

Contrato y runbook detallados en
[docs/explorar.md](https://github.com/tds-gx-2s2026/ai-service/blob/8686f2812aed37fe5fb12a9217e864188e4290bf/docs/explorar.md).
