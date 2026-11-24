# Redis privado para cuotas del asistente

Templates revisables para el operador, no aplicados por CD. Decisión: [ADR 0013](../../docs/adr/0013-cuotas-del-asistente-en-redis-persistente.md).

Antes de aplicar: revisar quota actual, StorageClass/PVC y soporte NetworkPolicy con la cátedra. Redis más AI consumen los dos pods libres en la auditoría del 24/11. No crear Namespace/Ingress ni ampliar permisos del usuario del grupo.

1. Elegir `REDIS_IMAGE` oficial por digest y `REDIS_STORAGE_CLASS` existente. La prueba local utilizó Redis 8.2.3 con AOF y fsync always; CI utiliza la rama 8.2.
2. Generar `ASSISTANT_REDIS_PASSWORD` aleatoria de 64 caracteres hexadecimales, fuera del repo/logs. Ese formato evita escapes peligrosos en la ACL/URL/YAML. Completar ambos templates con envsubst y sólo las variables nombradas; revisar la estructura sin imprimir el secreto.
3. El operador aplica Secret, Service, NetworkPolicy, StatefulSet/PVC exclusivamente en tds-group-2. Verificar pod Ready, PVC Bound y ACL. No ejecutar estos manifiestos con el workflow del Gateway.
4. Configurar el GitHub Secret `ASSISTANT_REDIS_URL` como `redis://gateway:<password>@assistant-redis:6379/0`, sin pegarlo en issues/PRs. Gateway lo recibe mediante su Secret existente. La contraseña no va en ConfigMap.
5. Mantener `ASSISTANT_ENABLED=false` hasta que AI/Haiku, #281, revisión y pruebas estén listas. Después habilitar la variable GitHub y desplegar un SHA revisado por el flujo existente.
6. Probar 20 solicitudes admitidas, 21 rechazada, dos usuarios independientes y continuidad tras reiniciar Gateway/Redis sin borrar el PVC. Comprobar desde otro workload que ACL/NetworkPolicy impiden acceso; no afirmar aislamiento de red sólo porque exista el objeto.

Persistencia: AOF `appendfsync always`, PVC ReadWriteOnce y estrategia StatefulSet. No purgar claves ni volumen para reparar un despliegue. Si Redis falla, Gateway devuelve 503 y no llama al modelo. Para rollback deshabilitar el asistente y conservar Redis/PVC/Secret; las otras rutas del Gateway no dependen de Redis.
