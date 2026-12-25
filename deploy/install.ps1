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

function Install-WingetPackage($cmd, $wingetId, $name) {
  if (-not (Get-Command "winget" -ErrorAction SilentlyContinue)) {
    Write-Fail "ไม่พบ winget กรุณาติดตั้ง $name ด้วยตนเองแล้วรันคำสั่งนี้อีกครั้ง"
    return $false
  }
  Write-Host "  [INFO] กำลังติดตั้ง $name ผ่าน winget..." -ForegroundColor Cyan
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

# ── 2. Read-Only Pre-Flight Check for Required Tools ─────────────────────────
Write-Host ""
Write-Host "2) ตรวจสอบความพร้อมของโปรแกรมที่จำเป็น (Git, Node.js, Docker Desktop, pnpm)" -ForegroundColor White

$needGit = $false
$needNode = $false
$needDocker = $false
$needPnpm = $false
$missingActions = New-Object System.Collections.Generic.List[string]

if (Get-Command "git" -ErrorAction SilentlyContinue) {
  Write-Ok "Git พร้อมใช้งาน ($(git --version))"
} else {
  Write-Miss "ไม่พบ Git"
  $needGit = $true
  $missingActions.Add("ติดตั้ง Git ผ่าน winget (Git.Git)")
}

if (Get-Command "node" -ErrorAction SilentlyContinue) {
  $nodeVerRaw = (node -v).Trim().TrimStart("v")
  $nodeMajor = [int]($nodeVerRaw.Split(".")[0])
  if ($nodeMajor -ge $MinNodeMajor) {
    Write-Ok "Node.js v$nodeVerRaw (รองรับ >= $MinNodeMajor)"
  } else {
    Write-Miss "พบ Node.js v$nodeVerRaw (ต่ำกว่าขั้นต่ำ $MinNodeMajor)"
    $needNode = $true
    $missingActions.Add("อัปเกรดเป็น Node.js LTS ผ่าน winget (OpenJS.NodeJS.LTS)")
  }
} else {
  Write-Miss "ไม่พบ Node.js"
  $needNode = $true
  $missingActions.Add("ติดตั้ง Node.js LTS ผ่าน winget (OpenJS.NodeJS.LTS)")
}

if (Get-Command "docker" -ErrorAction SilentlyContinue) {
  Write-Ok "Docker พร้อมใช้งาน ($(docker --version))"
} else {
  Write-Miss "ไม่พบ Docker Desktop"
  $needDocker = $true
  $missingActions.Add("ติดตั้ง Docker Desktop ผ่าน winget (Docker.DockerDesktop)")
}

if (Get-Command "pnpm" -ErrorAction SilentlyContinue) {
  Write-Ok "pnpm พร้อมใช้งาน (v$(pnpm -v))"
} else {
  Write-Miss "ไม่พบ pnpm"
  $needPnpm = $true
  $missingActions.Add("เปิดใช้งาน pnpm รุ่นล่าสุดผ่าน corepack")
}

# ── 2.5 Explicit User Consent Gate Before Installing Missing Tools ───────────
if ($missingActions.Count -gt 0) {
  Write-Host ""
  Write-Host "----------------------------------------------------------" -ForegroundColor Yellow
  Write-Host "  พบส่วนประกอบที่ขาด $($missingActions.Count) รายการ สคริปต์จะดำเนินการดังนี้:" -ForegroundColor Yellow
  foreach ($act in $missingActions) {
    Write-Host "   • $act" -ForegroundColor White
  }
  Write-Host "----------------------------------------------------------" -ForegroundColor Yellow

  $answer = Read-Host "ต้องการอนุญาตให้สคริปต์ติดตั้งรายการที่ขาดอัตโนมัติหรือไม่? [Y/n]"
  if ($answer -match "^[Nn]") {
    Write-Host ""
    Write-Host "ยกเลิกการติดตั้งอัตโนมัติ (ไม่มีการเปลี่ยนแปลงระบบ) สามารถติดตั้งด้วยตนเองดังนี้:" -ForegroundColor Yellow
    if ($needGit)    { Write-Host "  winget install --id Git.Git -e" }
    if ($needNode)   { Write-Host "  winget install --id OpenJS.NodeJS.LTS -e" }
    if ($needDocker) { Write-Host "  winget install --id Docker.DockerDesktop -e" }
    if ($needPnpm)   { Write-Host "  corepack enable; corepack prepare pnpm@latest --activate" }
    Write-Host "เมื่อติดตั้งครบแล้ว ให้รันคำสั่งเดิมอีกครั้งครับ" -ForegroundColor Cyan
    exit 0
  }

  Write-Host ""
  Write-Host "ได้รับอนุญาตจากผู้ใช้ — กำลังติดตั้งเฉพาะรายการที่ขาด..." -ForegroundColor Green
  if ($needGit)    { Install-WingetPackage "git" "Git.Git" "Git" | Out-Null }
  if ($needNode)   { Install-WingetPackage "node" "OpenJS.NodeJS.LTS" "Node.js LTS" | Out-Null }
  if ($needDocker) { Install-WingetPackage "docker" "Docker.DockerDesktop" "Docker Desktop" | Out-Null }
  if ($needPnpm) {
    corepack enable
    corepack prepare pnpm@latest --activate
    Refresh-Path
    if (Get-Command "pnpm" -ErrorAction SilentlyContinue) {
      Write-Ok "pnpm พร้อมใช้งาน (v$(pnpm -v))"
    } else {
      Write-Fail "ไม่สามารถเปิดใช้งาน pnpm ได้ กรุณาติดตั้งด้วยคำสั่ง: npm install -g pnpm"
      exit 1
    }
  }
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
