# udesa-x — Agent Instructions

## Purpose and ownership

This repo holds what is shared across UdeSA-X:

- `api-gateway/`: the only public entry point to Identity, Post and Social.
- `k8s/`: team-wide cluster manifests (namespace, quota, Ingress, S3 ServiceAccount).
- `docs/`: the documentation index, ADRs and cross-service specs.
- The product backlog (Issues) and the Kanban project.

Each backend service lives in its own repo and owns its own data.

## Context and decisions

Before a non-trivial change, read the linked Issue and its acceptance criteria,
the current code, tests and README, and the contracts it touches. Start from
`docs/README.md`: it links every spec and ADR across the repos.

Do not invent unresolved product, API, security or architecture decisions.
Present the options to the team and agree before implementing. Record durable
architecture decisions as a new ADR in `docs/adr/`.

## API Gateway

Express and TypeScript. All logic is in `api-gateway/src/`:

- `routes.ts`: the route allowlist, with the auth and roles of each route.
- `auth.ts`: JWT and session checks.
- `app.ts`: CORS, rate limiting and the proxy.
- `config.ts`: environment variables.

Apart from `/api/health` (defined in `app.ts`), a route that is not in `routes.ts` is not exposed. Never add `/internal/**`
routes to the allowlist. Protected routes verify the JWT signature and ask
Identity for the session state (`POST /internal/auth/session-state`) on every
request, with no cache; if Identity cannot answer, respond `503` (fail closed).
See `docs/adr/0003-gateway-unica-entrada-y-sesion-en-cada-request.md`.

Backend services still validate tokens and enforce their own authorization;
the Gateway does not replace that.

WebSocket handshakes go through the Express app (`createUpgradeHandler` in `app.ts`),
so they get the same rate limit, allowlist, authentication and header stripping as
any request. Never subscribe a proxy to `upgrade` directly (`ws: true`): it skips all
of that. Only routes marked `websocket` in `routes.ts` accept a handshake. See
`docs/adr/0008-mensajes-directos-en-servicio-propio-con-websockets.md`.

## Kubernetes

The cluster, the ALB and the DNS zone are shared with other course groups.
Changes in `k8s/` affect every service of the team and must stay inside the
`tds-group-2` namespace and its quota. No workflow applies `k8s/`: deploys only
apply each service's ConfigMap, Secret, Deployment and Service, never the
Namespace or the Ingress (#219). Merging a change here does not deploy it. Never commit secrets or real values:
deploy workflows fill `secret.template.yaml` files from GitHub Secrets.

## Testing

Gateway tests use Vitest (`api-gateway/test/`). CI runs on the team's
self-hosted runners (`runner/README.md`), with lint, build and coverage on
Node 20.19 and 24, and fails below 85% in statements, branches,
functions or lines.

## Git hygiene and Definition of Done

Work on short-lived branches and merge through PRs into `main`, with review from
another team member. Before merging, the acceptance criteria are met with
evidence, tests are green, and the docs index, ADRs and specs reflect any
change in architecture or contracts.

## Verification

```bash
cd api-gateway
npm ci
npm run lint
npm run build
npm run test:coverage
```
