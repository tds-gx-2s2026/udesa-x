# #45 / #148 — Android contra producción, 02/11/2026

Prueba realizada entre las 17:03 y las 17:10 de Argentina. Gateway público HTTPS y servicios reales en EKS, namespace `tds-group-2`, MongoDB Atlas y FCM real. Cuentas nuevas verificadas `@prueba1` (actor) y `@prueba2` (receptor), creadas por autorización de Fran. Correos, contraseñas, JWT y tokens FCM no forman parte de esta evidencia.

La APK corresponde al código revisado de mobile#54 (commit `4ebbe5d`), compilado para el Gateway HTTPS productivo. Se verificó que el bundle contiene esa URL y no el Gateway localhost; el manifiesto generado no habilita HTTP local. Emulador Android API 36 con Google Play Services. Maestro ejecutado secuencialmente.

## Resultados

| Comprobación | Resultado y evidencia |
|---|---|
| Despliegue y Atlas | Notification `Running`, 1/1, sin reinicios; `/health` 200 repetido (comprueba ping a Mongo). Creación de dispositivos, eventos y lectura funcionan. |
| Login y registro FCM | Ambas cuentas login 200. Android registra `PUT /devices/e36bacd7-6e3f-433e-8d97-4afcb7643f9a` 200. |
| Follow productivo | `@prueba1` sigue a `@prueba2`: ACCEPTED; outbox → `/internal/events` 202; notificación persistida. |
| Foreground | Push visible en Android y, al tocarlo, navegación al perfil de `@prueba1`; PATCH read 204 y API `read=true`. |
| Segundo plano | Push recibido; el perfil termina de cargar como `Prueba 1` / `@prueba1`; API `read=true`. |
| Arranque en frío | `am kill` y ausencia de proceso comprobada antes del follow (sin force-stop). Push recibido, perfil cargado y `read=true`. |
| Rotación real | Instrumentación Firebase `deleteToken()` + token nuevo: `OK (1 test)`, conservando almacenamiento. Al reabrir, Android registra la misma instalación 200 y recibe los follows posteriores. |
| Logout | DELETE de instalación 204 y vuelta al login. Un nuevo follow queda en el centro; sin push observado en la bandeja previamente limpiada durante aproximadamente 20 segundos. |
| Autenticación | GET notifications y PUT devices sin JWT: 401. Con JWT válido funcionaron registro, listado y lectura. |

Los ids de notificaciones, estados y SHAs desplegados están en [result.json](result.json). La salida nativa sin tokens está en [native-rotation.txt](native-rotation.txt).

## Capturas

- [Push con app en foreground](foreground-received-push.png).
- [Perfil completamente cargado](loaded-follower-profile.png).
- [Push en segundo plano](background-received-push.png) y [perfil](background-follower-profile.png).
- [Push en arranque en frío](cold-received-push.png) y [perfil](cold-follower-profile.png).
- [Logout](logout-login.png) y [bandeja sin push posterior](logout-no-push.png).

## Alcance y límites

La eliminación de un token revocado tras respuesta real de FCM se verificó en la [corrida local con Firebase real](../45-android-2026-11-02/README.md): informe sent=1 / invalid=1 / failed=0, token viejo eliminado y actual conservado. En producción se comprobó entrega tras rotación; no se inspeccionó la colección privada `devices` ni se repitió allí la eliminación de un token inválido. No se afirma que esa inspección haya ocurrido en EKS. iOS queda fuera de esta entrega Android acordada.

No se usaron cuentas SWL ni se expusieron rutas internas. Las credenciales están exclusivamente en GitHub Secrets y el montaje privado del backend. El permiso Atlas `readWrite` sobre `notification_db` se configuró al crear el usuario; la consulta de privilegios efectivos desde el host quedó sin ejecutar por timeout local.

## Runs y cambios integrados

- [Notification deploy](https://github.com/tds-gx-2s2026/notification-service/actions/runs/41514001857): success.
- [Gateway deploy](https://github.com/tds-gx-2s2026/udesa-x/actions/runs/41508494111): success.
- [Social deploy](https://github.com/tds-gx-2s2026/social-service/actions/runs/41509188920): success.
- [Smoke productivo](https://github.com/tds-gx-2s2026/udesa-x/actions/runs/41514896716): success.
- Integrados: notification-service#8, social-service#29, udesa-x#272, udesa-x-mobile#54, udesa-x#271.

Reproducción: seguir `udesa-x-mobile/e2e/notifications/README.md` con dos cuentas verificadas dedicadas, Gateway HTTPS productivo y FCM real. Para capturar el deep link, esperar también el nombre visible del actor, además de su username, antes de tomar la captura del perfil. Conservar credenciales fuera de Git y no ejecutar dos flows Maestro a la vez.
