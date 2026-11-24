# ADR 0013 — Cuotas del asistente en Redis persistente

Estado: aceptado por Fran el 24/11/2026 para Redis dedicado con persistencia; implementación en PR, no desplegada. Relacionado: #284, #286 y ADR 0003.

## Contexto

#284 establece 20 consultas por usuario por día, con hasta 10 verificaciones. El rate limiting por IP existente en memoria no cumple ese presupuesto por usuario al reiniciar o replicar Gateway. Fran eligió Redis dedicado con persistencia frente a aceptar reinicios del contador en memoria. Este uso específico reemplaza la ausencia de Redis descrita históricamente en ADR 0001; no mueve datos propios de Identity/Post/Social a Redis.

## Decisión e implementación

- Gateway verifica firma JWT y sesión en Identity en cada solicitud, sin caché. Sólo usa el `sub` autenticado para la cuota; nunca headers ni IDs del cliente.
- Redis es privado, una réplica StatefulSet con PVC, AOF y `appendfsync always`. No es una cola ni almacena publicaciones, preguntas, JWT o respuestas. Sólo UUID, contadores y vencimiento.
- Un script Lua consulta TIME de Redis, aplica días calendario UTC y comprueba/incrementa atómicamente total 20 y subcupo 10. La clave vence a medianoche UTC. Las solicitudes rechazadas por límite no incrementan contadores.
- Tanto Explorar como la búsqueda semántica pública consumen total; las tools privadas de AI no cobran otra admisión Gateway. el adaptador soporta el subcupo de Verificar, cuya ruta sigue pendiente de #285. El cliente no puede autoidentificar una solicitud como otra modalidad.
- Se cobra una admisión antes del POST al agente. Cancelaciones/fallas posteriores no reembolsan el cupo: evita reintentos ambiguos y protege presupuesto. Nunca se repite automáticamente el POST.
- Redis caído, lleno o sin permisos produce 503 antes del modelo. No hay fallback a memoria. Límite agotado produce 429 claro y Retry-After hasta el próximo día UTC.
- ACL permite sólo las operaciones de cuota sobre `ai:quota:*`; no permite acceder a datos ajenos ni administrar Redis. Contraseña y URL provienen de Secrets.
- Route flag `ASSISTANT_ENABLED=false` por defecto. SSE utiliza transporte con deadline de 50 s, backpressure, cancelación al desconectar/drain y límite de 512 KiB; el agente conserva su máximo de 45 s.

## Recursos y operación

Redis agrega un pod, un Service, un Secret y un PVC de 1 GiB dentro de tds-group-2. Requests 100m/128Mi; limits 250m/256Mi. Con la fotografía del 24/11, Redis y AI ocuparían los dos pods libres; volver a verificar quota antes de aplicar. Elegir StorageClass real y una imagen oficial por digest al preparar el despliegue. No asumir que una NetworkPolicy se cumple sin verificar soporte CNI.

El operador aplica los recursos Redis, después de revisión; CD del Gateway sigue aplicando únicamente sus recursos de servicio. Ningún workflow aplica Namespace, Ingress, ServiceAccounts, StatefulSets ni PVC. No se comparte el rol IAM de Post; Redis no requiere permisos de Bedrock/SQS.

AOF/PVC preserva contadores ante reinicio normal. No se promete disponibilidad con una réplica ni recuperación ante pérdida/corrupción del volumen. No borrar el PVC ni arrancar un Redis vacío para sortear la cuota: detener asistente y recuperar estado antes de reactivar.

## Validación y cierre

Pruebas de concurrencia entre dos clientes, rechazo 21/11, aislamiento de usuarios, ACL real, expiración y reconexión. Probar también reinicio real del servidor usando el mismo AOF/PVC. Cerrar #284 sólo tras permisos Haiku runtime, búsqueda semántica #281, revisión/merge, despliegue, pruebas JWT/SSE/cuotas y evidencia de extremo a extremo. Este ADR no acredita ese cierre.
