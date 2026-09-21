# Propuesta de autenticación para Sprint 6

Estado: antecedente histórico. Fran aprobó HMAC compartido y API interna el 21/09/2026. El [contrato de estado](session-state-contract.md) reemplaza los puntos abiertos de este borrador.

## Antecedentes y alcance

- [Martín, #188, 08/09](https://github.com/tds-gx-2s2026/udesa-x/issues/188#issuecomment-5587918029): gateway delgado, TypeScript/Express, sin DB ni reglas de negocio, propagación de Authorization y llamadas entre servicios directas.
- [Fede, #188, 09/09](https://github.com/tds-gx-2s2026/udesa-x/issues/188#issuecomment-5603437836): acompaña el enfoque y exige conservar protección en los backends ante acceso directo; allowlist explícita y media separada por servicio.
- [Refinamiento de Martín, 10/09](https://github.com/tds-gx-2s2026/udesa-x/issues/188#issuecomment-5620147535): contratos separados para media y autenticación interna; la demo docente es una referencia pedagógica.
- [PR #197](https://github.com/tds-gx-2s2026/udesa-x/pull/197): implementación del gateway en este repositorio; sus revisiones también señalan fallas de proxy, normalización, rutas faltantes y URLs de media.
- [#202](https://github.com/tds-gx-2s2026/udesa-x/issues/202): requisito posterior de `/api/*`, JWT, sesiones y autorización por rol en Gateway. Al revisar el issue no había comentarios con una implementación acordada.
- Clase 5, `consigna/[Clase 5] Taller Desarrollo de Software - Arquitectura de Software.pdf`: página 7 sitúa autenticación/autorización en Gateway; página 17 explica credenciales para HTTP entre servicios. No especifica algoritmo JWT, JWKS ni un contrato de estado de sesiones. La [demo](https://github.com/tds-udesa/clase-arquitectura-software/blob/main/api-gateway/app.js) inspeccionada implementa proxy, CORS y rate limiting, sin verificación JWT.
- Fran confirmó que la indicación docente es verificar JWT en Gateway y consultar a Identity por usuario y sesión. El mecanismo de claves permanece pendiente de acuerdo.

## Propuesta funcional

1. Mobile y Backoffice usan una sola base pública del Gateway bajo `/api`. Registro, login y refresh pasan por Gateway hacia Identity. Las rutas anónimas se enumeran explícitamente por método y path.
2. Identity conserva usuarios, contraseñas, emisión de tokens, refresh y revocación de sesiones. Gateway no tiene DB ni accede a la DB de Identity.
3. Para cada ruta protegida, Gateway verifica criptográficamente el JWT y su vencimiento, con algoritmo permitido explícito y validación del contrato de claims. Un token inválido se rechaza antes de consultar el estado o llamar al servicio destino.
4. Gateway consulta a Identity mediante una API interna autenticada usando `sub` y `sid` ya verificados. Identity comprueba usuario activo, pertenencia de sesión y ausencia de revocación, y devuelve el rol vigente junto con esos identificadores. No se considera suficiente el rol antiguo embebido en el JWT.
5. Gateway aplica permisos de acceso por ruta y rol. Los servicios mantienen las reglas de su dominio: autor de un post, privacidad, bloqueos y permisos de la operación concreta.
6. La respuesta positiva de estado de sesión no se cachea inicialmente: logout, cambio de contraseña y suspensión deben tener efecto en la próxima solicitud. No se reintenta automáticamente una escritura de negocio.
7. Token o sesión inválidos: `401`; usuario autenticado sin rol autorizado: `403`; imposibilidad de verificar estado por caída, timeout o respuesta inválida: `503`, sin invocar al destino. Ruta fuera de allowlist: `404`.

```mermaid
sequenceDiagram
    participant C as Mobile / Backoffice
    participant G as Gateway
    participant I as Identity
    participant S as Servicio destino
    C->>G: /api/... + Bearer JWT
    G->>G: Verificar firma, vencimiento y claims
    G->>I: Consulta interna autenticada de sub + sid
    I->>I: Usuario activo, sesión vigente y rol actual
    I-->>G: Contexto validado o rechazo
    G->>G: Autorizar método/ruta por rol
    G->>S: Solicitud autorizada
    S->>S: Verificar credencial y permisos de dominio
    S-->>G: Respuesta
    G-->>C: Respuesta
```

El diagrama describe el camino exitoso; cualquier rechazo detiene el flujo.

## Compatibilidad con la objeción de Fede

Gateway como entrada única requiere infraestructura que no publique los servicios directamente. La allowlist por sí sola no garantiza ese aislamiento.

Durante la migración se conserva `Authorization` y la validación actual de los servicios. Esto duplica parte de la validación, pero mantiene protegidas las rutas actuales y permite integrar Gateway sin cambiar todos los consumidores a la vez. Identity mantiene `/auth/validate` como contrato para esos consumidores; la nueva consulta de estado no lo reemplaza silenciosamente.

Si el equipo quiere eliminar esa duplicación, debe definir primero una credencial verificable para la identidad propagada y qué servicios pueden emitirla. Un header `X-User-Id` o `X-Role` sin autenticación del emisor no sirve. Gateway debe quitar cualquier contexto privilegiado enviado por el cliente. Esta segunda migración no se presume acordada.

## Contrato interno relacionado con #192

- Servicio a servicio sin actor de usuario: credencial interna; nunca se entrega a Mobile/Backoffice.
- Llamadas en nombre de usuario: mantener el Bearer validado y las reglas del servicio destino durante la transición.
- `/internal` significa superficie privada, no una única clase de credencial. Por eso `/internal/feed-authors` puede conservar el Bearer del actor sin publicarse en Gateway.
- La tabla histórica de #192 debe actualizarse: el código local de Social ya exige `verify_internal_service` en `accept-pending-follows`.
- Ninguna variante de `/internal/**` se publica por Gateway ni Ingress.

## Puntos concretos para acordar antes de implementar JWT

1. **Claves de verificación.** Identity actualmente usa HMAC. Conservarlo implica compartir el secreto de firma con Gateway y aceptar que también podría emitir tokens. Una firma asimétrica permite darle solo la clave pública, pero exige migración y operación de claves. JWKS es una opción de distribución, no un requisito de la clase. No hay una alternativa seleccionada en este documento.
2. **API de estado.** Acordar método/path, credencial de servicio, payload `sub`/`sid`, respuesta con rol vigente, timeout y errores. Gateway consume la API; Identity sigue siendo dueño de la persistencia.
3. **Matriz de roles.** Enumerar rutas administrativas reales y los roles admitidos (`USER`, `MODERATOR`, `SUPERADMIN` existen actualmente). Evitar autorizar un prefijo administrativo completo sin inventario.
4. **Transición.** Confirmar conservación inicial de autenticación en los servicios, compatibilidad de tokens y orden de despliegue. La invalidación de tokens anteriores depende del mecanismo elegido; no se presupone.

## Evidencia requerida

Pruebas de JWT válido, manipulado, vencido, algoritmo incorrecto y claims ausentes; usuario suspendido/eliminado; sesión revocada o perteneciente a otro usuario; rol cambiado; rechazo 403; timeout y respuesta inválida de Identity; headers falsificados; rutas anónimas y preflight; rechazo de rutas internas y prefijos antiguos; proxy real con body/query/multipart. La integración debe cubrir login, solicitud protegida, logout y rechazo posterior con el mismo JWT.

Media (#191), manifiestos (#203) y composición de búsqueda (#198) mantienen sus contratos y alcance separados. La propuesta de JWT no decide convertir Gateway en BFF.
