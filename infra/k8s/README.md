# Manifests del grupo 2 (los aplica el tutor)

Estos archivos necesitan permisos de admin del cluster, así que no los aplica ningún
pipeline. Los revisa y aplica el tutor asignado (issue #203). Las decisiones están en
[`docs/specs/68-continuous-deployment.md`](../../docs/specs/68-continuous-deployment.md).

| Archivo | Qué crea |
|---|---|
| `namespace.yaml` | Namespace `tds-group-2`, con su ResourceQuota y su LimitRange (los mismos valores que la guía) |
| `ingress.yaml` | Regla en el ALB compartido `tds-shared`: `tds-group-2.tds-linar.udesa.edu.ar/api` → Service `api-gateway:8088` |

Orden para aplicar:

```bash
kubectl apply -f infra/k8s/namespace.yaml
kubectl apply -f infra/k8s/ingress.yaml
```

Diferencias con la plantilla de la guía:

- El gateway escucha en el puerto `8088`, no en `3000`.
- Agregamos `healthcheck-path: /api/health` porque el ALB por defecto chequea `/`, y el
  gateway responde 404 en cualquier ruta que no sea pública, así que el target quedaría
  marcado como caído.
- Solo se expone el gateway. Los demás servicios son `ClusterIP` y no tienen regla en el
  Ingress, para que nadie pueda saltearse las rutas que permite el gateway.

Verificación (con permisos de lectura):

```bash
kubectl get ns tds-group-2
kubectl get resourcequota,limitrange -n tds-group-2
kubectl get ingress -n tds-group-2   # ADDRESS tiene que mostrar el DNS del ALB
```

El Ingress va a devolver 503 hasta que el pipeline del gateway cree el Service
`api-gateway`. Eso es normal.
