@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title App Tu Recap Manga - Quet & Go Cai Dat Sach Sau (uninstall.bat)

set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"

echo ============================================================================
echo   APP TU RECAP MANGA - GO CAI DAT SACH SE & GIAI PHONG O CUNG
echo ============================================================================
echo.

echo [1/3] Dang tat cac tien trinh dang chay ngam lien quan den app...
for %%P in ("App-Tu-Recap-Manga.exe" "App-Tu-Recap-Manga-Portable.exe" "App Tu Recap Manga.exe" "electron.exe") do (
  taskkill /F /IM %%P >nul 2>nul
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$procs = Get-CimInstance Win32_Process -Filter \"Name='ollama.exe'\" -ErrorAction SilentlyContinue; foreach ($p in $procs) { if ($p.ExecutablePath -and ($p.ExecutablePath -match 'runtime\\ollama|Manga|recap|uploader')) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } }"

echo [2/3] Dang quet toan bo o dia (C:, D:, E:), AppData, Desktop, Start Menu va Registry...
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'SilentlyContinue';" ^
  "$appDir = '%APP_DIR%';" ^
  "$targets = New-Object System.Collections.Generic.List[string];" ^
  "$shortcuts = New-Object System.Collections.Generic.List[string];" ^
  "$regKeys = New-Object System.Collections.Generic.List[string];" ^
  "" ^
  "$addFolder = { param($p) if ($p -and (Test-Path -LiteralPath $p)) { $full = (Resolve-Path -LiteralPath $p).Path; if (-not $targets.Contains($full)) { $targets.Add($full) } } };" ^
  "" ^
  "& $addFolder (Join-Path $appDir 'runtime');" ^
  "& $addFolder (Join-Path $appDir 'dist-exe');" ^
  "& $addFolder (Join-Path $appDir 'dist-server');" ^
  "& $addFolder (Join-Path $appDir 'dist');" ^
  "" ^
  "$patterns = @('App Tu Recap Manga*', 'App-Tu-Recap-Manga*', '*manga-auto-recap-studio*', '*project-uploader*', '*vn.mangarecap.studio*');" ^
  "$roots = @($env:LOCALAPPDATA, $env:APPDATA, (Join-Path $env:LOCALAPPDATA 'Programs'), $env:ProgramFiles, ${env:ProgramFiles(x86)});" ^
  "foreach ($r in $roots) { if ($r -and (Test-Path -LiteralPath $r)) { foreach ($pat in $patterns) { Get-ChildItem -LiteralPath $r -Directory -Filter $pat | ForEach-Object { & $addFolder $_.FullName } } } };" ^
  "" ^
  "foreach ($drv in @('C:\', 'D:\', 'E:\')) {" ^
  "  if (Test-Path -LiteralPath $drv) {" ^
  "    foreach ($pat in $patterns) {" ^
  "      Get-ChildItem -LiteralPath $drv -Directory -Filter $pat -Depth 2 | ForEach-Object {" ^
  "        if ($_.FullName -ne $appDir) { & $addFolder $_.FullName }" ^
  "      }" ^
  "    }" ^
  "  }" ^
  "};" ^
  "" ^
  "$lnkDirs = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'), [Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms'));" ^
  "foreach ($ld in $lnkDirs) { if ($ld -and (Test-Path -LiteralPath $ld)) { Get-ChildItem -LiteralPath $ld -Recurse -Include '*.lnk' | Where-Object { $_.Name -match 'Recap Manga|Manga Auto-Recap|App-Tu-Recap' } | ForEach-Object { if (-not $shortcuts.Contains($_.FullName)) { $shortcuts.Add($_.FullName) } } } };" ^
  "" ^
  "foreach ($regRoot in @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall')) {" ^
  "  if (Test-Path $regRoot) {" ^
  "    Get-ChildItem $regRoot | ForEach-Object {" ^
  "      $props = Get-ItemProperty $_.PSPath;" ^
  "      $name = [string]$props.DisplayName; $loc = [string]$props.InstallLocation;" ^
  "      if ($name -match 'App Tu Recap Manga|Manga Auto-Recap|vn\.mangarecap\.studio' -or $_.PSChildName -match 'vn\.mangarecap\.studio') {" ^
  "        $regKeys.Add($_.PSPath);" ^
  "        if ($loc) { & $addFolder $loc }" ^
  "      }" ^
  "    }" ^
  "  }" ^
  "};" ^
  "" ^
  "if ($targets.Count -eq 0 -and $shortcuts.Count -eq 0 -and $regKeys.Count -eq 0) {" ^
  "  Write-Host '[OK] Khong phat hien tep rac hay ban cai dat cu nao tren may.' -ForegroundColor Green;" ^
  "  exit 0" ^
  "};" ^
  "" ^
  "[int64]$totalBytes = 0;" ^
  "Write-Host '=== DANH SACH DUONG DAN SE DUOC XOA ===' -ForegroundColor Yellow;" ^
  "foreach ($t in $targets) {" ^
  "  [int64]$sz = (Get-ChildItem -LiteralPath $t -Recurse -Force -File | Measure-Object -Property Length -Sum).Sum;" ^
  "  if (-not $sz) { $sz = 0 };" ^
  "  $totalBytes += $sz;" ^
  "  $mb = [Math]::Round($sz / 1MB, 1);" ^
  "  Write-Host ('  [THU MUC] ' + $t + '  (' + $mb + ' MB)');" ^
  "};" ^
  "foreach ($s in $shortcuts) { Write-Host ('  [LOI TAT] ' + $s) };" ^
  "foreach ($rk in $regKeys) { Write-Host ('  [REGISTRY] ' + $rk) };" ^
  "" ^
  "$totalGb = [Math]::Round($totalBytes / 1GB, 2);" ^
  "Write-Host '';" ^
  "Write-Host ('Tong dung luong se giai phong: ' + $totalGb + ' GB (' + [Math]::Round($totalBytes / 1MB, 1) + ' MB)') -ForegroundColor Cyan;" ^
  "$confirm = Read-Host 'Ban co chac chan muon xoa sach tat ca cac muc tren khong? (Y/N)';" ^
  "if ($confirm -notin @('Y','y')) {" ^
  "  Write-Host '[DA HUY] Khong co file nao bi xoa.' -ForegroundColor Gray;" ^
  "  exit 0" ^
  "};" ^
  "" ^
  "Write-Host '';" ^
  "Write-Host '[3/3] Dang xoa sach & don dep...' -ForegroundColor Yellow;" ^
  "foreach ($t in $targets) { if (Test-Path -LiteralPath $t) { Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue } };" ^
  "foreach ($s in $shortcuts) { if (Test-Path -LiteralPath $s) { Remove-Item -LiteralPath $s -Force -ErrorAction SilentlyContinue } };" ^
  "foreach ($rk in $regKeys) { if (Test-Path $rk) { Remove-Item $rk -Recurse -Force -ErrorAction SilentlyContinue } };" ^
  "Write-Host ('[HOAN TAT] Da go sach se va giai phong ' + $totalGb + ' GB dung luong o cung!') -ForegroundColor Green;"

echo.
pause
