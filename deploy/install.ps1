# The Village — Windows 1-Line Self-Hosting Bootstrap Installer
# Usage: irm https://raw.githubusercontent.com/<owner>/the-village/main/deploy/install.ps1 | iex
$ErrorActionPreference = "Stop"

Write-Host "=== The Village — Windows Self-Hosting Installer ===" -ForegroundColor Cyan

function Ensure-Command($cmd, $wingetId, $name) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    Write-Host "กำลังติดตั้ง $name ผ่าน winget..." -ForegroundColor Yellow
    winget install --id $wingetId -e --source winget --accept-package-agreements --accept-source-agreements
  } else {
    Write-Host "[OK] พบ $name แล้ว" -ForegroundColor Green
  }
}

Ensure-Command "git" "Git.Git" "Git"
Ensure-Command "node" "OpenJS.NodeJS.LTS" "Node.js LTS"
Ensure-Command "docker" "Docker.DockerDesktop" "Docker Desktop"

# Refresh PATH in current session
$env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")

if (-not (Get-Command "pnpm" -ErrorAction SilentlyContinue)) {
  Write-Host "กำลังเปิดใช้งาน pnpm ผ่าน corepack..." -ForegroundColor Yellow
  corepack enable
  corepack prepare pnpm@10 --activate
}

$RepoUrl = if ($env:VILLAGE_REPO_URL) { $env:VILLAGE_REPO_URL } else { "https://github.com/Phongphat-ohm/the-village.git" }
$TargetDir = if ($env:VILLAGE_DIR) { $env:VILLAGE_DIR } else { Join-Path $HOME "the-village" }

if (Test-Path (Join-Path $TargetDir ".git")) {
  Write-Host "อัปเดตซอร์สโค้ดล่าสุดใน $TargetDir..." -ForegroundColor Cyan
  git -C $TargetDir pull --ff-only
} elseif (-not (Test-Path "docker-compose.yml")) {
  Write-Host "กำลังโคลนโปรเจกต์ไปยัง $TargetDir..." -ForegroundColor Cyan
  git clone $RepoUrl $TargetDir
  Set-Location $TargetDir
}

pnpm install --frozen-lockfile
pnpm host
