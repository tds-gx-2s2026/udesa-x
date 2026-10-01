# Contrato Gateway–Identity (#192 / #202)

Decisión aprobada por Fran el 21/09/2026: conservar HMAC y tokens actuales; compartir JWT_SECRET sólo entre Identity y Gateway. Gateway verifica firma/expiración/claims, Identity conserva emisión, refresh, usuarios y sesiones. Gateway técnicamente puede firmar al tener la clave; se acepta este costo para evitar migración. No se distribuye la clave a otros servicios/clientes.

Identity usa JJWT `signWith(key)`: con la clave UTF-8 de 32–47 bytes emite HS256, 48–63 HS384 y 64+ HS512. Gateway permite únicamente el algoritmo correspondiente al tamaño de esa misma clave. No cambia el emisor ni invalida tokens existentes. `sub`, `sid`, `role`, `iat`, `exp` son obligatorios; no se inventan issuer/audience ausentes en los tokens actuales.

POST `/internal/auth/session-state`, JSON `{sub: UUID, sid: UUID}`, credencial `X-Internal-Api-Key`, sin Bearer. Respuesta 200 `{active:true, sub, sid, role}` con rol vigente o 200 `{active:false}` si usuario no activo/inexistente o sesión inexistente/revocada/de otro usuario. Siempre Cache-Control no-store. 401 indica credencial de servicio inválida; 400 petición inválida; 503 persistencia no disponible.

Gateway transforma active:false en 401. Credencial interna rechazada, cualquier status inesperado, timeout o respuesta malformada/mismatched → 503, sin reenviar. Consulta en cada request, sin caché positiva ni reintentos. El lookup tiene timeout propio (`IDENTITY_STATE_TIMEOUT_MS`, 2000ms) y no sigue redirects. Los clientes no pueden suministrar la credencial ni contexto confiable.

Rutas anónimas exactas: registro/verificación/reenvío/login/admin-login/refresh/recuperación/reset de contraseña, GET media y health. Validate/logout y todas las rutas de producto requieren JWT y estado vigente. OPTIONS válido permite preflight sin JWT; ruta fuera de allowlist responde 404. Los endpoints internos no se publican.

Roles conocidos USER/MODERATOR/SUPERADMIN: las rutas actuales de producto admiten los tres y conservan las reglas de dominio del backend. `/auth/admin/login` es anónimo por definición; Identity exige MODERATOR/SUPERADMIN sobre las credenciales de login. Las rutas administrativas de gestión son las de bloqueo de #162 (`/identity/admin/users/lookup` y `/identity/admin/users/:id/{suspend,reactivate}`), restringidas a `MODERATOR`/`SUPERADMIN`, y la exportación CSV de usuarios de #169 (`/identity/admin/users/export`), restringida a `SUPERADMIN`. No se publica un prefijo admin genérico. Toda futura ruta administrativa deberá declarar roles explícitos en su regla de allowlist. El middleware usa el rol actual de Identity, nunca el rol viejo del JWT, y rechaza roles no permitidos con 403.

Despliegue: integrar Identity primero, luego configurar JWT_SECRET e INTERNAL_API_KEY en Gateway y activar el nuevo Gateway; después clientes con base única y variables media de #191. Los servicios conservan validación Bearer y comunicación directa. `/internal` describe visibilidad privada: feed-authors mantiene identidad de usuario delegada; las llamadas sin actor usan API key. No se renombra ningún endpoint existente. K8s/CD y aislamiento requieren revisión de Mati (#203).

## Evidencia local

Smoke real con Identity Java y PostgreSQL 18 efímero: login emite JWT HMAC, Gateway valida y consulta estado, GET users/me da 200, logout da 204 y el mismo JWT recibe 401. `/api/identity/internal/auth/session-state` da 404. Reproducible con `npm run build` y `node scripts/auth-smoke.mjs`, configurando las variables servidor y SMOKE_IDENTIFIER/SMOKE_PASSWORD de una cuenta de prueba verificada (no se imprimen tokens). No sustituye el smoke de despliegue ni el de media de #191.
