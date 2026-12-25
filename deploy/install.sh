#!/usr/bin/env bash
# The Village — Zero-Setup Linux Server Installer (runs directly from GitHub)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/Phongphat-ohm/the-village/main/deploy/install.sh | bash
set -euo pipefail

MIN_NODE_MAJOR=18
MIN_RAM_MB=1536
REC_RAM_MB=2048
MIN_DISK_GB=5
REC_DISK_GB=10
MIN_CPU=1
REC_CPU=2

REPO_URL="${VILLAGE_REPO_URL:-https://github.com/Phongphat-ohm/the-village.git}"
TARGET_DIR="${VILLAGE_DIR:-$HOME/the-village}"

ok()   { printf "  [OK]   %s\n" "$1"; }
warn() { printf "  [WARN] %s\n" "$1"; WARNINGS=$((WARNINGS + 1)); }
miss() { printf "  [MISS] %s\n" "$1"; }
fail() { printf "  [FAIL] %s\n" "$1"; ERRORS=$((ERRORS + 1)); }

WARNINGS=0
ERRORS=0

echo ""
echo "=========================================================="
echo "  The Village — Zero-Setup Server Installer (Linux)"
echo "=========================================================="
echo ""

# ── 1. Check Minimum Hardware & System Requirements ──────────────────────────
echo "1) ตรวจสอบความต้องการขั้นต่ำของระบบ (Hardware & OS)"

CPU_CORES=$(nproc 2>/dev/null || echo 1)
if [ "$CPU_CORES" -ge "$REC_CPU" ]; then
  ok "CPU: ${CPU_CORES} cores (แนะนำ >= ${REC_CPU})"
elif [ "$CPU_CORES" -ge "$MIN_CPU" ]; then
  warn "CPU: ${CPU_CORES} core (ผ่านขั้นต่ำ ${MIN_CPU} แต่แนะนำ >= ${REC_CPU} cores)"
else
  fail "CPU: ${CPU_CORES} core (ต่ำกว่าขั้นต่ำ ${MIN_CPU})"
fi

RAM_MB=$(awk '/MemTotal/ { printf "%d", $2/1024 }' /proc/meminfo 2>/dev/null || echo 0)
if [ "$RAM_MB" -ge "$REC_RAM_MB" ]; then
  ok "RAM: ${RAM_MB} MB (แนะนำ >= ${REC_RAM_MB} MB)"
elif [ "$RAM_MB" -ge "$MIN_RAM_MB" ]; then
  warn "RAM: ${RAM_MB} MB (ผ่านขั้นต่ำ ${MIN_RAM_MB} MB แต่แนะนำ >= ${REC_RAM_MB} MB)"
elif [ "$RAM_MB" -gt 0 ]; then
  warn "RAM: ${RAM_MB} MB (ต่ำกว่าขั้นต่ำ ${MIN_RAM_MB} MB — อาจทำงานช้าลงขณะ build หรือสำรองข้อมูล)"
fi

DISK_GB=$(df -Pk "${HOME:-/}" | awk 'NR==2 { printf "%d", $4/1024/1024 }' 2>/dev/null || echo 0)
if [ "$DISK_GB" -ge "$REC_DISK_GB" ]; then
  ok "Disk ว่าง: ${DISK_GB} GB (แนะนำ >= ${REC_DISK_GB} GB)"
elif [ "$DISK_GB" -ge "$MIN_DISK_GB" ]; then
  warn "Disk ว่าง: ${DISK_GB} GB (ผ่านขั้นต่ำ ${MIN_DISK_GB} GB แต่แนะนำ >= ${REC_DISK_GB} GB)"
elif [ "$DISK_GB" -gt 0 ]; then
  fail "Disk ว่าง: ${DISK_GB} GB (ต่ำกว่าขั้นต่ำ ${MIN_DISK_GB} GB กรุณาเพิ่มพื้นที่ว่าง)"
fi

if [ "$ERRORS" -gt 0 ]; then
  echo ""
  echo "พบข้อจำกัดที่ไม่ผ่านขั้นต่ำ ($ERRORS รายการ) ยกเลิกการติดตั้ง"
  exit 1
fi

# ── 2. Read-Only Pre-Flight Check for Required Tools ─────────────────────────
echo ""
echo "2) ตรวจสอบความพร้อมของโปรแกรมที่จำเป็น (curl, git, Docker, Compose v2, Node.js, pnpm)"

NEED_CURL=0
NEED_GIT=0
NEED_DOCKER=0
NEED_COMPOSE=0
NEED_DOCKER_START=0
NEED_NODE=0
NEED_PNPM=0
MISSING_ACTIONS=()

if command -v curl >/dev/null 2>&1; then
  ok "curl พร้อมใช้งาน"
else
  miss "ไม่พบ curl"
  NEED_CURL=1
  MISSING_ACTIONS+=("ติดตั้ง curl ผ่าน package manager ของระบบ")
fi

if command -v git >/dev/null 2>&1; then
  ok "Git พร้อมใช้งาน ($(git --version))"
else
  miss "ไม่พบ Git"
  NEED_GIT=1
  MISSING_ACTIONS+=("ติดตั้ง git ผ่าน package manager ของระบบ")
fi

if command -v docker >/dev/null 2>&1; then
  ok "Docker พร้อมใช้งาน ($(docker --version))"
else
  miss "ไม่พบ Docker Engine"
  NEED_DOCKER=1
  MISSING_ACTIONS+=("ติดตั้ง Docker Engine (https://get.docker.com) และเพิ่ม $USER เข้ากลุ่ม docker")
fi

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  ok "Docker Compose v2 พร้อมใช้งาน ($(docker compose version --short 2>/dev/null || echo 'v2'))"
elif [ "$NEED_DOCKER" -eq 0 ]; then
  miss "ไม่พบ Docker Compose v2 plugin"
  NEED_COMPOSE=1
  MISSING_ACTIONS+=("ติดตั้ง docker-compose-plugin")
fi

if [ "$NEED_DOCKER" -eq 0 ]; then
  if docker info >/dev/null 2>&1; then
    ok "Docker Daemon กำลังทำงาน"
  else
    miss "Docker Daemon ยังไม่ทำงาน"
    NEED_DOCKER_START=1
    MISSING_ACTIONS+=("เปิดบริการ Docker service (systemctl enable --now docker)")
  fi
fi

if command -v node >/dev/null 2>&1; then
  NODE_VER=$(node -v | sed 's/^v//')
  NODE_MAJOR=$(echo "$NODE_VER" | cut -d. -f1)
  if [ "${NODE_MAJOR:-0}" -ge "$MIN_NODE_MAJOR" ]; then
    ok "Node.js v${NODE_VER} (รองรับ >= ${MIN_NODE_MAJOR})"
  else
    miss "พบ Node.js v${NODE_VER} (ต่ำกว่าขั้นต่ำ ${MIN_NODE_MAJOR})"
    NEED_NODE=1
    MISSING_ACTIONS+=("อัปเกรดเป็น Node.js 22 LTS (NodeSource)")
  fi
else
  miss "ไม่พบ Node.js"
  NEED_NODE=1
  MISSING_ACTIONS+=("ติดตั้ง Node.js 22 LTS (NodeSource)")
fi

if command -v pnpm >/dev/null 2>&1; then
  ok "pnpm พร้อมใช้งาน ($(pnpm -v))"
else
  miss "ไม่พบ pnpm"
  NEED_PNPM=1
  MISSING_ACTIONS+=("เปิดใช้งาน pnpm รุ่นล่าสุดผ่าน corepack")
fi

# ── 2.5 Explicit User Consent Gate Before Installing Missing OS Packages ─────
install_pkg() {
  local pkg="$1"
  if command -v apt-get >/dev/null 2>&1; then
    sudo apt-get update -y && sudo apt-get install -y "$pkg"
  elif command -v dnf >/dev/null 2>&1; then
    sudo dnf install -y "$pkg"
  elif command -v yum >/dev/null 2>&1; then
    sudo yum install -y "$pkg"
  elif command -v pacman >/dev/null 2>&1; then
    sudo pacman -Sy --noconfirm "$pkg"
  elif command -v apk >/dev/null 2>&1; then
    sudo apk add --no-cache "$pkg"
  else
    echo "ไม่พบ package manager ที่รองรับ กรุณาติดตั้ง $pkg ด้วยตนเอง"
    exit 1
  fi
}

if [ "${#MISSING_ACTIONS[@]}" -gt 0 ]; then
  echo ""
  echo "----------------------------------------------------------"
  echo "  พบส่วนประกอบที่ขาด ${#MISSING_ACTIONS[@]} รายการ สคริปต์จะดำเนินการดังนี้:"
  for act in "${MISSING_ACTIONS[@]}"; do
    echo "   • $act"
  done
  echo "----------------------------------------------------------"

  ANSWER=""
  if [ -r /dev/tty ]; then
    printf "ต้องการอนุญาตให้สคริปต์ติดตั้งรายการที่ขาดอัตโนมัติหรือไม่? [Y/n]: " > /dev/tty
    read -r ANSWER < /dev/tty || ANSWER="n"
  else
    echo "ไม่พบหน้าจอแบบโต้ตอบ (/dev/tty) จึงยกเลิกการติดตั้งอัตโนมัติเพื่อความปลอดภัย"
    ANSWER="n"
  fi

  case "${ANSWER:-Y}" in
    [Yy]*|"")
      echo ""
      echo "ได้รับอนุญาตจากผู้ใช้ — กำลังติดตั้งเฉพาะรายการที่ขาด..."
      [ "$NEED_CURL" -eq 1 ] && install_pkg curl
      [ "$NEED_GIT" -eq 1 ] && install_pkg git
      if [ "$NEED_DOCKER" -eq 1 ]; then
        curl -fsSL https://get.docker.com | sudo sh
        sudo usermod -aG docker "$USER" || true
        warn "เพิ่ม $USER เข้ากลุ่ม docker แล้ว (หากรัน docker โดยไม่มี sudo ไม่ได้ ให้ logout/login ใหม่)"
      fi
      if [ "$NEED_COMPOSE" -eq 1 ]; then
        if command -v apt-get >/dev/null 2>&1; then
          sudo apt-get update -y && sudo apt-get install -y docker-compose-plugin
        else
          warn "กรุณาตรวจสอบการติดตั้ง Docker Compose v2 plugin"
        fi
      fi
      if [ "$NEED_DOCKER_START" -eq 1 ] || [ "$NEED_DOCKER" -eq 1 ]; then
        if ! docker info >/dev/null 2>&1 && command -v systemctl >/dev/null 2>&1; then
          sudo systemctl enable --now docker || true
        fi
      fi
      if [ "$NEED_NODE" -eq 1 ]; then
        if command -v apt-get >/dev/null 2>&1; then
          curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
          sudo apt-get install -y nodejs
        elif command -v dnf >/dev/null 2>&1 || command -v yum >/dev/null 2>&1; then
          curl -fsSL https://rpm.nodesource.com/setup_22.x | sudo bash -
          install_pkg nodejs
        else
          fail "กรุณาติดตั้ง Node.js >= ${MIN_NODE_MAJOR} ด้วยตนเอง"
          exit 1
        fi
      fi
      if [ "$NEED_PNPM" -eq 1 ]; then
        sudo corepack enable || corepack enable
        corepack prepare pnpm@latest --activate
      fi
      ;;
    *)
      echo ""
      echo "ยกเลิกการติดตั้งอัตโนมัติ (ไม่มีการเปลี่ยนแปลงระบบ) สามารถติดตั้งด้วยตนเองดังนี้:"
      [ "$NEED_CURL" -eq 1 ] && echo "  sudo apt-get install -y curl"
      [ "$NEED_GIT" -eq 1 ] && echo "  sudo apt-get install -y git"
      [ "$NEED_DOCKER" -eq 1 ] && echo "  curl -fsSL https://get.docker.com | sudo sh"
      [ "$NEED_NODE" -eq 1 ] && echo "  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs"
      [ "$NEED_PNPM" -eq 1 ] && echo "  corepack enable && corepack prepare pnpm@latest --activate"
      echo "เมื่อติดตั้งครบแล้ว ให้รันคำสั่งเดิมอีกครั้งครับ"
      exit 0
      ;;
  esac
fi

# ── 3. Clone / Update Repository ─────────────────────────────────────────────
echo ""
echo "3) เตรียมซอร์สโค้ดและเริ่มตัวจัดการ Server (pnpm host)"
if [ -d "$TARGET_DIR/.git" ]; then
  echo "  [INFO] อัปเดตโค้ดล่าสุดใน $TARGET_DIR..."
  git -C "$TARGET_DIR" pull --ff-only
  cd "$TARGET_DIR"
elif [ ! -f "docker-compose.yml" ]; then
  echo "  [INFO] กำลังดาวน์โหลดโปรเจกต์ไปยัง $TARGET_DIR..."
  git clone "$REPO_URL" "$TARGET_DIR"
  cd "$TARGET_DIR"
fi

if [ "$WARNINGS" -gt 0 ]; then
  echo ""
  echo "  [สรุป] มีคำเตือน ${WARNINGS} รายการ แต่สามารถดำเนินการต่อได้"
fi

pnpm install --frozen-lockfile

if [ -r /dev/tty ]; then
  pnpm host < /dev/tty
else
  pnpm host
fi
