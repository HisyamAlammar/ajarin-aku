# Dijalankan di KOMPUTER (PowerShell), dari folder proyek:   .\scripts\pc-deploy.ps1 [-Phase all|app|nginx]
# Mengirim deploy\.env.vps ke VPS sebagai ~/ajarin-aku/.env lalu menjalankan scripts/vps-install.sh di sana.
# Kode sudah harus ada di VPS (~/ajarin-aku). Tidak ada perintah dengan kutip rumit di sini, dan tidak ada isi .env yang ditampilkan.
param([ValidateSet("all","app","nginx")][string]$Phase = "all")
$ErrorActionPreference = "Stop"

$root   = Split-Path -Parent $PSScriptRoot
$key    = Join-Path $root ".ssh\qrocketlab-deploy"
$envf   = Join-Path $root "deploy\.env.vps"
$target = "ubuntu@129.226.203.243"
$opts   = @("-i", $key, "-o", "BatchMode=yes")

if (-not (Test-Path $key))  { throw "Key SSH tidak ditemukan: $key" }
if (-not (Test-Path $envf)) { throw "File .env.vps tidak ditemukan: $envf" }

if ($Phase -ne "nginx") {
  Write-Host "Mengirim .env ke VPS..."
  & scp @opts $envf "${target}:ajarin-aku/.env"
  if ($LASTEXITCODE -ne 0) { throw "scp .env gagal" }
}

Write-Host "Menjalankan vps-install.sh ($Phase) di VPS..."
& ssh @opts $target "bash ajarin-aku/scripts/vps-install.sh $Phase"
if ($LASTEXITCODE -ne 0) { throw "vps-install.sh berhenti dengan kode $LASTEXITCODE" }
Write-Host "Selesai."
