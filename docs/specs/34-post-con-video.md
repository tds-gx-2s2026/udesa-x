# Spec — #34 [E.2 H15] Post con Video

Estado: aceptada · Issues: tds-gx-2s2026/udesa-x#34 (historia), #122 (back), #124 (front)
Alcance: transversal (post-service, api-gateway, udesa-x-mobile)
Base revisada: post-service `0df600f`, udesa-x `7c9db17`, udesa-x-mobile `aeae8d3`.

Vive en `udesa-x` porque la historia toca tres repos y ninguno alcanza para validarla solo.

---

## 1. Problema y resultado esperado

Hoy un post lleva texto y hasta cuatro imágenes JPG o PNG. Las reglas están en las specs de
post-service [105](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/105-post-images.md)
(subida y validación) y [221](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/221-media-s3.md)
(storage en S3), y en [#191](191-url-publica-de-media.md) (URL pública). La historia pide adjuntar
un video: MP4, de hasta 140 segundos y 512 MB, uno solo por post y nunca junto con fotos.

Resultado esperado: `POST /posts` acepta un archivo `video` en el mismo multipart que hoy usan las
imágenes. post-service lo valida con los bytes reales, lo guarda en el mismo storage y lo sirve
por la misma ruta de media, con soporte de `Range`. La app deja elegir un video, lo valida antes
de subirlo y lo reproduce cuando el usuario lo toca.

---

## 2. Decisiones aceptadas

Extienden el [ADR 0006](../adr/0006-media-en-s3-con-irsa.md) a los videos sin cambiarlo.

| # | Decisión | Descartado |
|---|---|---|
| D1 | El video sigue el camino de las imágenes: multipart por el Gateway hasta post-service, el mismo bucket privado con el prefijo `posts/` y la misma abstracción de storage. | Que la app suba directo a S3 con una URL firmada: pide un ADR nuevo, otro camino en desarrollo local y limpiar subidas abandonadas. |
| D2 | 512 MB son 512 MiB: 536.870.912 bytes. Es el mismo criterio que «1 MB» = 1 MiB en las imágenes. | 512.000.000 bytes. |
| D3 | Se rechaza temprano: la firma `ftyp` se mira en los primeros bytes, antes de escribir; el tamaño se corta mientras llega el stream; foto más video se rechaza apenas aparece la segunda clase de archivo. | Validar todo al final: guarda hasta 512 MiB para después rechazarlos. |
| D4 | El contenedor se valida con el archivo completo en un temporal, con un parser propio de cajas MP4 y sin dependencias nuevas (sección 3.4). | `ffprobe`, que suma un binario a la imagen y CPU en un pod de 500m; una librería de MP4 para leer tres cajas. |
| D5 | El temporal se sube una sola vez al storage. El storage gana un método que recibe la ruta del archivo y su tamaño. | Pasarle un stream y que el adaptador S3 vuelva a volcarlo a disco: dos temporales de hasta 512 MiB y más tiempo después de recibir el body. |
| D6 | La lectura de media de posts acepta un único rango `Range: bytes=…` y responde 206. Aplica a toda la media de posts, no sólo a videos. | Sin `Range`: el reproductor de iOS no reproduce MP4 servido por HTTP. |
| D7 | Contrato: `video: { url, durationMs } \| null` al lado de `images` en toda representación que hoy tiene `images`. | Exponer tamaño, MIME o key: la spec 105 no deja salir datos internos. |
| D8 | Ciclo de vida igual que las imágenes: borrar el post borra el video (best-effort) y la baja de cuenta borra los videos del autor y vacía el campo, de forma idempotente. | — |
| D9 | `server.requestTimeout` de Node pasa de 5 a 15 minutos en api-gateway y post-service, con default en el código y la variable `HTTP_REQUEST_TIMEOUT_MS`. `headersTimeout` y `UPSTREAM_TIMEOUT_MS` no cambian. | Dejar 5 minutos: subir 512 MiB pediría al menos 14 Mbps sostenidos. |
| D10 | En la app, un botón de video aparte del de fotos. Al elegir se valida MP4, duración y tamaño; fotos y video se excluyen. En iOS el selector convierte a MP4 H.264 720p (`videoExportPreset: H264_1280x720`). Se reproduce con `expo-video` (dependencia nueva; tiene versión para el SDK 57), y el reproductor se crea recién cuando el usuario toca el video. | Un reproductor por tarjeta en el feed; mandar el MOV del iPhone, que el backend rechaza por CA.3. |

No hay ADR nuevo: no cambia ninguna frontera entre servicios y las decisiones se pueden revertir
sin migrar datos.

---

## 3. Contrato

### 3.1 Crear un post con video

`POST /posts` (por el Gateway, `POST /api/posts`) acepta `multipart/form-data` con:

- `content`: obligatorio, con las reglas actuales (H1);
- `quotedPostId`: opcional, como hoy (una cita también puede llevar video);
- `images`: de cero a cuatro archivos, **o**
- `video`: cero o un archivo.

El pedido JSON y el multipart con imágenes siguen igual; la respuesta suma `video: null`.

Respuesta `201`:

```json
{
  "id": "post-id",
  "authorId": "author-id",
  "type": "ORIGINAL",
  "content": "Texto del post",
  "createdAt": "2026-11-12T15:00:00.000Z",
  "likesCount": 0,
  "retweetsCount": 0,
  "repliesCount": 0,
  "images": [],
  "video": {
    "url": "/api/posts/media/550e8400-e29b-41d4-a716-446655440000.mp4",
    "durationMs": 42500
  }
}
```

`url` sigue las reglas de #191: es opaca y lleva el prefijo público configurado. `durationMs` es
la duración en milisegundos, redondeada hacia abajo.

Rechazos. Ninguno deja post, objeto en el storage ni archivo temporal.

| Caso | Código | Mensaje |
|---|---|---|
| Fotos y video en el mismo pedido | 400 | Un post lleva fotos o un video, no ambos |
| Más de un archivo en `video` | 400 | Se acepta un solo video |
| Video vacío, sin `ftyp` o con un contenedor que no es MP4 (incluye QuickTime `.mov`) | 400 | El video debe ser MP4 |
| MP4 sin pista de video (por ejemplo, sólo audio) | 400 | El archivo no tiene video |
| Duración ilegible o igual a cero | 400 | No se pudo leer la duración del video |
| Duración mayor a 140 s | 400 | El video no puede superar los 140 segundos |
| Más de 536.870.912 bytes | 413 | El video supera 512 MB |

Los 400, 401, 429 y 503 que ya existen no cambian.

### 3.2 Dónde aparece `video`

En toda representación que hoy tiene `images`: el post creado, `GET /posts/:id`, las tarjetas de
feed, perfil, bookmarks y búsqueda, y `quoteOf`. Vale `null` cuando el post no tiene video, está
borrado (tombstone) o su autor se dio de baja, igual que `images` vale `[]` en esos casos. Las
respuestas siempre tienen `video: null`. Los documentos anteriores a este cambio se leen con
`video: null`. Un `quoteOf` cuyo citado está borrado o es de un autor dado de baja sigue siendo
`{ "deleted": true }`, sin `images` ni `video`, como hasta ahora.

### 3.3 Leer media con `Range`

`GET /media/{uuid}.mp4` (por el Gateway, `/api/posts/media/{uuid}.mp4`) es público, como las
imágenes, y responde `Content-Type: video/mp4`. Para toda la media de posts:

| Pedido | Respuesta |
|---|---|
| Sin `Range` | 200, cuerpo completo, `Content-Length` y `Accept-Ranges: bytes` |
| `Range: bytes=a-b`, `bytes=a-` o `bytes=-n`, satisfacible | 206, sólo esos bytes, `Content-Range: bytes a-b/total`, `Content-Length` y `Accept-Ranges: bytes` |
| Rango que empieza en o después del final del archivo | 416 con `Content-Range: bytes */total` |
| Varios rangos, o un `Range` mal formado | Se ignora el header: 200 completo |
| Key inexistente o inválida | 404, como hoy |

El Gateway reenvía `Range` y devuelve el 206 o el 416 con sus headers sin tocarlos.

### 3.4 Validación del contenedor

Sobre el archivo completo:

1. **Firma:** los bytes 4 a 8 son `ftyp`. Se comprueba con los primeros bytes, antes de escribir el temporal.
2. **Marca:** la marca mayor (*major brand*) de `ftyp` no es `qt  `, y la marca mayor o alguna compatible es una de `isom`, `iso2` a `iso9`, `mp41`, `mp42`, `mp71`, `avc1` o `M4V `.
3. **`moov`:** se recorren las cajas de primer nivel saltando su contenido, así que da igual si `moov` está al principio o al final. Se aceptan cajas con tamaño de 32 bits, de 64 bits (`size = 1`) y hasta el final del archivo (`size = 0`). Una `moov` de más de 16 MiB, o un archivo con más de 1024 cajas de primer nivel, se rechaza como contenedor inválido. El tope evita que un archivo de 512 MiB hecho de cajas de 8 bytes obligue a millones de lecturas; un MP4 real tiene unas pocas, y uno fragmentado de 140 s, unos cientos.
4. **Duración:** se lee `mvhd` en versión 0 o 1. Se acepta si `duración ≤ 140 × timescale`, una comparación entre enteros. Si el timescale vale 0, la duración vale 0 o es la marca de «desconocida», es ilegible.
5. **Pista de video:** dentro de `moov` hay al menos una `trak` cuyo `mdia/hdlr` tiene el tipo `vide`.

### 3.5 Persistencia

En MongoDB, el post suma un campo opcional `video: { storageKey, mimeType: 'video/mp4', sizeBytes,
durationMs }`. Es aditivo y no requiere migración. La key es `{uuid}.mp4` y el objeto en S3,
`posts/{uuid}.mp4`. Un post tiene imágenes, o un video, o ninguno de los dos.

---

## 4. Invariantes

1. `authorId` sale del JWT; `content` es obligatorio y tiene hasta 280 caracteres; el límite de 30 posts por hora y los contadores no cambian.
2. Los posts JSON y los posts con imágenes se comportan igual que antes, salvo el campo nuevo `video: null`.
3. Ningún archivo se carga entero en memoria y el límite de tamaño se aplica sobre el stream.
4. El bucket sigue privado: ningún cliente lee S3 directo y la URL sale del prefijo de #191.
5. MongoDB no guarda bytes, y la respuesta pública no expone key, MIME ni tamaño.
6. Un pedido rechazado no deja post, objeto en el storage ni archivo temporal.

---

## 5. Alcance

**post-service (#122)**
- `POST /posts` acepta el campo `video` y aplica los rechazos de 3.1.
- Validación de 3.4, almacenamiento con un solo upload desde el temporal (D5) y persistencia de 3.5.
- `video` en todas las representaciones de 3.2.
- `GET /media/:identifier` con `Range` (3.3), `Content-Length` y `Content-Type` de video.
- Borrar un post y dar de baja una cuenta incluyen el video (D8). La consulta de la baja hoy filtra posts con `images.0`, así que tiene que encontrar también los posts que sólo tienen video.
- `HTTP_REQUEST_TIMEOUT_MS` con default de 15 minutos (D9).
- Tests y README.

**api-gateway (udesa-x)**
- `HTTP_REQUEST_TIMEOUT_MS` con default de 15 minutos (D9).
- Test de que `Range` llega al servicio y de que el 206 y `Content-Range` vuelven sin cambios.
- README.

**udesa-x-mobile (#124)**
- Botón «Agregar video» en el formulario de post y de cita. Valida MP4, hasta 140 s y hasta 512 MiB. Con un video elegido no se pueden sumar fotos, y al revés. Se puede quitar el video antes de publicar.
- En iOS el selector convierte a MP4 H.264 720p.
- `createPost` manda el campo `video`.
- Tipo `Post.video` y componente de video en la tarjeta de post y en la cita. Muestra la duración; al tocar crea el reproductor y lo arranca.
- Dependencia `expo-video`, instalada con `npx expo install expo-video`.
- Tests.

**udesa-x (docs)**
- Esta spec y su entrada en el índice `docs/README.md`.

Sugerencias de implementación, que no son requisitos: un `PostVideosService` al lado de
`PostImagesService`; el parser en un archivo propio dentro de `src/posts/media/`; en la app, la
validación de la selección como función pura en `lib/`, igual que `post-image-selection.ts`.

---

## 6. Fuera de alcance

- Miniaturas, transcodificación o compresión en el servidor.
- Barra de progreso de subida, y edición o recorte del video en la app.
- Videos en respuestas.
- Autoplay o precarga en el feed.
- HLS o DASH, CDN y URLs firmadas.
- Moderación y antivirus.
- Cambios en manifiestos de Kubernetes y ConfigMaps: los defaults alcanzan.

---

## 7. Dependencias, riesgos y rollback

- **Inactividad después del body.** El Gateway corta a los 30 s sin tráfico (`UPSTREAM_TIMEOUT_MS`) y el ALB a los 60 s. Validar el archivo y subirlo a S3 tiene que entrar en ese tiempo. Si un video muy grande lo excede, la app recibe 502 o 504 aunque el post se cree. Se valida en EKS con un archivo cercano a 512 MiB. Si falla, la mitigación es un timeout mayor sólo para `POST /posts`.
- **Disco del pod.** Cada subida en curso ocupa hasta 512 MiB en el temporal. Hoy el pod no tiene límite de `ephemeral-storage`.
- **Conversión en iOS.** Tarda unos segundos en videos largos; el 720p baja el tamaño y el tiempo de subida.
- **Rate limit de media.** El reproductor hace varios pedidos con `Range` por video. Entran en el cupo de lecturas de media (1000 cada 15 minutos por IP).
- **Orden de merge.** post-service primero, porque es compatible hacia atrás. El Gateway, en cualquier momento. Mobile, después de que post-service esté desplegado.
- **Rollback.** Revertir el código. El campo de MongoDB es aditivo: una versión anterior lo ignora y los videos dejan de mostrarse, pero los datos y los objetos se conservan para volver a desplegar.

---

## 8. Criterios de aceptación

| ID | Criterio | Origen |
|---|---|---|
| AC.1 | Un video de exactamente 140 s se acepta y uno de 140 s más una unidad de timescale se rechaza con 400. La app no deja elegir un video de más de 140 s y dice por qué. | CA.1 |
| AC.2 | Un video de 536.870.912 bytes se acepta y uno de 536.870.913 se rechaza con 413, sin dejar objeto ni temporal. La app no deja elegir un video de más de 512 MiB y dice por qué. | CA.2 |
| AC.3 | Un MP4 real se acepta aunque su nombre o su MIME declarado mientan. Un MOV (`qt  `), un M4A sin video, un archivo sin `ftyp` y uno vacío se rechazan con 400. | CA.3 |
| AC.4 | Dos archivos en `video` se rechazan con 400. La app deja elegir un solo video. | CA.4 |
| AC.5 | Fotos y video en el mismo pedido se rechazan con 400, sin dejar objetos. En la app, elegir uno deshabilita el otro. | CA.5 |
| AC.6 | El post creado, `GET /posts/:id`, el feed, el perfil y `quoteOf` traen `video` con `url` y `durationMs`. Vale `null` en posts sin video, borrados, de autores dados de baja, en respuestas y en documentos anteriores; un `quoteOf` borrado sigue siendo `{ "deleted": true }`. | 3.2 |
| AC.7 | `GET` de un `.mp4` responde 200 con `Content-Length`, `Accept-Ranges` y `video/mp4`; con `Range` responde 206 con los bytes exactos y `Content-Range`; con un rango insatisfacible, 416. Lo mismo pasando por el Gateway. | 3.3 |
| AC.8 | Borrar un post borra su video. La baja de cuenta borra los videos, incluidos los de posts que sólo tienen video, y vacía el campo; una segunda ejecución no falla. | D8 |
| AC.9 | `moov` al final del archivo, cajas de 64 bits y `mvhd` versión 1 se leen bien. | 3.4 |
| AC.10 | Gateway y post-service arrancan con `requestTimeout` de 15 minutos, o con el valor de `HTTP_REQUEST_TIMEOUT_MS`. Un valor inválido impide arrancar con un mensaje que nombra la variable. | D9 |
| AC.11 | En la app, el video de un post se reproduce al tocarlo y muestra su duración antes. | #124 |
| AC.12 | Las suites y gates de cobertura de los tres repos quedan en verde. | DoD |

---

## 9. Validación

Cada repo corre sus gates y se muestra la salida real:

- **post-service:** `npm test -- --runInBand`, `npm run test:cov`, `npm run test:integration` (con MongoDB), `npm run build`, `npm run lint`, `npm run format:check`. Los casos borde del parser usan cajas armadas en el test. Los archivos reales (MP4 corto, MOV, `moov` al final, M4A) son fixtures chicos generados con ffmpeg.
- **api-gateway:** `npm run lint`, `npm run build` y `npm run test:coverage` (85 % en las cuatro métricas).
- **udesa-x-mobile:** `npm run lint`, `npm run typecheck`, `npm run test:coverage` y `npm run test:component`.
- **Smoke local:** Gateway y post-service levantados; `curl` de un `POST /api/posts` con video y de un `GET` con `Range` por el Gateway.

Pendientes explícitos, que no se cierran en silencio:
- la subida de un archivo cercano a 512 MiB en EKS (riesgo de la sección 7);
- la reproducción en un iPhone y en un Android reales.

---

## 10. Impacto en documentación

- post-service: `README.md` (multipart con `video`, límites, rechazos, `Range`) y `.env.example` (`HTTP_REQUEST_TIMEOUT_MS`).
- api-gateway: `README.md` (`HTTP_REQUEST_TIMEOUT_MS`).
- udesa-x-mobile: `README.md`, si documenta lo que se puede adjuntar a un post.
- `docs/README.md`: entrada de esta spec.
