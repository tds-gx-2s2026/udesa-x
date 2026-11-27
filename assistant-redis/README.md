# Redis privado sin persistencia

Decisión actualizada por la cátedra el 25/11: sin PVC, AOF ni snapshots; un reinicio de Redis resetea las cuotas del día. Reiniciar sólo Gateway no las resetea. Ver [ADR 0013](../docs/adr/0013-cuotas-del-asistente-en-redis-persistente.md).

Después de review/merge, ejecutar `Assistant Redis Deploy` desde main. Configurar GitHub Secret `ASSISTANT_REDIS_PASSWORD` (64 caracteres hex aleatorios) y variable `ASSISTANT_REDIS_IMAGE` (imagen oficial por digest). El workflow aplica sólo Secret, Deployment y Service propios en tds-group-2. No aplica Namespace, Ingress, ServiceAccount, NetworkPolicy ni PVC. La NetworkPolicy preparada sigue requiriendo un operador y verificación CNI.

Configurar el Secret del Gateway `ASSISTANT_REDIS_URL` como `redis://gateway:<password>@assistant-redis:6379/0`, usando la misma contraseña; no imprimirla ni pegarla en PRs. Mantener `ASSISTANT_ENABLED=false` hasta probar AI/IRSA/Haiku y las integraciones.

Redis usa una réplica Recreate y emptyDir en memoria, con AOF/snapshots deshabilitados. Verificar quota antes de desplegar: Redis más AI ocupan los dos pods libres de la auditoría anterior. Probar límite 20/21 y que recrear Redis habilite otra vez el cupo; no presentar ese reset como persistencia. Para rollback deshabilitar el asistente; las demás rutas no dependen de Redis.

API Gateway CI sólo corre en pushes que tocan sus paths, para que un merge de docs no redespliegue el Gateway. Por eso el deploy de Redis exige CI verde del último commit de main que tocó esos paths: los commits posteriores no cambian nada de lo que CI valida ni de lo que se despliega.
