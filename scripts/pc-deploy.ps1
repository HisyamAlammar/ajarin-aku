# Dijalankan di KOMPUTER (PowerShell), dari folder proyek:
#   .\scripts\pc-deploy.ps1 [-Phase all|app|nginx] [-NoEnv] [-SyncCode]
# Mengirim deploy\.env.vps ke VPS sebagai ~/ajarin-aku/.env (kecuali -NoEnv) lalu menjalankan scripts/vps-install.sh di sana.
# -SyncCode: kirim dulu kode terbaru (git archive HEAD, jadi hanya yang sudah di-commit) ke ~/ajarin-aku. Commit dulu perubahanmu.
# Tanpa -SyncCode, kode di VPS dipakai apa adanya. Isi .env tidak pernah ditampilkan.
# Catatan: program luar (ssh/scp) dijalankan lewat Start-Process supaya PowerShell tidak menganggap keluaran stderr
# (kemajuan "docker build" ditulis ke stderr) sebagai eror. Yang dipakai hanya kode keluarnya.
param(
  [ValidateSet("all","app","nginx")][string]$Phase = "all",
  [switch]$NoEnv,
  [switch]$SyncCode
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

if ($SyncCode) {
  $dirty = & git -C $root status --porcelain
  if ($dirty) { throw "Ada perubahan yang belum di-commit. Commit dulu supaya ikut terkirim:`n$dirty" }
  $tmp = Join-Path $env:TEMP "ajarin.tar.gz"
  Write-Host "Mengemas kode (git archive HEAD)..."
  $code = Invoke-Native "git" @("-C", "`"$root`"", "archive", "--format=tar.gz", "-o", "`"$tmp`"", "HEAD")
  if ($code -ne 0) { throw "git archive gagal (kode $code)" }
  Write-Host "Mengirim kode ke VPS..."
  $code = Invoke-Native "scp" ($common + @("`"$tmp`"", "${target}:ajarin.tar.gz"))
  if ($code -ne 0) { throw "scp kode gagal (kode $code)" }
  $code = Invoke-Native "ssh" ($common + @($target, "`"mkdir -p ajarin-aku && tar -xzf ajarin.tar.gz -C ajarin-aku && rm -f ajarin.tar.gz`""))
  if ($code -ne 0) { throw "ekstrak kode di VPS gagal (kode $code)" }
  Remove-Item $tmp -Force
}

if (($Phase -ne "nginx") -and (-not $NoEnv)) {
  Write-Host "Mengirim .env ke VPS..."
  $code = Invoke-Native "scp" ($common + @("`"$envf`"", "${target}:ajarin-aku/.env"))
  if ($code -ne 0) { throw "scp .env gagal (kode $code)" }
}

Write-Host "Menjalankan vps-install.sh ($Phase) di VPS. Build pertama bisa 5-10 menit..."
$code = Invoke-Native "ssh" ($common + @($target, "`"bash ajarin-aku/scripts/vps-install.sh $Phase`""))
if ($code -ne 0) { throw "vps-install.sh berhenti dengan kode $code" }
Write-Host "Selesai."
