# Dijalankan di KOMPUTER (PowerShell), dari folder proyek:
#   .\scripts\pc-deploy.ps1 [-Phase all|app|nginx] [-NoEnv]
# Mengirim deploy\.env.vps ke VPS sebagai ~/ajarin-aku/.env (kecuali -NoEnv) lalu menjalankan scripts/vps-install.sh di sana.
# Kode sudah harus ada di VPS (~/ajarin-aku). Isi .env tidak pernah ditampilkan.
# Catatan: program luar (ssh/scp) dijalankan lewat Start-Process supaya PowerShell tidak menganggap keluaran stderr
# (kemajuan "docker build" ditulis ke stderr) sebagai eror. Yang dipakai hanya kode keluarnya.
param(
  [ValidateSet("all","app","nginx")][string]$Phase = "all",
  [switch]$NoEnv
)
$ErrorActionPreference = "Stop"

$root   = Split-Path -Parent $PSScriptRoot
$key    = Join-Path $root ".ssh\qrocketlab-deploy"
$envf   = Join-Path $root "deploy\.env.vps"
$target = "ubuntu@129.226.203.243"

if (-not (Test-Path $key)) { throw "Key SSH tidak ditemukan: $key" }
if (($Phase -ne "nginx") -and (-not $NoEnv) -and (-not (Test-Path $envf))) { throw "File .env.vps tidak ditemukan: $envf" }

function Invoke-Native([string]$exe, [string[]]$argList) {
  $p = Start-Process -FilePath $exe -ArgumentList $argList -NoNewWindow -Wait -PassThru
  return $p.ExitCode
}
$common = @("-i", "`"$key`"", "-o", "BatchMode=yes", "-o", "ServerAliveInterval=30", "-o", "ServerAliveCountMax=40")

if (($Phase -ne "nginx") -and (-not $NoEnv)) {
  Write-Host "Mengirim .env ke VPS..."
  $code = Invoke-Native "scp" ($common + @("`"$envf`"", "${target}:ajarin-aku/.env"))
  if ($code -ne 0) { throw "scp .env gagal (kode $code)" }
}

Write-Host "Menjalankan vps-install.sh ($Phase) di VPS. Build pertama bisa 5-10 menit..."
$code = Invoke-Native "ssh" ($common + @($target, "`"bash ajarin-aku/scripts/vps-install.sh $Phase`""))
if ($code -ne 0) { throw "vps-install.sh berhenti dengan kode $code" }
Write-Host "Selesai."
