#!/usr/bin/env bash
# Idempotent Ubuntu 24.04 LTS bootstrap script for DataPilot EC2 (t3.small, ap-south-1).
# Run manually on the EC2 instance during Phase 14B via AWS Systems Manager Session Manager.
# Does NOT store secrets, create AWS resources, or deploy containers automatically.
set -euo pipefail

echo "[1/7] Updating OS packages..."
sudo apt-get update -y
sudo DEBIAN_FRONTEND=noninteractive apt-get upgrade -y
sudo apt-get install -y ca-certificates curl gnupg unzip jq ufw fail2ban

echo "[2/7] Configuring 2 GB swapfile (safety buffer for t3.small 2 GB RAM)..."
if ! sudo swapon --show | grep -q '/swapfile'; then
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-datapilot-swap.conf >/dev/null
  sudo sysctl --system >/dev/null
fi

echo "[3/7] Installing Docker Engine & Compose plugin..."
if ! command -v docker >/dev/null 2>&1; then
  sudo install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  sudo chmod a+r /etc/apt/keyrings/docker.gpg
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
    $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
    sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  sudo apt-get update -y
  sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
sudo systemctl enable --now docker

echo "[4/7] Installing AWS CLI v2..."
if ! command -v aws >/dev/null 2>&1; then
  TMPDIR=$(mktemp -d)
  curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o "${TMPDIR}/awscliv2.zip"
  unzip -q "${TMPDIR}/awscliv2.zip" -d "${TMPDIR}"
  sudo "${TMPDIR}/aws/install"
  rm -rf "${TMPDIR}"
fi

echo "[5/7] Creating DataPilot directory layout (strict permissions)..."
sudo mkdir -p /opt/datapilot/env /opt/datapilot/data /opt/datapilot/evaluation-reports
sudo chmod 700 /opt/datapilot/env
sudo chmod 755 /opt/datapilot/data /opt/datapilot/evaluation-reports

echo "[6/7] Configuring UFW firewall (HTTP/HTTPS only; use SSM instead of SSH)..."
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw --force enable

echo "[7/7] Installing Amazon CloudWatch Agent (config applied separately)..."
if ! dpkg -s amazon-cloudwatch-agent >/dev/null 2>&1; then
  CW_DEB=$(mktemp --suffix=.deb)
  curl -fsSL "https://amazoncloudwatch-agent-ap-south-1.s3.ap-south-1.amazonaws.com/ubuntu/amd64/latest/amazon-cloudwatch-agent.deb" -o "${CW_DEB}"
  sudo dpkg -i "${CW_DEB}"
  rm -f "${CW_DEB}"
fi

echo "Bootstrap complete. Next steps:"
echo "  1. Copy docker-compose.prod.yml, Caddyfile, and cloudwatch-agent-config.json into /opt/datapilot/"
echo "  2. Create /opt/datapilot/env/{deploy,backend,frontend}.env (chmod 600) with real values"
echo "  3. Place chinook.sqlite in /opt/datapilot/data/chinook.sqlite (chmod 644)"
echo "  4. Apply CloudWatch config:"
echo "     sudo /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -s -c file:/opt/datapilot/cloudwatch-agent-config.json"
echo "  5. Start stack: docker compose --env-file /opt/datapilot/env/deploy.env -f /opt/datapilot/docker-compose.prod.yml up -d"
