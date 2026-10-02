# Bases de datos

Cada servicio tiene su propia base y no lee la de otro. Por qué cada uno usa ese motor está en el [ADR 0002](adr/0002-una-base-por-servicio.md).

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
```

- `users` también guarda el hash de la contraseña, los intentos fallidos y los bloqueos temporales de login, la suspensión hecha por un admin y en qué estado está el aviso de baja a social y a post ([ADR 0005](adr/0005-baja-de-cuenta-con-reconciliacion.md)).
- Cada login abre una sesión en `auth_sessions`, y cada refresh token pertenece a una sesión. En cada request autenticado, el Gateway le pregunta a identity si la sesión sigue activa ([ADR 0003](adr/0003-gateway-unica-entrada-y-sesion-en-cada-request.md)).

## social-service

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
```

- Las tablas no tienen FK entre sí ni hacia identity, porque los usuarios viven en otra base.
- La base misma controla las reglas de follows y bloqueos:
  - no hay follows ni bloqueos repetidos (`uq_follow_pair`, `uq_block_pair`);
  - nadie se sigue ni se bloquea a sí mismo (`ck_no_self_follow`, `ck_no_self_block`).
- Un follow a una cuenta privada queda `PENDING` hasta que lo aceptan. Los contadores de seguidores se calculan a partir de los follows aceptados.
- `follow_request_log` sirve para limitar cuántas solicitudes de follow manda alguien en una ventana de tiempo.

## post-service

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
