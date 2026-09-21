# Spec — #191 [TECH][API Gateway] Contrato de URL pública de media

Estado: aceptado · Sprint 6 · Issue: tds-gx-2s2026/udesa-x#191
Alcance: transversal (identity-service, post-service; documenta la regla para Mobile y Backoffice)

Este spec es la fuente de verdad para implementación y review. Vive en `udesa-x` porque
el contrato atraviesa el Gateway y dos servicios, y ninguno de ellos es dueño exclusivo.

---

## 1. Problema y resultado esperado

Los servicios **emiten** la URL de cada imagen dentro de sus respuestas JSON. Hoy identity y
post emiten `/media/{uuid}.{ext}`, un path que no identifica al servicio dueño. El Gateway
publica solo prefijos por servicio (`/api/identity/media/**`, `/api/posts/media/:identifier`),
así que toda URL de media emitida hoy da 404 a través del Gateway.

Además, `post-service` hardcodea un asset de identity (`/media/default-avatar.svg`) para
autores eliminados o no disponibles.

Resultado esperado: cada servicio emite sus URLs de media bajo un prefijo público
configurable por entorno. Con la configuración de despliegue, todas las URLs emitidas
resuelven 200 a través del Gateway. Sin configuración, el comportamiento es idéntico al
actual.

---

## 2. Decisiones aceptadas

| # | Decisión | Descartado |
|---|---|---|
| D0 | Prefijo por servicio dueño (opción A de #191): `/api/identity/media/*` y `/api/posts/media/*` | B `/media/avatars/*` + `/media/posts/*` (inventa taxonomía que nadie emite); C URL absoluta obligatoria (acopla cada servicio al host público) |
| D1 | Los servicios emiten URL **relativa a la raíz que incluye `/api`**, p. ej. `/api/identity/media/{key}` | Relativa a la base del Gateway `/identity/media/{key}` (contradice `public-routes.md` y rompe `resolvePostImageUrl`, que descarta el path de la base) |
| D2 | El avatar de fallback de post sale de una variable de entorno con la URL pública del avatar por defecto de identity | Emitir `null` (cambia el tipo público `avatarUrl: string` en post y Mobile) |
| D3 | Default del prefijo = valor actual (`/media`); el despliegue configura `/api/.../media` | Default = prefijo del Gateway (rompe a quien use Mobile directo contra los servicios hasta #202) |
| D4 | Mobile no cambia en #191: este spec documenta la regla de resolución; los resolvers se adaptan en la migración a base única (#202) | Unificar el resolver de Mobile ahora (Mobile todavía apunta a orígenes distintos) |

D0 ya estaba acordada en el hilo de #188 e implementada por el Gateway (#197, #211). Se
registra aquí para que el contrato quede completo en un solo lugar.

**Nota sobre D1.** El prefijo es texto libre: admite un path relativo a la raíz o una URL
absoluta `http(s)://`. Eso deja a #204 (media durable) pasar a una URL absoluta de storage
cambiando solo configuración, y los clientes ya dejan pasar URLs absolutas sin tocarlas.

**Nota sobre la estrategia `/api` del Gateway.** #211 y #212 convergieron en la misma
estrategia: montar el router en `/api` y mantener en `PUBLIC_ROUTES` los paths sin ese
prefijo. La URL pública es `/api/...` en ambos, así que este contrato no depende del orden
en que se mergeen. Esa integración se resuelve en #211/#212, no acá.

---

## 3. Contrato público

### 3.1 URLs emitidas

| Recurso | Emisor | Emitida con config de despliegue | Emitida sin config (default) | Ruta interna que sirve el archivo |
|---|---|---|---|---|
| Avatar y portada subidos | identity | `/api/identity/media/{key}` | `/media/{key}` | identity `GET /media/{key}` |
| Avatar por defecto | identity | `/api/identity/media/default-avatar.svg` | `/media/default-avatar.svg` | identity `GET /media/default-avatar.svg` |
| Imagen de post | post | `/api/posts/media/{storageKey}` | `/media/{storageKey}` | post `GET /media/{storageKey}` |
| Avatar de autor eliminado o no disponible | post (valor configurado) | `/api/identity/media/default-avatar.svg` | `/media/default-avatar.svg` | identity `GET /media/default-avatar.svg` |
| Avatar y portada de autores en feed, perfil compuesto y búsqueda de post | identity; post los **reenvía sin modificar** | como identity | como identity | identity |

Respuestas afectadas en identity: `UserProfileResponse`, `PublicProfileResponse`,
`FeedProfileResponse` y `UserSearchResult`, todas vía `MediaUrls`. Las respuestas de subida
(`PUT /users/me/avatar|header`) devuelven `UserProfileResponse`, así que quedan cubiertas.
`POST /internal/users/profiles` (`FeedProfileResponse`) y `GET /internal/users/{id}/profile`
(`PublicProfileResponse`) son endpoints internos, pero sus URLs de media llevan el prefijo
público a propósito: post las reenvía sin cambios a los clientes (invariante 3). No es una
fuga de rutas internas.

Respuestas afectadas en post: toda respuesta con `images`, que hoy pasa por `publicPostImage`
desde `toFeedCard` (feed, respuestas) y `PostsService.toVisiblePost(s)`; y `fallbackAuthor`
en `feed-card.ts`.

### 3.2 Configuración

| Servicio | Variable | Default | Valor de despliegue |
|---|---|---|---|
| identity | `MEDIA_PUBLIC_PREFIX` (propiedad `app.media.public-prefix`) | `/media` | `/api/identity/media` |
| post | `MEDIA_PUBLIC_PREFIX` | `/media` | `/api/posts/media` |
| post | `IDENTITY_DEFAULT_AVATAR_URL` | `/media/default-avatar.svg` | `/api/identity/media/default-avatar.svg` |

Reglas de valor, validadas **al iniciar el servicio** (valor inválido = el servicio no arranca,
con un mensaje que nombra la variable):

- debe empezar con `/` o con `http://` / `https://`;
- no puede empezar con `//`: sería una URL relativa al protocolo y apuntaría a otro host;
- no puede estar vacío;
- una `/` final se normaliza: la URL emitida nunca contiene `//` entre prefijo y clave.

Para usar el Gateway en desarrollo local, cada servicio se levanta con los valores de la
columna "despliegue". Sin ellos, las imágenes siguen funcionando contra el servicio directo.

**Valores para los manifiestos K8s.** #191 no modifica manifiestos. Los PRs de K8s de cada
servicio (identity-service#39, post-service#31, revisión obligatoria de Mati) deben
incorporar estas claves, siguiendo el patrón existente de `media-root` → `MEDIA_ROOT`
(ConfigMap + `configMapKeyRef` en el Deployment):

| Servicio | ConfigMap | Clave | Valor | Env var del contenedor |
|---|---|---|---|---|
| identity | `identity-service-config` | `media-public-prefix` | `/api/identity/media` | `MEDIA_PUBLIC_PREFIX` |
| post | `post-service-config` | `media-public-prefix` | `/api/posts/media` | `MEDIA_PUBLIC_PREFIX` |
| post | `post-service-config` | `identity-default-avatar-url` | `/api/identity/media/default-avatar.svg` | `IDENTITY_DEFAULT_AVATAR_URL` |

Son valores públicos, no secretos: van en ConfigMap, no en Secret. Se activan según el orden
de la sección 7.

### 3.3 Gateway

Sin cambios de código por este spec. El Gateway ya publica `GET /api/identity/media/**` →
identity `/media/**` y `GET /api/posts/media/:identifier` → post `/media/:identifier`
(`api-gateway/docs/public-routes.md`, versión de #211). El segmento de post admite un solo
nivel (`[^/]+`), compatible con las claves `{uuid}.{ext}`.

### 3.4 Regla de resolución para clientes (Mobile, Backoffice)

Qué resuelve el backend: el path completo, incluido `/api` y el prefijo del servicio dueño.
Qué resuelve el cliente: solo el origen (esquema, host y puerto).

1. Si la URL es absoluta (`^[a-z][a-z\d+.-]*:`), se usa tal cual.
2. Si empieza con `/`, se resuelve contra el **origen** del Gateway, como un navegador
   resuelve un link que empieza con `/`: `new URL(url, gatewayOrigin)`. **Nunca** se
   concatena con una base que ya incluye `/api` ni se le agrega el prefijo del servicio.
3. Cualquier otra forma no la emite este contrato.

Estado de Mobile en `origin/main` (no se toca en #191, D4):

| Resolver | Hoy | En la migración a base única (#202) |
|---|---|---|
| `src/features/posts/lib/post-image-url.ts` `resolvePostImageUrl` | Resuelve contra el origen de `EXPO_PUBLIC_POSTS_API_URL` | Ya cumple la regla; solo cambia a origen del Gateway |
| `src/features/profile/components/profile-avatar.tsx:12` `absoluteUrl` | **Concatena** `EXPO_PUBLIC_API_URL + url` | Debe pasar a resolver contra el origen; con base `…/api` duplicaría `/api` |
| `src/app/settings/profile-images.tsx:12` `absoluteUrl` | Duplicado del anterior | Idem; eliminar el duplicado |

Mientras Mobile apunte a cada servicio por separado, el default `/media` (D3) mantiene
funcionando los resolvers actuales.

`hasCustomAvatar` detecta el avatar por defecto buscando `default-avatar` en la URL y en ese
caso dibuja iniciales. Sigue funcionando con cualquier prefijo: **no hay que "arreglarlo"**.

---

## 4. Invariantes

1. Los servicios siguen sirviendo sus archivos en `/media/...`. El prefijo público no cambia
   rutas internas; el Gateway es quien quita el prefijo.
2. En base se guarda la **clave**, no la URL (`avatarKey`, `headerKey`, `storageKey`). La URL
   se calcula al responder, así que un cambio de prefijo aplica también a imágenes ya subidas,
   sin migración de datos.
3. Post reenvía `avatarUrl` y `headerUrl` de identity sin reescribirlos.
4. Sin variables configuradas, cada respuesta es idéntica byte a byte a la actual.
5. Ninguna URL emitida contiene un host interno (`http://identity-service:8080`, IPs de Pod,
   etc.). Los valores configurados son relativos a la raíz pública o absolutos públicos.
6. La URL del avatar por defecto conserva el nombre `default-avatar` (Mobile la detecta por
   ese nombre).
7. El formato de clave `{uuid}.{ext}` no cambia.

---

## 5. Alcance

**identity-service**
- `MediaUrls` emite con el prefijo configurado para avatar, portada y avatar por defecto.
- Propiedad `app.media.public-prefix=${MEDIA_PUBLIC_PREFIX:/media}` en `application.properties`,
  validada al iniciar.
- Tests de emisión con prefijo por defecto, con `/api/identity/media` y con `/` final.
- `README.md` y `.env.sample`: variable nueva.

**post-service**
- `publicPostImage` emite con `MEDIA_PUBLIC_PREFIX`.
- `fallbackAuthor` (`feed-card.ts:47,55`) usa `IDENTITY_DEFAULT_AVATAR_URL`; no queda el
  literal `/media/default-avatar.svg` en `src/` fuera del default de configuración.
- Validación al iniciar de ambas variables.
- Tests de emisión con defaults y con valores de despliegue.
- `README.md` y `.env.example`: variables nuevas.

**udesa-x**
- Este spec.
- `api-gateway/docs/public-routes.md#urls-de-media` enlaza a este spec como fuente de la
  regla de emisión y resolución.

*Sugerencia de implementación, no requisito:* `MediaUrls` hoy es estático y se llama desde
métodos `from(...)` de los DTOs; la forma de inyectar el prefijo (bean, parámetro, holder de
configuración) la decide la implementación, siguiendo el estilo existente de identity.

---

## 6. Fuera de alcance

- Cambios de código en Mobile (→ #202, migración a base única).
- Backoffice: el login administrativo ya está integrado (backoffice-web#1); todavía no
  muestra media. Cuando lo haga, aplica la regla de 3.4.
- Cómo monta el Gateway el prefijo `/api` (ya convergido en #211/#212).
- Storage durable, URLs firmadas y CDN (→ #204).
- Supervivencia de imágenes a un redeploy de los pods: #204 ya la exige explícitamente. En
  #191 ese punto se reemplaza por la validación E2E de URLs a través del Gateway (AC.9).
- Aislamiento de red de los `/media` directos de cada servicio (→ #203).
- Cambiar el tipo de `avatarUrl` o el formato de clave.

---

## 7. Dependencias y riesgos

- **Configuración de despliegue.** Los ConfigMaps de identity (identity-service#39) y post
  (post-service#31) están en PRs abiertos con revisión obligatoria de Mati. #191 no los
  modifica: esos PRs incorporan las claves de la tabla "Valores para los manifiestos K8s"
  (3.2). Sin ellas, el despliegue emite `/media/...` y las imágenes dan 404 a través del
  Gateway.
- **Orden de merge.** Por D3, identity y post pueden mergearse antes o después del Gateway y
  de Mobile sin romper nada: el default preserva el comportamiento actual.
- **Orden de activación en deploy.** Los valores de despliegue de 3.2 se activan en el mismo
  deploy que la migración de Mobile a base única (#202). Activarlos antes rompe avatares y
  portadas (`absoluteUrl` concatena la base: duplica `/api` o pide a identity una ruta que no
  sirve). También rompe las imágenes de post si su base todavía apunta al servicio directo:
  `resolvePostImageUrl` usa ese origen, donde `/api/posts/media/...` no existe. No
  es una restricción nueva: antes de #202 Mobile tampoco puede hablar con el Gateway, porque
  sus paths no llevan prefijo de servicio. También requieren un Gateway con `/api` (#211 o
  #212 mergeado). #211 ya está integrado en `main` y publica `/api/...`; sigue pendiente
  activar conjuntamente la configuración de servicios y clientes.
- **Riesgo aceptado (D3).** Olvidar la variable en un ambiente con Gateway produce 404 de
  imágenes, no un error al arrancar. Se mitiga con los valores en los ConfigMaps y con el
  smoke de AC.9.
- **Rollback.** Revertir el cambio o quitar las variables vuelve a emitir `/media/...`. No hay
  datos que migrar (invariante 2).

---

## 8. Criterios de aceptación

| ID | Criterio |
|---|---|
| AC.1 | Este spec (opción, prefijos exactos y variables) queda aprobado en el PR de `udesa-x`. |
| AC.2 | identity con `MEDIA_PUBLIC_PREFIX=/api/identity/media` emite `/api/identity/media/{key}` para avatar y portada, y `/api/identity/media/default-avatar.svg` para el avatar por defecto, en las cuatro respuestas de 3.1. |
| AC.3 | post con `MEDIA_PUBLIC_PREFIX=/api/posts/media` emite `/api/posts/media/{storageKey}` en toda respuesta con `images`. |
| AC.4 | post usa `IDENTITY_DEFAULT_AVATAR_URL` para autores eliminados y no disponibles; no queda el literal cruzado en `src/`. |
| AC.5 | Sin variables, identity y post emiten exactamente las URLs actuales (no regresión). |
| AC.6 | Un valor inválido (vacío, sin `/` inicial ni esquema `http(s)`) impide iniciar el servicio con un mensaje que nombra la variable; una `/` final no produce `//`. |
| AC.7 | Una imagen subida antes de configurar el prefijo se emite con el prefijo nuevo (la clave guardada no cambia). |
| AC.8 | La regla de 3.4 y las variables de 3.2 quedan documentadas en este spec y en los README de cada servicio. |
| AC.9 | Con Gateway + identity + post locales y los valores de despliegue, un `GET` a través del Gateway de cada URL emitida (avatar subido, portada, avatar por defecto, imagen de post, fallback de autor) responde 200 con el `Content-Type` correcto. |

---

## 9. Validación esperada

Cada repo corre su suite y muestra el output real.

- **identity**: `./mvnw test`. Tests nuevos: emisión con default, con prefijo de despliegue y
  con `/` final; arranque fallido con valor inválido; imagen preexistente con prefijo nuevo.
- **post**: `npm test`, `npm run test:integration`, `npm run lint`, `npm run build`. Tests
  nuevos: `publicPostImage` y `fallbackAuthor` con defaults y con valores de despliegue;
  validación de configuración.
- **Smoke E2E (AC.9)**: `curl -i` contra el Gateway para cada tipo de URL emitida. Requiere el
  Gateway con prefijo `/api` (#211 o #212, o su rama local). Si no entra en Sprint 6, queda
  **pendiente explícito**, no se cierra en silencio.

---

## 10. Impacto en documentación

- `api-gateway/docs/public-routes.md#urls-de-media`: enlace a este spec.
- `api-gateway/README.md`: la nota "Integración de media pendiente antes de mergear" se
  actualiza cuando identity y post estén mergeados con la variable y los ConfigMaps la fijen.
- README y archivo de ejemplo de entorno de identity y post: variables de 3.2.
- Registro de decisiones: D0–D4 quedan en la sección 2 de este spec, que es el registro
  durable (misma convención que el spec de #9; `.ai/decisions.md` no está versionado).
