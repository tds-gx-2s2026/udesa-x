# Propuestas de funcionalidades con IA

Issue: [#255](https://github.com/tds-gx-2s2026/udesa-x/issues/255) · Estado: borradores para validar con el tutor

El enunciado pide al menos una funcionalidad de IA acordada con el tutor. Preparamos tres alternativas. Cada PDF cubre el problema, el flujo de punta a punta, los servicios que cambian, los costos estimados, las evals y el comportamiento ante fallas. Una vez que el tutor elija, la propuesta elegida y su alcance mínimo se registran en #255, y la implementación tiene sus propias issues.

| Propuesta | Qué hace | Dónde vive | PDF |
|---|---|---|---|
| Feed «Para vos» y «Explorar con IA» | Fase 1: embeddings de los posts en MongoDB Atlas (índice vectorial) para recomendar posts según los likes, reposts y respuestas del usuario, sin llamar a un modelo en cada request. Fase 2: un agente que responde preguntas sobre lo publicado con herramientas de búsqueda de solo lectura y cita sus fuentes | post-service (feed y job de embeddings) y un `ai-service` nuevo para el agente. Bedrock: embeddings y un modelo chico | [PDF](https://drive.google.com/file/d/1uekgoQ5o7elPqXtCKkQOASj23ZQzTnrE/view) |
| Copiloto de moderación | Cuando una cuenta recibe denuncias, un modelo lee sus posts recientes y le muestra al moderador cuáles podrían violar las normas, con categoría, citas textuales y un resumen. Cada caso suma una «Severidad IA» para atender primero lo grave. La IA ordena y sugiere: suspender, borrar o descartar siempre lo decide una persona | social-service (evaluación de los casos), post-service (ruta interna con los últimos posts) y backoffice. Bedrock: Claude Haiku | [PDF](https://drive.google.com/file/d/1oxkzBD8G4hUy70hWj9kndWWGctVJqipi/view) |
| Texto alternativo de imágenes | Fase 1: cada imagen de un post recibe una descripción generada por un modelo con visión, que el lector de pantalla lee, que la app muestra con un botón «ALT» y que el autor puede corregir. Publicar no espera al modelo. Fase 2: la búsqueda de posts también encuentra lo que se ve o está escrito en las imágenes, y se marca el contenido sensible | post-service (job de descripción, edición y búsqueda) y mobile. Sin servicio ni base nuevos. Bedrock: Claude Haiku con visión | [PDF](https://drive.google.com/file/d/1sARo15JCrxH4kI6IT2CvZS__E3_lU1_Z/view) |

El PDF del feed «Para vos» reemplaza al link de la descripción de #255: la versión vigente es la de esta tabla. Las tres usan Amazon Bedrock. Antes de comprometer la implementación, hay que verificar los modelos disponibles en la cuenta del curso, sus permisos y los precios.
