# ADR 0011: Generación de embeddings por SQS con IRSA

- Estado: elección funcional y de tecnología confirmadas por Fran el 23/11/2026; implementación en PR y despliegue pendientes.
- Issue: #277; modifica el mecanismo de procesamiento de #281.

## Contexto

Post ya guarda las publicaciones sin esperar a Bedrock. El job actual busca pendientes cada minuto. Se requiere demostrar una cola real en producción y CI. Fran eligió generación de embeddings como flujo y confirmó «SQS con IRSA» en la conversación. No se migra telemetría ni notificaciones.

## Decisión

- SQS Standard con cola de fallidos (DLQ), entrega al menos una vez y sin depender del orden. No se promete una única invocación/cobro de Bedrock ante caídas.
- Post conserva la propiedad de los datos. Productor y consumidor viven en su repo; inicialmente son tareas de fondo del mismo pod, manteniendo una réplica. No se crea un servicio que lea la base de otro.
- `embeddingPending` se guarda junto con el post en una única escritura y actúa como outbox embebido. El publicador busca pendientes aún no entregados y registra la entrega sólo tras la confirmación de SQS. Una caída entre ambas operaciones puede duplicar el mensaje, pero no pierde el pendiente.
- El mensaje versionado contiene identificadores, no texto ni credenciales. El consumidor relee el post, comprueba elegibilidad y reclama una lease atómica antes de procesar; la escritura del vector sigue siendo condicional al contenido y al estado vigente.
- Al activar SQS se desactiva el recorrido de generación directa del job anterior; se conserva el marcado de posts históricos. Sin configurar cola se mantiene el mecanismo previo para un rollout compatible.
- El mensaje se elimina sólo tras guardar el resultado o comprobar un caso terminal (ya procesado, borrado/inexistente o rechazo de contenido confirmado). Fallas transitorias quedan sin confirmar y SQS las reentrega. Mensajes inválidos o fallos repetidos llegan a la DLQ; su inspección/redrive manual sigue disponible. Decisión confirmada por Fran el 24/11: reconciliar automáticamente los posts vivos todavía pendientes publicados hace 30 minutos o más, excluyendo leases activas, y volver a publicarlos por el outbox. La DLQ se conserva para diagnóstico.
- Visibility timeout mayor que el tiempo acotado de procesamiento. Lease recuperable ante caída. Un duplicado activo no se confirma como completado.
- Permisos SQS limitados al ARN de la cola; IRSA con identidad específica de Post. No ampliar el rol compartido de S3 a todos los pods. Credenciales de emulador sólo en local/CI; producción usa la cadena IRSA del SDK.
- Cola principal con retención de 14 días y DLQ de 14 días; maxReceiveCount 5, visibilidad por defecto 180 s; el consumidor por lotes de hasta diez mensajes solicita 900 s y toma leases de 600 s para cubrir el aislamiento de rechazos, con llamadas Bedrock acotadas a 30 s. El reconciliador recupera trabajo pendiente aunque su mensaje haya vencido o haya llegado a la DLQ; no recupera posts borrados ni permite dos dueños de una lease activa.

## Alternativas descartadas

- RabbitMQ: añade operación de un broker con estado al cluster compartido.
- Publicar desde el controller sin pendiente durable: puede perder trabajo entre guardar y publicar.
- Poner el texto completo del post en SQS: duplica datos de usuario y permite procesar una versión obsoleta.
- Sustituir el pending por una cola en memoria: no sobrevive a reinicios ni demuestra el broker requerido.

## Consecuencias y validación

Pruebas unitarias, productor/consumidor contra emulador SQS y MongoDB real en CI; interrupción/reintento, duplicados, fallos de persistencia y borrado concurrente. Preparar infraestructura y políticas revisables; no aplicar Namespace/Ingress ni desplegar con credenciales vencidas. #277 permanece abierto hasta evidencia EKS/SQS real. Actualización 23/11: sesión renovada, SQS y DLQ creadas; rol dedicado con boundary y políticas revisadas creado tras autorización explícita de Fran. Prueba CLI de entrega aprobada. Actualización 24/11: la cátedra creó post-service-sa con el rol dedicado correcto. Siguen pendientes revisión/merge y prueba IRSA desde EKS. No recrear recursos que ya existen.

Rollback: detener consumidor/publicador, retirar configuración SQS y restaurar el job anterior; los `embeddingPending` sin vector siguen siendo recuperables. La cola y DLQ no se borran automáticamente.

Actualización 25/11: se agregaron y verificaron los tags IAM group=tds-group-2 en los roles Post y AI, indicados por la cátedra. La ServiceAccount AI también está creada y verificada. La prueba runtime permanece pendiente del despliegue revisado.

### Ajuste confirmado el 25/11
Fran confirma recuperación a los 90 minutos en lugar de 30, siguiendo la revisión: cinco recepciones de 900 s pueden consumir 75 minutos. Se conserva exclusión de leases activas y DLQ para diagnóstico. Post registra conteos saneados de reconciliación y drena hasta diez lotes por ciclo, acotando trabajo y apagado.
