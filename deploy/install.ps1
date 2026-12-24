# The Village — Zero-Setup Windows Server Installer (runs directly from GitHub)
# Usage:
#   irm https://raw.githubusercontent.com/Phongphat-ohm/the-village/main/deploy/install.ps1 | iex
$ErrorActionPreference = "Stop"

$MinNodeMajor = 18
$MinRamGB = 1.5
$RecRamGB = 2.0
$MinDiskGB = 5
$RecDiskGB = 10
$Warnings = 0
$Errors = 0

function Write-Ok($msg)   { Write-Host "  [OK]   $msg" -ForegroundColor Green }
function Write-Warn($msg) { Write-Host "  [WARN] $msg" -ForegroundColor Yellow; $script:Warnings++ }
function Write-Miss($msg) { Write-Host "  [MISS] $msg" -ForegroundColor Cyan }
function Write-Fail($msg) { Write-Host "  [FAIL] $msg" -ForegroundColor Red; $script:Errors++ }

function Refresh-Path {
  $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
              [System.Environment]::GetEnvironmentVariable("Path", "User")
}

function Ensure-WingetPackage($cmd, $wingetId, $name) {
  if (Get-Command $cmd -ErrorAction SilentlyContinue) {
    Write-Ok "$name พร้อมใช้งาน"
    return $true
  }
  Write-Miss "ไม่พบ $name — กำลังติดตั้งอัตโนมัติผ่าน winget..."
  if (-not (Get-Command "winget" -ErrorAction SilentlyContinue)) {
    Write-Fail "ไม่พบ winget กรุณาติดตั้ง $name ด้วยตนเองแล้วรันคำสั่งนี้อีกครั้ง"
    return $false
  }
  winget install --id $wingetId -e --source winget --accept-package-agreements --accept-source-agreements
  Refresh-Path
  if (Get-Command $cmd -ErrorAction SilentlyContinue) {
    Write-Ok "ติดตั้ง $name สำเร็จ"
    return $true
  }
  Write-Warn "ติดตั้ง $name แล้ว แต่อาจต้องเปิด PowerShell หน้าต่างใหม่เพื่อให้ PATH มีผล"
  return $false
}

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  The Village — Zero-Setup Server Installer (Windows)" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host ""

# ── 1. Check Minimum Hardware Requirements ───────────────────────────────────
Write-Host "1) ตรวจสอบความต้องการขั้นต่ำของระบบ (Hardware & OS)" -ForegroundColor White

$cpuCores = (Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors
if ($cpuCores -ge 2) {
  Write-Ok "CPU: $cpuCores logical cores (แนะนำ >= 2)"
} elseif ($cpuCores -ge 1) {
  Write-Warn "CPU: $cpuCores core (ผ่านขั้นต่ำ 1 แต่แนะนำ >= 2 cores)"
} else {
  Write-Fail "ไม่สามารถตรวจจำนวน CPU cores ได้"
}

$ramGB = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB, 2)
if ($ramGB -ge $RecRamGB) {
  Write-Ok "RAM: $ramGB GB (แนะนำ >= $RecRamGB GB)"
} elseif ($ramGB -ge $MinRamGB) {
  Write-Warn "RAM: $ramGB GB (ผ่านขั้นต่ำ $MinRamGB GB แต่แนะนำ >= $RecRamGB GB)"
} else {
  Write-Warn "RAM: $ramGB GB (ต่ำกว่าขั้นต่ำ $MinRamGB GB — อาจทำงานช้าลงขณะเปิด Docker Desktop)"
}

$drive = Get-PSDrive -Name ($HOME.Substring(0, 1)) -ErrorAction SilentlyContinue
if ($drive) {
  $freeGB = [math]::Round($drive.Free / 1GB, 1)
  if ($freeGB -ge $RecDiskGB) {
    Write-Ok "Disk ว่าง: $freeGB GB (แนะนำ >= $RecDiskGB GB)"
  } elseif ($freeGB -ge $MinDiskGB) {
    Write-Warn "Disk ว่าง: $freeGB GB (ผ่านขั้นต่ำ $MinDiskGB GB แต่แนะนำ >= $RecDiskGB GB)"
  } else {
    Write-Fail "Disk ว่าง: $freeGB GB (ต่ำกว่าขั้นต่ำ $MinDiskGB GB กรุณาเพิ่มพื้นที่ว่าง)"
  }
}

if ($Errors -gt 0) {
  Write-Host "`nพบปัญหาที่ไม่ผ่านขั้นต่ำ ($Errors รายการ) ยกเลิกการติดตั้ง" -ForegroundColor Red
  exit 1
}

# ── 2. Check & Auto-Install Tools ────────────────────────────────────────────
Write-Host ""
Write-Host "2) ตรวจสอบและติดตั้งโปรแกรมที่จำเป็น (Git, Node.js, Docker, pnpm)" -ForegroundColor White

Ensure-WingetPackage "git" "Git.Git" "Git" | Out-Null

$needNode = $true
if (Get-Command "node" -ErrorAction SilentlyContinue) {
  $nodeVerRaw = (node -v).Trim().TrimStart("v")
  $nodeMajor = [int]($nodeVerRaw.Split(".")[0])
  if ($nodeMajor -ge $MinNodeMajor) {
    Write-Ok "Node.js v$nodeVerRaw (รองรับ >= $MinNodeMajor)"
    $needNode = $false
  } else {
    Write-Warn "พบ Node.js v$nodeVerRaw แต่ระบบต้องการ >= $MinNodeMajor — กำลังอัปเกรด..."
  }
}
if ($needNode) {
  Ensure-WingetPackage "node" "OpenJS.NodeJS.LTS" "Node.js LTS" | Out-Null
}

Ensure-WingetPackage "docker" "Docker.DockerDesktop" "Docker Desktop" | Out-Null

if (-not (Get-Command "pnpm" -ErrorAction SilentlyContinue)) {
  Write-Miss "ไม่พบ pnpm — กำลังเปิดใช้งานผ่าน corepack..."
  corepack enable
  corepack prepare pnpm@10 --activate
  Refresh-Path
}
if (Get-Command "pnpm" -ErrorAction SilentlyContinue) {
  Write-Ok "pnpm พร้อมใช้งาน (v$(pnpm -v))"
} else {
  Write-Fail "ไม่สามารถเปิดใช้งาน pnpm ได้ กรุณาติดตั้งด้วยคำสั่ง: npm install -g pnpm"
  exit 1
}

# ── 3. Clone / Update Repository & Launch pnpm host ──────────────────────────
Write-Host ""
Write-Host "3) เตรียมซอร์สโค้ดและเริ่มตัวจัดการ Server (pnpm host)" -ForegroundColor White

$RepoUrl = if ($env:VILLAGE_REPO_URL) { $env:VILLAGE_REPO_URL } else { "https://github.com/Phongphat-ohm/the-village.git" }
$TargetDir = if ($env:VILLAGE_DIR) { $env:VILLAGE_DIR } else { Join-Path $HOME "the-village" }

if (Test-Path (Join-Path $TargetDir ".git")) {
  Write-Host "  [INFO] อัปเดตโค้ดล่าสุดใน $TargetDir..." -ForegroundColor Cyan
  git -C $TargetDir pull --ff-only
  Set-Location $TargetDir
} elseif (-not (Test-Path "docker-compose.yml")) {
  Write-Host "  [INFO] กำลังดาวน์โหลดโปรเจกต์ไปยัง $TargetDir..." -ForegroundColor Cyan
  git clone $RepoUrl $TargetDir
  Set-Location $TargetDir
}

if ($Warnings -gt 0) {
  Write-Host "`n  [สรุป] มีคำเตือน $Warnings รายการ แต่สามารถดำเนินการต่อได้" -ForegroundColor Yellow
}

pnpm install --frozen-lockfile
pnpm host
