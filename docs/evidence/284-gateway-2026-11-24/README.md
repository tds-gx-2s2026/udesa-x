# Gateway del asistente — verificación local 24/11/2026

No acredita producción ni permisos IRSA. Entorno aislado con Redis 8.2.3 compilado desde el release oficial, puerto loopback, directorio temporal, AOF habilitado y appendfsync always; sin datos de usuarios.

- Lint y build del Gateway aprobados.
- Unitarios con cobertura sobre el umbral de 85% en las cuatro métricas.
- 108 integraciones aprobadas, incluyendo Redis real y transporte SSE HTTP real.
- Dos clientes concurrentes, 40 admisiones solicitadas: exactamente 20 permitidas. Otra identidad conserva su presupuesto independiente.
- Diez verificaciones permitidas; la 11 se rechaza sin consumir cuota total. Las diez consultas restantes completan el total de veinte. Este ensayo es del adaptador, no una ruta pública Verificar.
- ACL equivalente a la plantilla de producción: permite el Lua de cuotas y rechaza SET fuera del prefijo.
- Cancelar cliente y evento de shutdown del Gateway cierran el upstream; el segundo emite error SSE terminal. SSE supera el timeout HTTP normal de prueba sin cortarse.
- Reinicio real de Redis: consumir veinte consultas, comprobar rechazo de la 21, detener Redis, arrancar otro proceso con el mismo directorio AOF y volver a consultar. Resultado: `persistedBudget: true`, sigue rechazando la consulta. No se borró el estado para reiniciar.
- Los manifiestos de Redis y los recursos/workflows Gateway pasan parseo YAML; no fueron aplicados. No se creó Redis en EKS ni se habilitó ASSISTANT_ENABLED.

Pendientes: revisión de otro integrante y CI del PR; StorageClass/PVC e identidad Haiku por operador; semantic-search #281; integración Mobile y pruebas productivas con JWT/cuotas/SSE. No cerrar #284 por estas pruebas locales.

Actualización 25/11: la prueba AOF anterior es histórica y no corresponde al despliegue elegido. Se verificó Redis con `appendonly no` y `save ""`: agotar 20 consultas, reconectar Gateway conserva el rechazo, reiniciar Redis en el mismo directorio vuelve a admitir consultas. Manifiestos actualizados a Deployment Recreate sin PVC y workflow manual propio (Secret/Deployment/Service). No acredita todavía despliegue EKS.
