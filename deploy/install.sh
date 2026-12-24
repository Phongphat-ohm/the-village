#!/usr/bin/env bash
# The Village — Linux 1-Line Self-Hosting Bootstrap Installer
# Usage: curl -fsSL https://raw.githubusercontent.com/<owner>/the-village/main/deploy/install.sh | bash
set -euo pipefail

echo "=== The Village — Linux Self-Hosting Installer ==="

if ! command -v git >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1; then
  sudo apt-get update -y && sudo apt-get install -y git curl ca-certificates
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "Installing Docker Engine + Compose v2..."
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Installing Node.js 22 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

if ! command -v pnpm >/dev/null 2>&1; then
  sudo corepack enable
  corepack prepare pnpm@10 --activate
fi

REPO_URL="${VILLAGE_REPO_URL:-https://github.com/Phongphat-ohm/the-village.git}"
TARGET_DIR="${VILLAGE_DIR:-$HOME/the-village}"

if [ -d "$TARGET_DIR/.git" ]; then
  echo "Updating existing repository in $TARGET_DIR..."
  git -C "$TARGET_DIR" pull --ff-only
  cd "$TARGET_DIR"
elif [ ! -f "docker-compose.yml" ]; then
  echo "Cloning repository into $TARGET_DIR..."
  git clone "$REPO_URL" "$TARGET_DIR"
  cd "$TARGET_DIR"
fi

pnpm install --frozen-lockfile
pnpm host < /dev/tty
