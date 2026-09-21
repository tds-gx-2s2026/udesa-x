# Integración Gateway (#202/#203)

El Deployment consume JWT_SECRET e INTERNAL_API_KEY desde api-gateway-secret, con los mismos valores que Identity. No escribir valores reales en el template. IDENTITY_STATE_TIMEOUT_MS es 2000. Desplegar Identity#45 antes de la imagen Gateway#215.

La topología declarada es cliente → ALB (target-type ip) → Pod, un proxy HTTP: TRUST_PROXY_HOPS=1. El controlador ALB y kube-proxy no agregan otro salto HTTP. Si Mati define una topología diferente, ajustar el valor y probar IP/rate limit antes de desplegar. No permitir ingreso directo público al Pod.

La cátedra debe confirmar/aplicar namespace, quota, limits e Ingress/ALB, certificado y DNS. El CD del equipo renderiza imagen por SHA, ConfigMap y Secret (desde secretos del entorno) y aplica Deployment/Service. El PR no implementa ni ejecuta ese CD. No aplicar placeholders de certificado, registro o credenciales.

Migrar Mobile/Backoffice y variables MEDIA_PUBLIC_PREFIX en Identity/Post conjuntamente según docs/specs/191-url-publica-de-media.md. Todos los cambios Kubernetes requieren aprobación de Mati; este ajuste no habilita el deploy.
