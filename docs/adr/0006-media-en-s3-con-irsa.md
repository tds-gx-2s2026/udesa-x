# ADR 0006: Las imágenes se guardan en S3, con credenciales temporales por IRSA

- Estado: aceptada
- Decidida: septiembre de 2026, en las specs de media de identity y de post. La ServiceAccount compartida se decidió el 2026-10-02.
- Escrita: 2026-10-02

## Contexto

Identity (fotos de perfil y portada) y post (imágenes de posts) guardaban los archivos en el disco del pod. En Kubernetes ese disco se pierde cada vez que el pod se reemplaza, por ejemplo en cada deploy, así que las imágenes desaparecían.

## Decisión

- Las imágenes van al bucket privado `tds-group-2-assets`, con un prefijo por servicio: `identity/` y `posts/`. En la base se guarda la key, que es el nombre del archivo en el bucket. Post guarda además el tipo y el tamaño de cada imagen.
- Los clientes no leen el bucket directo. Cada servicio sirve la imagen por su ruta de media, que pasa por el Gateway, y la URL pública no cambia (spec [#191](../specs/191-url-publica-de-media.md)).
- Los pods no tienen access keys. Usan IRSA (IAM Roles for Service Accounts): la ServiceAccount `tds-group-2-s3-sa` (en `k8s/service-account.yaml`) está asociada al role de IAM `tds-group-2-s3-role`, y AWS le da al pod credenciales temporales.
- Identity y post comparten esa ServiceAccount y ese role.
- El almacenamiento se elige con `MEDIA_STORAGE`: `local` para desarrollo y `s3` en el cluster.

## Alternativas descartadas

- Dar URLs directas de S3 o de CloudFront, o URLs firmadas. Preferimos no cambiar el contrato de media de [#191](https://github.com/tds-gx-2s2026/udesa-x/issues/191) y mantener el bucket privado.
- Una ServiceAccount y un role por servicio: harían falta dos roles en IAM y dos ServiceAccounts, que tiene que aplicar un docente. La compartida ya estaba aplicada y se puede separar después.

## Consecuencias

- Las imágenes sobreviven a los deploys y a los reinicios.
- Cada imagen se descarga a través del servicio, no directo desde S3.
- Identity puede escribir en `posts/` y post en `identity/`. Lo aceptamos porque el bucket se usa solo para esta media.

Fuentes:
- [#204](https://github.com/tds-gx-2s2026/udesa-x/issues/204), [#221](https://github.com/tds-gx-2s2026/udesa-x/issues/221) y [#222](https://github.com/tds-gx-2s2026/udesa-x/issues/222);
- las specs [222-media-s3](https://github.com/tds-gx-2s2026/identity-service/blob/main/docs/specs/222-media-s3.md) de identity (la ServiceAccount compartida es su decisión D12) y [221-media-s3](https://github.com/tds-gx-2s2026/post-service/blob/main/docs/specs/221-media-s3.md) de post.
