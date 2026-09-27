# Smoke tests del entorno desplegado

Issue: tds-gx-2s2026/udesa-x#186

Suite corta que responde "¿el sistema que acabamos de desplegar está mínimamente operativo?".
Corre contra la URL pública, al final de cada pipeline de despliegue (#68), y también puede
ejecutarse a mano. No reemplaza los unit/integration tests del CI ni una suite E2E.

## Qué verifica

Todas las requests pasan por la URL pública (CloudFront → ALB → gateway → servicios), con un
timeout explícito cada una (10 s; 30 s para login y creación de post por el arranque en frío de
Neon).

| # | Paso | Request | Espera | Qué cubre |
|---|---|---|---|---|
| 1 | Gateway | `GET /api/health` | 200 JSON `status: ok` | Entrypoint y gateway |
| 2 | SPA | `GET /login` | 200 `text/html` | Ruta directa del backoffice (CloudFront Function) |
| 3 | Versión del backoffice | `GET /version.txt` | 200 con un SHA | SHA desplegado del backoffice |
| 4 | Ruta inexistente | `GET /api/no-existe` | 404 JSON | Que `/api/*` llega al gateway y no devuelve `index.html` |
| 5 | Sin token | `GET /api/identity/users/me` | 401 JSON | Rechazo sin reescritura de CloudFront |
| 6 | Token inválido | ídem con `Bearer no-es-un-jwt` | 401 JSON | Validación de JWT en el gateway |
| 7 | Login | `POST /api/identity/auth/login` | 200 con `accessToken` | identity + PostgreSQL |
| 8 | Ruta protegida | `GET /api/identity/users/me` | 200 | JWT válido, verificación de sesión en identity |
| 9 | Escritura | `POST /api/posts` | 201 | post + MongoDB |
| 10 | Lectura | `GET /api/posts/:id` | 200, mismo contenido | Lo escrito quedó persistido |
| 11 | Integración | `GET /api/profiles/:userId` | 200 | post compone datos de identity y social |
| 12 | Media | `GET` del `avatarUrl` de `users/me` | 200 `image/*` | Servido de media por el gateway (#191) |
| 13 | Limpieza | `DELETE /api/posts/:id` | 204 | Deja la cuenta como estaba |
| 14 | Logout | `POST /api/identity/auth/logout` | 204 | |
| 15 | Sesión revocada | `GET /api/identity/users/me` con el mismo JWT | 401 | El gateway consulta el estado de la sesión |

Los healthchecks internos de identity, post y social no son públicos (ver
`api-gateway/docs/public-routes.md`); cada servicio queda cubierto por un paso funcional:
identity por 7 y 8, post por 9 y 10, social por 11.

Un paso fallido no corta la suite: los siguientes corren si tienen los datos que necesitan (si
no, quedan "omitidos", lo que también cuenta como fallo). La limpieza y el logout corren
siempre que haya algo que limpiar.

Solo se reintenta ante 502/503/504, timeout o error de red, y solo en los pasos 7 y 9 (primer
acceso a cada base), con hasta 2 reintentos separados por 5 s. La cantidad de intentos queda en
el reporte.

## Cómo ejecutarla

### Automáticamente, al final de un deploy

Cada `deploy.yml` tiene un job que llama al workflow reutilizable:

```yaml
  smoke:
    needs: deploy
    uses: tds-gx-2s2026/udesa-x/.github/workflows/smoke.yml@main
    with:
      component: identity-service
      sha: ${{ inputs.sha || github.sha }}
    secrets: inherit
```

El job hereda los permisos del workflow que lo llama, que tiene que incluir
`id-token: write` (los `deploy.yml` ya lo tienen a nivel de workflow). Si la suite falla, el job
`smoke` queda en rojo y la ejecución del deploy también: el despliegue no se considera validado.

### A mano desde GitHub

Actions → **Smoke tests** → Run workflow, en udesa-x. Se puede cambiar la URL del entorno. El
workflow también corre todos los días a las 9:00 (hora de Argentina).

### A mano desde una máquina

Requiere Node 20 o superior. No hay dependencias que instalar.

```bash
SMOKE_BASE_URL=https://tds-group-2.tds-linar.udesa.edu.ar \
SMOKE_IDENTIFIER=<usuario de prueba> \
SMOKE_PASSWORD=<contraseña de prueba> \
node smoke/smoke.mjs
```

Para no dejar la contraseña en el historial de la terminal, usar `read -s SMOKE_PASSWORD` y
después `export SMOKE_PASSWORD`.

| Variable | Obligatoria | Descripción |
|---|---|---|
| `SMOKE_BASE_URL` | sí | Origen del entorno. Se ignora el path |
| `SMOKE_IDENTIFIER`, `SMOKE_PASSWORD` | sí | Cuenta de prueba verificada |
| `SMOKE_TIMEOUT_MS` | no | Timeout por request (default 10000) |
| `SMOKE_COLD_TIMEOUT_MS` | no | Timeout de login y creación de post (default 30000) |
| `SMOKE_REPORT_FILE` | no | Ruta donde escribir el reporte en JSON |
| `SMOKE_VERSIONS` | no | Líneas `componente=sha` para el reporte (el workflow lo completa con kubectl) |

Exit code: `0` si pasó todo, `1` si falló algún paso, `2` si falta configuración.

## Cómo interpretar un fallo

El reporte (en la terminal, en el resumen del job de GitHub y como artifact
`smoke-report-<run>` en JSON) muestra cada paso con su request, status, intentos y duración.
También muestra el SHA desplegado de cada componente. Para cada paso fallido guarda la
evidencia: status, `content-type`, los primeros 500 caracteres del body (con tokens
redactados) y los headers `x-served-by`, `x-cache` y `x-amz-cf-id`.

Para saber quién respondió:
- Con `x-served-by`: respondió un servicio, a través del gateway (el gateway lo agrega solo en
  las rutas que reenvía).
- Body JSON con un `error` del gateway (`Route not exposed by API Gateway`,
  `Invalid or expired access token`, `Identity service unavailable`, `Upstream service
  unavailable`): respondió el gateway.
- Body html, o `x-cache: Error from cloudfront`: la request no llegó al gateway. Respondieron
  CloudFront, el ALB o S3.
- Sin status: la request no tuvo respuesta (timeout, DNS o conexión).

| Síntoma | Causa probable | Dónde mirar |
|---|---|---|
| Falla todo, sin status | DNS, CloudFront o red | Consola de CloudFront, Route 53 |
| 1 falla con 502/503/504 y body html | El ALB no tiene pods sanos del gateway, o el Ingress no está aplicado | `kubectl get pods,ingress -n tds-group-2` |
| 2 o 3 fallan y lo de `/api` pasa | Deploy del backoffice (S3, CloudFront Function, `version.txt`) | Último run de `backoffice-web` |
| 4 da 200 `text/html` | El comportamiento `/api/*` de CloudFront no va al ALB, o se aplicó una error page global que reescribe 404 | Comportamientos y páginas de error de CloudFront |
| 5 o 6 dan 403 o html | CloudFront reescribe respuestas de error de la API | Páginas de error de la distribución |
| 7 da 401 | Credenciales de prueba mal cargadas, o la cuenta perdió la verificación | Secretos `SMOKE_*`; probar el login a mano |
| 7 da 502/503 después de los reintentos | identity caído o sin acceso a Neon | `kubectl logs deploy/identity-service -n tds-group-2` |
| 8 o 15 dan 503 | El gateway no puede consultar el estado de sesión en identity | Logs del gateway y de identity |
| 9 o 10 fallan | post caído, sin acceso a Atlas o migración fallida | `kubectl logs deploy/post-service -n tds-group-2` (con `-c` para el initContainer) |
| 9 da 429 | La cuenta de prueba superó 30 posts por hora (muchas corridas seguidas) | Esperar, o revisar si hay posts de smoke sin borrar |
| 11 falla y 9 pasa | post no llega a identity o social por la red interna | Logs de post y de social |
| 12 falla | Emisión o servido de media (#191, #204) | Body de 8 (`avatarUrl`) y logs de identity |
| 13 falla | Quedó un post `smoke <run>` sin borrar | Borrarlo desde la app con la cuenta de prueba |

**¿Roto o falso positivo?** Antes de tocar nada, volver a correr la suite a mano (Re-run del
job, o Run workflow). Si pasa y el fallo anterior fue un timeout o un 503 en el primer acceso a
una base, lo más probable es que haya sido el arranque en frío de Neon. Si vuelve a fallar en
el mismo paso, el entorno está roto.

**Qué hacer si está roto.** La suite no revierte nada: solo marca el deploy en rojo. La
recuperación es la definida en #68 (`docs/specs/68-continuous-deployment.md`, sección 5):
redesplegar con el workflow de deploy del componente y el `sha` del último commit estable, y
volver a correr los smoke tests.

## Configuración (una sola vez)

1. **Cuenta de prueba.** Registrar un usuario desde la app con un mail del equipo, verificarlo
   y no usarlo para otra cosa. Cargar `SMOKE_IDENTIFIER` y `SMOKE_PASSWORD` como secretos en
   todos los repositorios que despliegan (udesa-x, identity-service, post-service,
   social-service, backoffice-web). La suite nunca prueba un login con contraseña incorrecta,
   para no bloquear la cuenta.
2. **Acceso al workflow desde otros repositorios.** En udesa-x: Settings → Actions → General →
   Access → "Accessible from repositories in the organization".
3. **Deploy key.** La suite vive en udesa-x, que es privado, y el token de los otros
   repositorios no puede leerlo. Se genera un par de claves sin passphrase:

   ```bash
   ssh-keygen -t ed25519 -N "" -C "smoke-tests udesa-x" -f smoke_repo_key
   ```

   La pública (`smoke_repo_key.pub`) se agrega en udesa-x → Settings → Deploy keys, **sin**
   permiso de escritura. La privada (`smoke_repo_key`) se carga como secreto `SMOKE_REPO_KEY`
   en identity-service, post-service, social-service y backoffice-web. Después se borran los
   dos archivos locales.

## Decisiones

- **Un solo script en udesa-x, con un workflow reutilizable.** Evita tener cinco copias que se
  desincronizan. Para que los otros repositorios lean el script se eligió una deploy key de
  solo lectura antes que un token personal (que depende de la cuenta de una persona y vence).
- **Node sin dependencias**, igual que `api-gateway/scripts/auth-smoke.mjs`. Bash con curl era
  difícil de mantener para 15 pasos con reporte, y Postman/Newman o Playwright agregan
  dependencias y acercan la suite a un E2E.
- **Cuenta fija y datos descartables.** No se puede registrar un usuario por corrida porque el
  registro requiere verificar el mail. Lo único que se crea es un post con el id de la corrida,
  y se borra al final.
- **Sin exponer los health de los servicios.** Siguen siendo internos. La cobertura de cada
  servicio sale de los pasos funcionales. El estado de los servicios para administradores
  corresponde a #60.
- **Escritura en social fuera de la v1.** Seguir a alguien requiere una segunda cuenta. social
  queda cubierto por la lectura del perfil compuesto.
- **Versiones leídas con kubectl, no por la API.** La etiqueta `app.kubernetes.io/version` de
  cada Deployment tiene el SHA (#68). Si no se puede leer, el reporte lo indica pero el gate no
  falla, porque no es una verificación del sistema.
