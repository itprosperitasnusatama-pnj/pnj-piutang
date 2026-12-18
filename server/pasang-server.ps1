<#
.SYNOPSIS
  Memasang server PNJ Piutang di Windows Server agar jalan otomatis saat server menyala.
  Jalankan sebagai Administrator dari folder server (yang berisi server.js).

.PARAMETER Folder
  Folder data (database pnj-piutang.db dan log). Default D:\IT-PNJ\pnj-piutang\Data.

.PARAMETER FolderKunci
  Folder kunci enkripsi (kunci.key). Default D:\IT-PNJ\pnj-piutang\Kunci.
  Dipisah dari folder data supaya salinan database saja tidak bisa dibuka.

.PARAMETER IpKantor
  IP publik kantor (boleh CIDR, pisahkan koma). Default "auto" = IP publik server ini.

.PARAMETER Port
  Port lokal (default 8092). Cloudflare Tunnel diarahkan ke http://localhost:<Port>.

.PARAMETER Hapus
  Menghentikan dan menghapus tugas otomatisnya (data dan kunci tidak dihapus).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\pasang-server.ps1
  powershell -ExecutionPolicy Bypass -File .\pasang-server.ps1 -IpKantor "103.10.20.30"
#>
[CmdletBinding()]
param(
    [string]$Folder = 'D:\IT-PNJ\pnj-piutang\Data',
    [string]$FolderKunci = 'D:\IT-PNJ\pnj-piutang\Kunci',
    [string]$IpKantor = 'auto',
    [ValidateRange(1, 65535)][int]$Port = 8092,
    [string]$NamaTugas = 'Server PNJ Piutang',
    [switch]$Hapus
)
$ErrorActionPreference = 'Stop'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Host 'Jalankan PowerShell sebagai Administrator (klik kanan > Run as administrator).' -ForegroundColor Red; exit 1 }

if ($Hapus) {
    if (Get-ScheduledTask -TaskName $NamaTugas -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskName $NamaTugas -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName $NamaTugas -Confirm:$false
        Write-Host "Tugas '$NamaTugas' dihapus. Data dan kunci tetap ada." -ForegroundColor Green
    } else { Write-Host "Tugas '$NamaTugas' tidak ditemukan." -ForegroundColor Yellow }
    exit 0
}

# ---------- Node.js ----------
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { Write-Host 'Node.js belum terpasang. Pasang versi LTS (22.13 atau lebih baru) dari https://nodejs.org lalu jalankan lagi.' -ForegroundColor Red; exit 2 }
$ver = (& $node --version).TrimStart('v')
$v = [version]($ver -replace '[^\d.].*$', '')
if ($v -lt [version]'22.13') { Write-Host "Node.js $ver terlalu lama. Butuh 22.13 atau lebih baru." -ForegroundColor Red; exit 2 }
Write-Host "Node.js $ver ditemukan: $node" -ForegroundColor Cyan

$skrip  = Join-Path $PSScriptRoot 'server.js'
$config = Join-Path $PSScriptRoot 'config.json'
if (-not (Test-Path -LiteralPath $skrip)) { Write-Host "Tidak menemukan $skrip" -ForegroundColor Red; exit 2 }
if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot '..\web\index.html'))) { Write-Host 'Folder web tidak ditemukan di sebelah folder server.' -ForegroundColor Red; exit 2 }

# ---------- folder & hak akses (hanya Administrators dan SYSTEM) ----------
foreach ($d in @($Folder, $FolderKunci)) {
    New-Item -ItemType Directory -Force -Path $d | Out-Null
    & icacls.exe $d /inheritance:r /grant:r 'Administrators:(OI)(CI)F' 'SYSTEM:(OI)(CI)F' | Out-Null
}

# ---------- konfigurasi ----------
$fileKunci = Join-Path $FolderKunci 'kunci.key'
if (-not (Test-Path -LiteralPath $config)) {
    $daftarIp = @($IpKantor -split '\s*,\s*' | Where-Object { $_ })
    $isi = [ordered]@{
        host               = '127.0.0.1'
        port               = $Port
        dataDir            = $Folder
        fileKunci          = $fileKunci
        ipKantor           = $daftarIp
        izinkanLanLangsung = $true
        trustCloudflare    = $true
        batasCatatPerJam   = 60
        zonaWaktu          = 'Asia/Jakarta'
    }
    [IO.File]::WriteAllText($config, ($isi | ConvertTo-Json -Depth 3), (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "Konfigurasi dibuat: $config" -ForegroundColor Green
} else {
    Write-Host "Memakai konfigurasi yang sudah ada: $config" -ForegroundColor Cyan
    $Port = [int](Get-Content -LiteralPath $config -Raw | ConvertFrom-Json).port
}
& icacls.exe $config /inheritance:r /grant:r 'Administrators:F' 'SYSTEM:F' | Out-Null

# ---------- tugas otomatis ----------
$aksi   = New-ScheduledTaskAction -Execute $node -Argument "`"$skrip`" --config `"$config`"" -WorkingDirectory $PSScriptRoot
$pemicu = New-ScheduledTaskTrigger -AtStartup
$atur   = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) `
            -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$akun   = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
if (Get-ScheduledTask -TaskName $NamaTugas -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $NamaTugas -ErrorAction SilentlyContinue }
Register-ScheduledTask -TaskName $NamaTugas -Action $aksi -Trigger $pemicu -Settings $atur -Principal $akun `
    -Description 'Server PNJ Piutang (aging piutang per sales, khusus jaringan kantor).' -Force | Out-Null
Start-ScheduledTask -TaskName $NamaTugas

# ---------- uji ----------
$ok = $false
for ($i = 0; $i -lt 15 -and -not $ok; $i++) {
    Start-Sleep -Seconds 1
    try { $r = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 3; $ok = [bool]$r.ok } catch { }
}
if ($ok) {
    Write-Host "Server berjalan di http://localhost:$Port" -ForegroundColor Green
    if (Test-Path -LiteralPath $fileKunci) {
        Write-Host ''
        Write-Host "PENTING: backup file kunci ini ke flashdisk IT / tempat aman terpisah:" -ForegroundColor Yellow
        Write-Host "  $fileKunci" -ForegroundColor Yellow
        Write-Host 'Tanpa file itu, riwayat import tidak bisa dibuka lagi.' -ForegroundColor Yellow
    }
    Write-Host ''
    Write-Host "Langkah berikutnya: tambahkan public hostname piutang.prosperitasnusatama.com -> http://localhost:$Port di Cloudflare Tunnel." -ForegroundColor Green
    Write-Host "Lihat riwayat: node `"$(Join-Path $PSScriptRoot 'riwayat.js')`" --config `"$config`"" -ForegroundColor Green
} else {
    Write-Host 'Server belum menjawab. Lihat log di folder data\logs, atau jalankan manual:' -ForegroundColor Red
    Write-Host "  node `"$skrip`" --config `"$config`" --verbose" -ForegroundColor Red
    exit 3
}
