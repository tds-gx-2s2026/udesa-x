# Runner self-hosted de la organización, con las herramientas que los workflows
# esperan de ubuntu-latest. Se construye en la máquina de cada integrante.
FROM ghcr.io/actions/actions-runner:2.338.2

USER root
# BuildKit define TARGETARCH; con el builder clásico queda vacío y se usa la del sistema.
ARG TARGETARCH
ARG KUBECTL_VERSION=v1.31.4
ARG YQ_VERSION=v4.44.6

RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      build-essential ca-certificates curl gettext-base gnupg jq make \
      postgresql-client python3 python3-pip python3-venv unzip xz-utils zip \
 && rm -rf /var/lib/apt/lists/*

# AWS CLI v2
RUN ARCH="${TARGETARCH:-$(dpkg --print-architecture)}" \
 && case "$ARCH" in arm64) A=aarch64 ;; *) A=x86_64 ;; esac \
 && curl -fsSL --retry 5 --retry-all-errors "https://awscli.amazonaws.com/awscli-exe-linux-${A}.zip" -o /tmp/aws.zip \
 && unzip -q /tmp/aws.zip -d /tmp && /tmp/aws/install && rm -rf /tmp/aws /tmp/aws.zip

# Docker Compose: la imagen base sólo trae el plugin de buildx
ARG COMPOSE_VERSION=v5.7.1
RUN ARCH="${TARGETARCH:-$(dpkg --print-architecture)}" \
 && case "$ARCH" in arm64) A=aarch64 ;; *) A=x86_64 ;; esac \
 && curl -fsSL --retry 5 --retry-all-errors "https://github.com/docker/compose/releases/download/${COMPOSE_VERSION}/docker-compose-linux-${A}" \
      -o /usr/local/lib/docker/cli-plugins/docker-compose \
 && chmod +x /usr/local/lib/docker/cli-plugins/docker-compose

# kubectl y yq, versiones fijas
RUN ARCH="${TARGETARCH:-$(dpkg --print-architecture)}" \
 && curl -fsSL --retry 5 --retry-all-errors "https://dl.k8s.io/release/${KUBECTL_VERSION}/bin/linux/${ARCH}/kubectl" -o /usr/local/bin/kubectl \
 && curl -fsSL --retry 5 --retry-all-errors "https://github.com/mikefarah/yq/releases/download/${YQ_VERSION}/yq_linux_${ARCH}" -o /usr/local/bin/yq \
 && chmod +x /usr/local/bin/kubectl /usr/local/bin/yq

# mongosh (lo usa un CI para esperar a MongoDB)
RUN curl -fsSL --retry 5 --retry-all-errors https://www.mongodb.org/static/pgp/server-8.0.asc | gpg --dearmor -o /usr/share/keyrings/mongodb.gpg \
 && echo "deb [signed-by=/usr/share/keyrings/mongodb.gpg] https://repo.mongodb.org/apt/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME)/mongodb-org/8.0 multiverse" \
      > /etc/apt/sources.list.d/mongodb.list \
 && apt-get update && apt-get install -y --no-install-recommends mongodb-mongosh \
 && rm -rf /var/lib/apt/lists/*

# ubuntu-latest permite `pip install` en el Python del sistema; Ubuntu 24.04 lo
# bloquea (PEP 668) y los gates de patch coverage instalan diff-cover así.
ENV PIP_BREAK_SYSTEM_PACKAGES=1

COPY entrypoint.sh /entrypoint.sh
COPY job-completed.sh clean-credentials.sh /opt/tds/
RUN chmod +x /entrypoint.sh /opt/tds/*.sh
# Al empezar y al terminar cada job: ningún job hereda credenciales del anterior.
ENV ACTIONS_RUNNER_HOOK_JOB_STARTED=/opt/tds/clean-credentials.sh
ENV ACTIONS_RUNNER_HOOK_JOB_COMPLETED=/opt/tds/job-completed.sh
ENTRYPOINT ["/entrypoint.sh"]
