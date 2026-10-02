# udesa-x

[![Cobertura del api-gateway](https://github.com/tds-gx-2s2026/udesa-x/raw/badges/coverage.svg)](https://github.com/tds-gx-2s2026/udesa-x/actions/workflows/api-gateway-ci.yml)

UdeSA-X es una red social de microblogging, al estilo de X, para la comunidad de UdeSA. Los estudiantes la usan desde la app mobile, y los administradores moderan desde un backoffice web.

Este repo es el punto de entrada del proyecto. Tiene el backlog (issues y tablero Kanban), el API Gateway, los manifiestos compartidos del cluster y la documentación técnica.

## Documentación

Empezá por [`docs/README.md`](docs/README.md). Es el índice de todo: arquitectura, bases de datos, decisiones de arquitectura (ADRs) y las specs de los seis repos.

## Repos del proyecto

| Repo | Qué es |
|---|---|
| [udesa-x](https://github.com/tds-gx-2s2026/udesa-x) (este) | API Gateway, manifiestos de Kubernetes, documentación y backlog |
| [identity-service](https://github.com/tds-gx-2s2026/identity-service) | Cuentas, perfiles, roles y sesiones (Java, Spring Boot, PostgreSQL) |
| [post-service](https://github.com/tds-gx-2s2026/post-service) | Posts, respuestas, reposts, likes, feed y búsqueda (NestJS, MongoDB) |
| [social-service](https://github.com/tds-gx-2s2026/social-service) | Seguir y bloquear (FastAPI, PostgreSQL) |
| [udesa-x-mobile](https://github.com/tds-gx-2s2026/udesa-x-mobile) | App para estudiantes (React Native, Expo) |
| [backoffice-web](https://github.com/tds-gx-2s2026/backoffice-web) | Web para administradores (React, Vite) |

El entorno desplegado está en `https://tds-group-2.tds-linar.udesa.edu.ar`: el backoffice en la raíz y la API en `/api`.

## Qué hay en este repo

- [`api-gateway/`](api-gateway/README.md): el punto de entrada público de identity, post y social.
- [`k8s/`](k8s/): manifiestos compartidos del equipo en el cluster EKS: namespace `tds-group-2`, Ingress y ServiceAccount de S3.
- [`docs/`](docs/README.md): documentación técnica.

## Cobertura

El badge muestra el porcentaje de líneas del Gateway que cubren sus tests unitarios en `main`. Es el mismo número que controla el umbral del 85% de Vitest en `API Gateway CI`. El job `coverage-badge` lo actualiza en cada push a `main` que toca el Gateway ([udesa-x#220](https://github.com/tds-gx-2s2026/udesa-x/issues/220)).
