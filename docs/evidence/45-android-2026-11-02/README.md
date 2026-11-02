# #45 / #148 — Validación Android local, 02/11/2026

Entorno local: Gateway → Identity real, Social con PostgreSQL/outbox y
Notification con MongoDB. Proyecto Firebase real, emulador Android API 36 con
Google Play Services, app `ar.edu.udesa.udesax`. Dos cuentas demo verificadas.
No se sustituyeron FCM, la API, el outbox ni la sesión por mocks en estas pruebas.

| Criterio / caso | Evidencia |
|---|---|
| CA.1: envío por FCM | Follow por API pública → outbox → evento persistido → recepción del sistema Android |
| CA.2: abrir perfil | Maestro toca el push y comprueba `@tomas_demo`; Notification confirma `readAt` |
| Foreground | [Recepción](foreground-push.png) y [perfil](foreground-profile.png) |
| Background | [Recepción](background-push.png) y [perfil](background-profile.png) |
| Arranque en frío | Proceso ausente comprobado con `pidof` antes de emitir; [recepción](cold-push.png) y [perfil](cold-profile.png) |
| CA.3: rotación real | Instrumentación Android llama `FirebaseMessaging.deleteToken()` y pide otro: `OK (1 test)`. Reabrir registra un token distinto, mismo installationId y un solo documento |
| CA.4: token inválido real | Registrar el token revocado como instalación de prueba y emitir otro follow: reporte FCM `sent=1, invalid=1, failed=0`; desaparece la instalación inválida y permanece la vigente |
| Logout | [Vuelta al login](logout-login.png), instalación inactiva y follow posterior con reporte `sent=0, invalid=0, failed=0` |

Los tokens y credenciales no se incluyen en las capturas ni en este documento.
Los flows y la instrumentación quedan en `udesa-x-mobile/e2e/notifications/` y
`e2e/android/`. Se ejecutaron en serie con Maestro 2.12.1. El test de arranque
cerró el proceso con `am kill`, no con `force-stop`, porque Android bloquea FCM
para una aplicación forzosamente detenida.

Se compiló una APK con JavaScript incluido para verificar background y arranque
sin Metro. Sólo la APK de pruebas local habilitó HTTP en el manifiesto generado
(no versionado); no es un binario para distribuir. En producción se usa HTTPS.
Una pérdida de Internet en el emulador hizo fallar un primer intento de
background/rotación; tras reiniciar con DNS explícito, todos los casos anteriores
pasaron. No se contabilizan los intentos fallidos como evidencia aprobada.

Esto prueba el recorrido local con FCM real. La validación en el entorno
productivo depende del despliegue #267 y de las rutas protegidas de dispositivos
del Gateway. La historia #45 y #148 no se consideran cerradas por esta evidencia
local solamente.

Validación de código relacionada:

- Mobile: lint, TypeScript, 385 unitarios y 453 componentes; 98,52 % líneas.
- Gateway: 309 unitarios, 73 de integración; umbrales del 85 % aprobados en las
  cuatro métricas (92,14 % statements; 92,48 % branches; 88,23 % funciones; 91,30 % líneas).
- Notification: 244 unitarios y 22 integración contra MongoDB real; 98,48 %.
- Social: 201 unitarios; 97,95 %.
- Manifiestos: `kubectl create --dry-run=client` con datos ficticios, actionlint
  sin errores y build Docker de Notification con UID/GID numérico 10001.
