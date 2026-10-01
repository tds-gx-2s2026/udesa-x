# udesa-x

[![Cobertura del api-gateway](https://github.com/tds-gx-2s2026/udesa-x/raw/badges/coverage.svg)](https://github.com/tds-gx-2s2026/udesa-x/actions/workflows/api-gateway-ci.yml)

UdeSA-X - repositorio de producto (Product Backlog) y componentes transversales.

## Componentes

- [`api-gateway`](api-gateway/README.md): punto de entrada público de Identity, Post y Social.
- [`k8s`](k8s/): manifiestos compartidos del equipo en el cluster EKS (`tds-group-2`).

## Cobertura

El badge muestra el porcentaje de líneas del api-gateway que cubren sus tests unitarios en `main`. Es el mismo número que controla el umbral del 85% de Vitest en `API Gateway CI`. El job `coverage-badge` lo publica en la rama `badges` en cada push a `main` que toca el Gateway; los PRs no lo actualizan. El script está en `.github/scripts/coverage-badge.sh` y sus tests (`coverage-badge.test.sh`) corren en cada PR que toca el Gateway (udesa-x#220).
