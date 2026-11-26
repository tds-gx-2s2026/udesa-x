# Bases de datos

Cada servicio tiene su propia base y no lee la de otro ([ADR 0002](adr/0002-una-base-por-servicio.md)). En cada sección está por qué esa base es relacional o de documentos.

| Servicio | Motor | Dónde corre | Cómo cambia el esquema |
|---|---|---|---|
| identity-service | PostgreSQL | Neon | Flyway, `src/main/resources/db/migration/` |
| social-service | PostgreSQL | Neon | Alembic, `alembic/versions/` |
| post-service | MongoDB | MongoDB Atlas | Scripts en `migrations/` |
| api-gateway | No tiene base | | |

Las imágenes no se guardan en ninguna base: van a S3, y en la base queda la key, que es el nombre del archivo en el bucket ([ADR 0006](adr/0006-media-en-s3-con-irsa.md)).

![Modelo de datos](img/modelo-de-datos.jpeg)

Este es el diagrama de la entrega intermedia, con todas las columnas. Abajo está cada base en texto, más resumida, para poder actualizarla junto con el código.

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

- `users` también guarda el hash de la contraseña, los intentos fallidos y los bloqueos temporales de login, la suspensión hecha por un admin y en qué estado está el aviso de baja a social y a post ([ADR 0005](adr/0005-baja-de-cuenta-con-reconciliacion.md)).
- Cada login abre una sesión en `auth_sessions`, y cada refresh token pertenece a una sesión. En cada request autenticado, el Gateway le pregunta a identity si la sesión sigue activa ([ADR 0003](adr/0003-gateway-unica-entrada-y-sesion-en-cada-request.md)).
- `admin_audit_logs` guarda las acciones administrativas que terminaron bien: ID y email del administrador al momento de la acción, acción, ID de la cuenta afectada (si corresponde), detalle opcional y fecha y hora. Sirve para consultar el historial de cambios sensibles y exportaciones; es de solo agregado: los registros no se modifican ni se borran (#55).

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
- `lists` guarda las listas personalizadas de cada usuario (#42). `uq_lists_owner_name` es un índice único sobre `(owner_id, lower(name))`, así que dos listas del mismo dueño no pueden llamarse igual sin importar las mayúsculas. El índice `(owner_id, created_at desc)` sirve para listarlas de la más nueva a la más vieja.
- `list_members` guarda quién está en cada lista. Su PK es `(list_id, member_id)`, que impide miembros repetidos, y `list_id` es FK a `lists` con `ON DELETE CASCADE`: al borrar una lista se borran sus miembros. El índice sobre `member_id` sirve para buscar en qué listas está una persona. `member_id` no tiene FK porque el usuario vive en identity.

## post-service

**Por qué documentos.** Un post puede ser original, repost o respuesta, puede tener imágenes o no, y guarda sus likes. Todo eso entra en un solo documento, sin que todos los posts tengan los mismos campos. PostgreSQL también podría guardar los posts; elegimos MongoDB porque el modelo de documentos encaja con este dominio y porque el enunciado pide al menos dos tipos de base.

```mermaid
erDiagram
    posts ||--o{ posts : "referencedPostId (repost o respuesta)"
    posts {
        ObjectId _id PK
        string authorId "userId de identity"
        string type "ORIGINAL, RETWEET o REPLY"
        string referencedPostId
        string content
        number likesCount
        string_array likedBy "userIds de identity"
        image_array images "storageKey, mimeType, sizeBytes"
        boolean deleted
        boolean authorDeleted
        date createdAt
    }
```

- Todo es una sola colección. Los reposts y las respuestas son posts que apuntan a otro con `referencedPostId`, y las imágenes van embebidas en el mismo documento.
- Un índice único parcial impide repostear dos veces el mismo post.
- Hay índices para el feed, los hilos y la búsqueda (`post.schema.ts` y `migrations/`).
- Los likes se guardan dentro del post: `likedBy` y `likesCount`.
