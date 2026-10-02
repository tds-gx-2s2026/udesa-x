# ADR 0003: El Gateway es la única entrada y consulta la sesión en cada request autenticado

- Estado: aceptada
- Decidida: 2026-09-21, después de la Clase 6 y la reunión con el tutor
- Escrita: 2026-10-02

## Contexto

En la Clase 5 el API Gateway quedó como pieza obligatoria. El primero que armamos era un proxy: reenviaba a cada servicio por prefijo y le pasaba el token, pero no lo validaba ([#188](https://github.com/tds-gx-2s2026/udesa-x/issues/188)). Mientras tanto, la app mobile y el backoffice seguían llamando directo a los servicios.

Después de la Clase 6 y la reunión con el tutor se sumaron tres requisitos: todo bajo `/api/*`, el Gateway como única entrada y validación real del JWT ([#202](https://github.com/tds-gx-2s2026/udesa-x/issues/202)).

El problema de fondo era que un JWT sigue valiendo hasta que vence. Un usuario bloqueado por un administrador, o que cambió su contraseña, podía seguir operando hasta 15 minutos.

## Decisión

- Desde internet solo se llega al Gateway. El Ingress publica únicamente `/api`, y el Gateway reparte por prefijo a identity, post o social.
- El Gateway solo deja pasar las rutas que tiene declaradas, con su método y el rol que exige cada una. Lo que no está declarado no existe, y las rutas `/internal/**` no están.
- En las rutas que requieren sesión, el Gateway verifica la firma del JWT con la misma clave que usa identity. Después le pregunta a identity, sin caché, si la sesión sigue activa.
- Si identity no responde, contesta 503: ante la duda rechaza el request. Si la sesión no está activa, 401. Si el rol no alcanza, 403.
- Además aplica rate limiting por IP, con una cuota aparte para las imágenes. También maneja CORS para el backoffice, pone timeouts hacia cada servicio y borra los headers que un cliente podría falsificar, como la API key interna.
- No balancea carga ni cachea respuestas. El balanceo lo hacen el ALB y los Services de Kubernetes.
- Cada servicio vuelve a validar el token y aplica sus propias reglas de permisos. El Gateway no reemplaza esa validación.

## Alternativas descartadas

- Tokens de vida muy corta: igual queda una ventana en la que el usuario sigue operando.
- Una lista negra de tokens revocados.
- Cachear el estado de la sesión: el logout, el cambio de contraseña y la suspensión tienen que tener efecto en el request siguiente.
- Firmar los tokens con un par de claves y darle al Gateway solo la pública: había que migrar la firma de identity y administrar dos claves. Nos quedamos con HMAC, donde la misma clave secreta firma y verifica.

## Consecuencias

- Bloquear a un usuario o cerrar una sesión corta el acceso en el request siguiente.
- Cada request autenticado le cuesta una consulta extra a identity.
- Si identity se cae, no anda nada que requiera sesión.
- Como el Gateway tiene la clave del JWT, en teoría podría emitir tokens. Lo aceptamos como excepción: los demás servicios no tienen la clave y validan con `POST /auth/validate` de identity.

Fuentes:
- [#188](https://github.com/tds-gx-2s2026/udesa-x/issues/188), [#192](https://github.com/tds-gx-2s2026/udesa-x/issues/192) y [#202](https://github.com/tds-gx-2s2026/udesa-x/issues/202);
- [identity-service#45](https://github.com/tds-gx-2s2026/identity-service/pull/45), la API de estado de sesión (mergeada el 2026-09-21);
- [propuesta de autenticación del Sprint 6](../../api-gateway/docs/sprint-6-auth-proposal.md);
- [contrato Gateway–Identity](../../api-gateway/docs/session-state-contract.md);
- [rutas públicas](../../api-gateway/docs/public-routes.md).
