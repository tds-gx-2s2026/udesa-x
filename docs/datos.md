# Bases de datos

Cada servicio tiene su propia base y no lee la de otro ([ADR 0002](adr/0002-una-base-por-servicio.md)). En cada sección está por qué esa base es relacional o de documentos.

| Servicio | Motor | Dónde corre | Cómo cambia el esquema |
|---|---|---|---|
| identity-service | PostgreSQL 18 | RDS, base `identity_db` | Flyway, `src/main/resources/db/migration/` |
| social-service | PostgreSQL 18 | RDS, base `social_db` | Alembic, `alembic/versions/` |
| messaging-service | PostgreSQL | RDS, base `messaging_db` | Alembic, `alembic/versions/` |
| post-service | MongoDB | Atlas, base `post_service` | Scripts en `migrations/`; Mongoose crea los índices al arrancar |
| notification-service | MongoDB | Atlas, base `notification_db` | El servicio crea los índices al arrancar |
| ai-service | No tiene base | | |
| api-gateway | Redis, solo para las cuotas del asistente | En el cluster, sin disco | |

Las tres bases de PostgreSQL están en la misma instancia de RDS (`tds-group-2-db`), privada y dentro de la VPC del cluster, cada una con su usuario. Hasta octubre identity y social estaban en Neon; se migraron a RDS con las bases vacías ([spec #254](specs/254-migracion-rds.md)). Las migraciones corren en un init container. En identity, además, el usuario que migra es distinto del que usa la aplicación ([#253](https://github.com/tds-gx-2s2026/identity-service/blob/main/docs/specs/253-credenciales-flyway-y-aplicacion.md)).

post y notification usan el mismo cluster de Atlas, cada uno con su base y un usuario que solo puede escribir en ella.

Las imágenes y los videos van a S3; en la base queda solo el nombre del archivo en el bucket ([ADR 0006](adr/0006-media-en-s3-con-irsa.md)).

![Modelo de datos](img/modelo-de-datos.jpeg)

Este es el diagrama de la entrega intermedia, con las tres primeras bases y todas sus columnas. Abajo está cada base en texto, más resumida y al día.

## identity-service

**Por qué relacional.** Las cuentas tienen una estructura fija y relaciones: las sesiones y los tokens dependen del usuario. El email y el nombre de usuario tienen que ser únicos aunque lleguen dos registros a la vez, y eso lo garantiza la base con restricciones únicas, no el código.

```mermaid
erDiagram
    users ||--o{ auth_sessions : "abre"
    users ||--o{ refresh_tokens : "tiene"
    auth_sessions ||--o{ refresh_tokens : "emite"
    users ||--o{ email_verification_tokens : "recibe"

    users {
        uuid id PK
        varchar email UK
        varchar username_normalized UK
        varchar role
        varchar status
        boolean is_private
        varchar avatar_key
        varchar header_key
        timestamptz deleted_at
    }
    auth_sessions {
        uuid id PK
        uuid user_id FK
        timestamptz revoked_at
    }
    refresh_tokens {
        uuid id PK
        uuid user_id FK
        uuid session_id FK
        varchar token_hash UK
        boolean revoked
    }
    email_verification_tokens {
        uuid id PK
        uuid user_id FK
        varchar token UK
        boolean used
    }
    admin_audit_logs {
        bigint id PK
        timestamptz created_at
        uuid actor_id
        varchar actor_email
        varchar action
        uuid target_user_id
        text detail
    }
```

- `users` también guarda el hash de la contraseña, los intentos fallidos y los bloqueos temporales de login, la suspensión hecha por un admin y en qué estado está el aviso de baja a social, a post y a messaging ([ADR 0005](adr/0005-baja-de-cuenta-con-reconciliacion.md)).
- Cada login abre una sesión en `auth_sessions`, y cada refresh token pertenece a una sesión. En cada request autenticado, el Gateway le pregunta a identity si la sesión sigue activa ([ADR 0003](adr/0003-gateway-unica-entrada-y-sesion-en-cada-request.md)).
- `last_login_at` es la fecha del último ingreso. Una cuenta pasa a `UNDER_REVIEW` cuando la denuncian cinco cuentas distintas (#133): como `SUSPENDED`, no puede iniciar sesión.
- `admin_audit_logs` registra las acciones de los administradores que terminaron bien: quién, qué, sobre qué cuenta y cuándo. Los registros no se modifican ni se borran (#55).

- `feedback_reports` guarda lo que mandan los usuarios desde Configuración (#16): texto de hasta 500 caracteres, plataforma y versión de la app. La misma fila lleva el estado del mail a soporte (intentos, próximo intento, enviado) y la revisión del backoffice: `NEW`, `READ` o `RESOLVED`, con quién y cuándo (#61, [ADR 0010](adr/0010-feedback-en-identity-y-entrega-reintentable.md)).

## social-service

**Por qué relacional.** Los follows y los bloqueos son relaciones entre usuarios, con reglas que conviene que haga cumplir la base: que no haya follows repetidos, que nadie se siga a sí mismo, y que un bloqueo borre los follows de las dos direcciones en la misma transacción.

```mermaid
erDiagram
    follows {
        uuid id PK
        uuid follower_id "userId de identity"
        uuid followee_id "userId de identity"
        enum status "PENDING o ACCEPTED"
        timestamptz accepted_at
    }
    blocks {
        uuid id PK
        uuid blocker_id "userId de identity"
        uuid blocked_id "userId de identity"
        timestamptz created_at
    }
    follow_request_log {
        uuid id PK
        uuid follower_id "userId de identity"
        timestamptz created_at
    }
    lists {
        uuid id PK
        uuid owner_id "userId de identity"
        varchar name "hasta 25 caracteres"
        timestamptz created_at
        timestamptz updated_at
    }
    list_members {
        uuid list_id PK, FK
        uuid member_id PK "userId de identity"
        timestamptz added_at
    }
    lists ||--o{ list_members : contiene
```

- Salvo `list_members` hacia `lists`, las tablas no tienen FK entre sí ni hacia identity, porque los usuarios viven en otra base.
- Las reglas son restricciones de las tablas: `uq_follow_pair` y `uq_block_pair` impiden repetidos, y `ck_no_self_follow` y `ck_no_self_block` impiden seguirse o bloquearse a uno mismo.
- Un follow a una cuenta privada queda `PENDING` hasta que lo aceptan. Los contadores de seguidores se calculan a partir de los follows aceptados.
- `follow_request_log` sirve para limitar cuántas solicitudes de follow manda alguien en una ventana de tiempo.
- `reports` guarda las denuncias (#39): quién denuncia, a quién, el motivo (spam, acoso, contenido inapropiado o suplantación) y el estado (`PENDING`, `DISMISSED` o `RESOLVED`). Nadie puede denunciarse a sí mismo y el mismo par puede repetirse recién a las 24 horas.
- En `mutes` está a quién silenció cada usuario (#44), sin pares repetidos y sin poder silenciarse a uno mismo.
- `notification_outbox` acumula los avisos de nuevo seguidor, en la misma transacción que el follow, hasta que se entregan a notification ([ADR 0007](adr/0007-notificaciones-en-servicio-propio-con-outbox.md)). Los enviados se borran a los 7 días.
- `lists` guarda las listas personalizadas de cada usuario (#42). `uq_lists_owner_name` es un índice único sobre `(owner_id, lower(name))`, así que dos listas del mismo dueño no pueden llamarse igual sin importar las mayúsculas. El índice `(owner_id, created_at desc)` sirve para listarlas de la más nueva a la más vieja.
- `list_members` guarda quién está en cada lista. Su PK es `(list_id, member_id)`, que impide miembros repetidos, y `list_id` es FK a `lists` con `ON DELETE CASCADE`: al borrar una lista se borran sus miembros. El índice sobre `member_id` sirve para buscar en qué listas está una persona.

## post-service

**Por qué documentos.** Un post puede ser original, repost, respuesta o cita, puede tener imágenes o un video, y guarda sus likes. Todo eso entra en un solo documento, sin que todos los posts tengan los mismos campos. PostgreSQL también podría guardar los posts; elegimos MongoDB porque el modelo de documentos encaja con este dominio y porque el enunciado pide al menos dos tipos de base.

```mermaid
erDiagram
    posts ||--o{ posts : "referencedPostId (repost, respuesta o cita)"
    posts {
        ObjectId _id PK
        string authorId "userId de identity"
        string type "ORIGINAL, RETWEET, REPLY o QUOTE"
        string referencedPostId
        string content
        number likesCount
        string_array likedBy "userIds de identity"
        image_array images "storageKey, mimeType, sizeBytes"
        object video "storageKey, mimeType, sizeBytes, durationMs"
        string_array hashtags
        mention_array mentions "userId, username"
        binary embedding "512 dimensiones"
        boolean deleted
        boolean authorDeleted
        date createdAt
    }
```

- Los reposts, las respuestas y las citas son posts que apuntan a otro con `referencedPostId`. Las imágenes o el video van embebidos en el mismo documento; un post tiene uno u otro, no los dos.
- Un índice único parcial impide repostear dos veces el mismo post. Las citas no tienen esa restricción.
- `hashtags` se guarda normalizado (minúsculas, hasta 10 distintos) y `mentions` guarda las cuentas mencionadas, resueltas al publicar.
- `embedding` es el vector del texto del post ([cómo se genera](arquitectura.md#asíncronas)). Lo usan «Para vos» y la búsqueda semántica, con un índice vectorial de Atlas.
- Hay índices para el feed, los hilos y la búsqueda (`post.schema.ts` y `migrations/`).
- Los likes se guardan dentro del post: `likedBy` y `likesCount`.

Además de `posts` hay tres colecciones:

- `bookmarks`: los posts que guardó cada usuario, sin repetir.
- `for_you_lists`: la lista «Para vos» calculada para cada usuario, que vence a los 30 minutos (índice TTL).
- `notificationOutbox`: los eventos de me gusta, respuesta, repost, cita y mención, escritos junto con la acción y pendientes de entrega a notification. Los enviados se borran a los 7 días.

## notification-service

**Por qué documentos.** Reusa el cluster de Atlas que ya tenía post, con una base aparte que post no lee ([ADR 0007](adr/0007-notificaciones-en-servicio-propio-con-outbox.md)). Cada tipo de notificación trae datos distintos: una mención, por ejemplo, suma el hilo y un fragmento del post.

```mermaid
erDiagram
    notifications {
        string eventId UK
        string type
        string recipientId "userId de identity"
        string actorId "userId de identity"
        object target "tipo e id"
        date readAt
        date deletedAt
    }
    devices {
        string userId
        string installationId
        string token UK "token de FCM"
        string platform "ANDROID o IOS"
        boolean active
    }
    push_events {
        string eventId UK
        date receivedAt "TTL de 7 días"
    }
    notification_preferences {
        string _id "userId de identity"
        boolean likes
        boolean reposts
        boolean replies
        boolean mentions
        boolean follows
        boolean directMessages
    }
```

- `notifications` es el centro de notificaciones. `eventId` es único, así que si el outbox reintenta un evento, se guarda una sola vez.
- `devices` guarda los tokens de FCM de cada usuario, uno por instalación de la app.
- `push_events` solo deduplica los avisos de mensajes directos, que mandan push pero no aparecen en el centro.
- `notification_preferences` guarda qué push quiere recibir cada usuario (#49). Si no hay documento, recibe todos.

## messaging-service

**Por qué relacional.** El modelo necesita una sola conversación por par de usuarios y un orden estricto de mensajes dentro de cada una, y RDS no ofrece MongoDB ([ADR 0008](adr/0008-mensajes-directos-en-servicio-propio-con-websockets.md)).

```mermaid
erDiagram
    conversations ||--o{ messages : contiene
    conversations ||--o{ push_outbox : "avisa"
    conversations {
        uuid id PK
        uuid user_low "userId de identity"
        uuid user_high "userId de identity"
        bigint last_seq
        bigint low_last_read_seq
        bigint high_last_read_seq
    }
    messages {
        uuid conversation_id PK, FK
        bigint seq PK
        uuid sender_id "userId de identity"
        varchar client_message_id
        varchar text "1 a 1000 caracteres"
    }
    push_outbox {
        uuid event_id PK
        uuid conversation_id FK
        uuid recipient_id "userId de identity"
        timestamptz sent_at
    }
```

- El par `(user_low, user_high)` es único y se guarda ordenado, así que no puede haber dos conversaciones entre las mismas personas.
- Cada mensaje tiene un número de secuencia dentro de su conversación. Cada participante guarda hasta qué número leyó, y de ahí salen los no leídos.
- `(conversation_id, sender_id, client_message_id)` es único: si la app reenvía un mensaje porque se cortó la conexión, no se duplica.
- `push_outbox` guarda el push para un destinatario desconectado en la misma transacción que el mensaje, sin el texto.

## Redis del asistente

El Gateway guarda en Redis cuántas consultas al asistente hizo cada usuario en el día: una clave por usuario y día, que vence a la medianoche UTC. No tiene disco: si Redis se reinicia, las cuotas del día vuelven a cero ([ADR 0013](adr/0013-cuotas-del-asistente-en-redis-persistente.md)).
