# #16 Feedback — propuesta de implementación

Estado: base aprobada por Fran el 14/11/2026. Destinatario autorizado por Fran el 16/11/2026 y configurado en GitHub Secrets de Identity; pruebas usan destinatarios ficticios y SMTP mock. Pendiente despliegue y verificación de recepción.

## Alcance definido

Formulario en Ajustes, texto obligatorio de hasta 500 caracteres, metadata mínima de plataforma/versión y usuario, registro persistido y correo a soporte; límite estricto por usuario.

## Contrato acordado

Identity guarda el reporte; POST /users/me/feedback autenticado y expuesto únicamente mediante Gateway. Body: content, platform (ios/android), appVersion. El usuario se deriva de Authentication, no de un ID confiado al cliente. Normalizar espacios; validar en ambos extremos.

Máximo dos reportes aceptados en una ventana móvil de una hora, con serialización por usuario en PostgreSQL para evitar superar el límite con solicitudes concurrentes. Persistencia y estado de correo en una transacción; envío posterior con reintentos y backoff. El fallo SMTP no pierde el reporte ni induce al usuario a duplicarlo. Destinatario configurable mediante FEEDBACK_SUPPORT_RECIPIENTS; autorizado por Fran y configurado el 16/11/2026. Las pruebas automatizadas usan SMTP fake; la recepción real sigue pendiente.

La metadata nunca incluye token, identificador de dispositivo, email adicional ni datos de hardware. El texto del usuario y el correo no se incluyen en telemetría. El historial podrá ser consumido por #61 mediante su propia API y autorización cuando se acuerde ese alcance.

## Evidencia necesaria

- Texto vacío/espacios y >500 rechazados, metadata y enums válidos.
- Usuario auténtico; default de estado y timestamp del servidor.
- Tercer envío en ventana: 429; concurrencia no supera dos; falla de validación no consume cupo.
- Registro persistido y correo correcto; fallo SMTP reintentable sin pérdida; no datos sensibles en logs.
- UI de carga/éxito/error, metadata automática, bloqueo de doble toque y reset al éxito.
- Migración nueva/privilegios, SMTP fake o Mailpit, CI/cobertura, prueba integrada antes de cerrar.

## Entrega y operación

Configurar FEEDBACK_SUPPORT_RECIPIENTS como CSV explícito de direcciones aprobadas por el equipo en GitHub Secrets de Identity; no descubrir ni usar automáticamente los emails de administradores. Sin esa configuración se persiste el feedback y el correo queda pendiente. El caso no está Done hasta verificar un destinatario real autorizado y su recepción.

El scheduler reclama hasta 20 registros con FOR UPDATE SKIP LOCKED. El reporte y su estado de envío comparten la transacción original; la entrega SMTP es posterior, con reintentos exponenciales 30 s–15 min. Garantía al menos una vez: si SMTP acepta y cae la confirmación de la transacción podría llegar un duplicado; el ID del reporte en el asunto permite reconocerlo. No se promete envío exactamente una vez ni entrega a la bandeja del destinatario por solo aceptación SMTP.

El límite serializa por fila del usuario, con la misma base y transacción del registro. Solo se cuentan envíos aceptados dentro de la hora móvil. El ID del usuario se toma de la sesión autenticada del servidor; el body no admite cambiar de propietario. Se responde 201 con id/createdAt sin el texto. Plataforma limitada a ios/android, versión a 32 caracteres seguros. SMTP tiene timeouts configurables; no se registran texto ni datos del correo en observabilidad.
