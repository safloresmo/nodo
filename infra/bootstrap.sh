#!/usr/bin/env bash
# Prepara un Ubuntu 24.04 recién creado para correr Nodo sin contenedores (cabe en 1 GB).
# Se puede correr las veces que haga falta: no repite lo que ya está hecho.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

# Con 1 GB de memoria, instalar dependencias sin intercambio mata el proceso.
if ! sudo swapon --show | grep -q /swapfile; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
  sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
  grep -q /swapfile /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

sudo apt-get update -q
sudo apt-get install -yq curl ca-certificates gnupg rsync openssl age unattended-upgrades

if ! command -v psql >/dev/null; then
  sudo install -d /usr/share/postgresql-common/pgdg
  sudo curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
  echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" | sudo tee /etc/apt/sources.list.d/pgdg.list >/dev/null
  sudo apt-get update -q
  sudo apt-get install -yq postgresql-18
fi

if ! node -v 2>/dev/null | grep -qE '^v(2[4-9]|[3-9][0-9])'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - >/dev/null
  sudo apt-get install -yq nodejs
fi

# Postgres a la medida de una máquina pequeña; solo escucha en la propia máquina.
sudo tee /etc/postgresql/18/main/conf.d/nodo.conf >/dev/null <<'EOF'
listen_addresses = 'localhost'
shared_buffers = 96MB
max_connections = 30
work_mem = 4MB
EOF
sudo systemctl restart postgresql
sudo -u postgres psql -tAc "select 1 from pg_database where datname = 'nodo'" | grep -q 1 || sudo -u postgres createdb nodo

id nodo >/dev/null 2>&1 || sudo useradd --system --home /opt/nodo --shell /usr/sbin/nologin nodo
sudo install -d -o ubuntu -g ubuntu /opt/nodo
sudo install -d -o root -g nodo -m 750 /etc/nodo

# Los secretos nacen aquí y no salen de la máquina. Copiarlos a 1Password (bóveda Keys, elemento Nodo).
if ! sudo test -f /etc/nodo/env; then
  app=$(openssl rand -hex 18) auth=$(openssl rand -hex 18)
  sudo tee /etc/nodo/env >/dev/null <<EOF
NODO_URL=${NODO_URL:-https://nodo.safloresmo.com}
PORT=3000
NODO_HOST=127.0.0.1
REGISTRO=invitacion
NODO_INVITACION=$(openssl rand -hex 8)
AUTH_SECRET=$(openssl rand -hex 32)
DATABASE_URL_APP=postgres://nodo_app:${app}@127.0.0.1:5432/nodo
DATABASE_URL_AUTH=postgres://nodo_auth:${auth}@127.0.0.1:5432/nodo
NODO_WEB_DIST=/opt/nodo/apps/web/dist
EOF
  sudo chown root:nodo /etc/nodo/env && sudo chmod 640 /etc/nodo/env
fi

# Reinicio tras actualizaciones de seguridad a las 04:00 del centro de México (el servidor está en UTC).
printf 'Unattended-Upgrade::Automatic-Reboot "true";\nUnattended-Upgrade::Automatic-Reboot-Time "10:00";\n' | sudo tee /etc/apt/apt.conf.d/52nodo-reinicio >/dev/null

sudo tee /etc/systemd/system/nodo.service >/dev/null <<'EOF'
[Unit]
Description=Nodo
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
User=nodo
WorkingDirectory=/opt/nodo
EnvironmentFile=/etc/nodo/env
ExecStart=/usr/bin/node apps/api/src/server.ts
Restart=always
RestartSec=3
MemoryMax=450M
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
RestrictNamespaces=true
LockPersonality=true
CapabilityBoundingSet=

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable nodo >/dev/null 2>&1
# Respaldo cada 6 horas. La clave pública viaja con el código (infra/respaldo.pub); la privada nunca está aquí.
if [[ ! -s /etc/nodo/respaldo.pub && -s /opt/nodo/infra/respaldo.pub ]]; then
  sudo install -m 644 /opt/nodo/infra/respaldo.pub /etc/nodo/respaldo.pub
fi
sudo install -d -m 700 /var/backups/nodo
sudo tee /etc/systemd/system/nodo-respaldo.service >/dev/null <<'EOF'
[Unit]
Description=Respaldo cifrado de la base de Nodo
After=postgresql.service

OnFailure=nodo-respaldo-fallo.service

[Service]
Type=oneshot
ExecStart=/opt/nodo/infra/respaldo.sh
Nice=10
EOF
# Un respaldo fallido queda en el diario con prioridad crítica: journalctl -p crit -t nodo-respaldo
sudo tee /etc/systemd/system/nodo-respaldo-fallo.service >/dev/null <<'EOF'
[Unit]
Description=Aviso de respaldo fallido

[Service]
Type=oneshot
ExecStart=/usr/bin/logger -p user.crit -t nodo-respaldo "EL RESPALDO FALLO: revisar journalctl -u nodo-respaldo"
EOF
sudo tee /etc/systemd/system/nodo-respaldo.timer >/dev/null <<'EOF'
[Unit]
Description=Respaldo de Nodo cada 6 horas

[Timer]
OnCalendar=*-*-* 00/6:15:00
Persistent=true

[Install]
WantedBy=timers.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now nodo-respaldo.timer >/dev/null 2>&1

# El diario no crece sin tope
sudo install -d /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=200M\n' | sudo tee /etc/systemd/journald.conf.d/nodo.conf >/dev/null
sudo systemctl restart systemd-journald

# Nada de esto se usa aquí y retrasa cada arranque más de un minuto (snapd.seeded, pollinate).
sudo systemctl disable --now snapd.service snapd.socket snapd.seeded.service pollinate.service 2>/dev/null || true

# SSH solo con llave y sin superficie de más; se valida antes de recargar para no perder el acceso
sudo tee /etc/ssh/sshd_config.d/10-nodo.conf >/dev/null <<'EOF'
PermitRootLogin no
X11Forwarding no
AllowUsers ubuntu
MaxAuthTries 3
EOF
sudo sshd -t && sudo systemctl reload ssh

echo "servidor listo: $(node -v), $(psql --version | cut -d' ' -f3), $(free -m | awk 'NR==2{print $2}') MB, intercambio $(free -m | awk 'NR==3{print $2}') MB"
