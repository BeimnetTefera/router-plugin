#!/usr/bin/env bash
# One-time: install Docker Engine inside WSL Ubuntu (run by you, needs sudo).
#   wsl -d Ubuntu -- bash /mnt/c/Users/beimn/OneDrive/Desktop/route-extension/scripts/setup-wsl-docker.sh
set -euo pipefail

sudo apt-get update
# docker-compose-v2: Harbor starts every task with `docker compose`, which docker.io lacks.
sudo apt-get install -y docker.io docker-buildx docker-compose-v2 jq
sudo usermod -aG docker "$USER"

# Start the daemon now and on every WSL start (systemd is on by default in recent Ubuntu WSL).
if pidof systemd >/dev/null 2>&1; then
  sudo systemctl enable --now docker
else
  sudo service docker start
fi

echo
echo "Docker installed. Now, from Windows PowerShell, run:  wsl --shutdown"
echo "then reopen Ubuntu so the docker group and the new .wslconfig memory limit apply."
