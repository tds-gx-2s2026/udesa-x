# Evidencia — #49 Preferencias de notificación (2026-11-25)

Spec: [49-preferencias-de-notificacion.md](../../specs/49-preferencias-de-notificacion.md).
Ramas `feat/49-preferencias-de-notificacion` en notification-service, udesa-x y udesa-x-mobile.

## Automatizado (verde)

| Repo | Verificación | Resultado |
|---|---|---|
| notification-service | `ruff check`, `ruff format --check` | OK |
| notification-service | `pytest tests/unit --cov=app --cov-fail-under=85` | 440 passed, 97.04% |
| notification-service | `pytest tests/integration` (MongoDB local real, `PUSH_GATEWAY` fake) | 82 passed |
| udesa-x (api-gateway) | `npm run lint`, `npm run build` | OK |
| udesa-x (api-gateway) | `npm run test:unit` (cobertura) y `npm run test:integration` | 379 passed (94.09 / 94.4 / 88.57 / 96.51) y 105 passed |
| udesa-x-mobile | `npm run lint`, `npm run typecheck` | OK |
| udesa-x-mobile | `npm run test:coverage` y `npm run test:component` | 521 passed (97.5 / 92.27 / 97.76 / 98.82) y 556 passed |

### Cada toggle habilita o suprime su push (AC.4)

`tests/integration/test_preferences_push.py::test_each_toggle_controls_its_push`, contra MongoDB real y con el push fake. Para cada tipo: `PATCH /notifications/preferences` en `false`, evento por `/internal/events` o `/internal/push-events`, sin push y con la notificación in-app guardada (salvo DM). Después `true` y un evento nuevo: un push.

| Evento | Toggle | Apagado | Prendido |
|---|---|---|---|
| `post.liked` | `likes` | sin push, in-app guardada | 1 push |
| `post.reposted` | `reposts` | sin push, in-app guardada | 1 push |
| `post.quoted` | `reposts` | sin push, in-app guardada | 1 push |
| `post.replied` | `replies` | sin push, in-app guardada | 1 push |
| `post.mentioned` | `mentions` | sin push, in-app guardada | 1 push |
| `social.follow.accepted` | `follows` | sin push, in-app guardada | 1 push |
| `dm.message.created` | `directMessages` | sin push | 1 push |

Prueba de mutación: con el chequeo de preferencias desactivado, 8 de los 9 tests de ese archivo fallan. El que sigue pasando verifica que otro toggle no suprime el push.

## Pendiente

- **E2E local con la app y el Gateway:** apagar cada switch desde la app con Identity, Gateway y notification-service levantados. No se corrió en esta sesión.
- **E2E real en Android** (development build, FCM): like, follow y DM con el toggle apagado y prendido. Requiere desplegar notification-service y el Gateway después del merge.
- **Menciones:** solo validadas con eventos directos a `/internal/events` hasta que #108 emita `post.mentioned`.
