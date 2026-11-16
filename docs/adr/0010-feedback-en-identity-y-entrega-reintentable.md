# ADR 0010 — Feedback en Identity con entrega de correo reintentable

Estado: aceptado por Fran el 14/11/2026 para #16. Implementación todavía no desplegada.

## Contexto

La historia pide un formulario autenticado, metadata de plataforma/versión/usuario, persistencia, correo a soporte y límite estricto por usuario. Identity ya posee usuarios, PostgreSQL, SMTP y migraciones Flyway. Crear otro servicio para este alcance agregaría despliegues y cuota sin una necesidad acordada.

## Decisión

Identity es dueño de feedback_reports. Mobile envía texto/plataforma/versión por el Gateway; Identity deriva el propietario de la sesión. Un lock de la fila de usuario serializa la ventana móvil de dos reportes por hora dentro de la transacción de persistencia.

La entrega de correo es posterior mediante un scheduler sobre la misma tabla: estado persistente, reclamo con SKIP LOCKED, timeout SMTP y reintentos acotados por intervalo. SMTP no participa en la transacción de recepción. Destinatarios de soporte explícitos y configurables; nunca inferidos automáticamente de cuentas admin. Fran aprobó esta base; falta aportar los destinatarios reales.

## Alternativas descartadas

- Correo síncrono antes de guardar: una caída SMTP perdería reportes o invitaría a duplicar envíos.
- Estado de entrega o rate limit solo en memoria: se pierde al reiniciar y no coordina réplicas.
- Servicio nuevo o broker dedicado para esta historia: mayor complejidad operativa; la cola transversal de #277 conserva su alcance separado.

## Consecuencias

La aceptación 201 significa guardado, no recepción en una bandeja de correo. Sin destinatarios la entrega queda pendiente. La garantía es al menos una vez: una caída después de aceptación SMTP y antes del commit puede duplicar correo. El ID estable del reporte permite reconocerlo. No incluir texto/metadata de soporte en logs ni métricas.

La gestión del Backoffice #61 requerirá su propio contrato; no leerá directamente la base de Identity desde otro servicio.
