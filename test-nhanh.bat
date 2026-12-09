@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title App Tu Recap Manga - Test Nhanh Tren Trinh Duyet (test-nhanh.bat)

set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"
if "%PORT%"=="" set "PORT=3000"

set "MANGA_RECAP_APP_ROOT=%APP_DIR%"
set "APP_RUNTIME=%APP_DIR%\runtime"
set "OLLAMA_DIR=%APP_RUNTIME%\ollama"
set "OLLAMA_MODELS=%APP_RUNTIME%\models"
set "OLLAMA_HOST=127.0.0.1:11434"
set "OLLAMA_KEEP_ALIVE=30s"
set "PLAYWRIGHT_BROWSERS_PATH=%APP_RUNTIME%\browsers"
set "HF_HOME=%APP_RUNTIME%\hf-cache"
set "NPM_CONFIG_CACHE=%APP_RUNTIME%\npm-cache"
set "TEMP=%APP_RUNTIME%\temp"
set "TMP=%APP_RUNTIME%\temp"
set "TESSDATA_PREFIX=%APP_RUNTIME%\tessdata"
set "MANGA_RECAP_DATA_DIR=%APP_RUNTIME%\data"

for %%D in ("%APP_RUNTIME%" "%OLLAMA_DIR%" "%OLLAMA_MODELS%" "%PLAYWRIGHT_BROWSERS_PATH%" "%HF_HOME%" "%NPM_CONFIG_CACHE%" "%TEMP%" "%TESSDATA_PREFIX%" "%MANGA_RECAP_DATA_DIR%") do (
  if not exist "%%~D" mkdir "%%~D"
)

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [LOI] Khong tim thay Node.js! Vui long cai Node.js 20 LTS hoac chay setup.bat truoc.
  pause
  exit /b 1
)

:: Bat ngam Ollama neu da cai trong .\runtime\ollama
if exist "%OLLAMA_DIR%\ollama.exe" (
  powershell -NoProfile -Command "try { Invoke-WebRequest -Uri 'http://127.0.0.1:11434/api/tags' -TimeoutSec 2 -UseBasicParsing | Out-Null; exit 0 } catch { exit 1 }"
  if !errorlevel! neq 0 (
    echo [Ollama] Dang khoi dong may chu Local AI trong .\runtime\ollama...
    start "" /B cmd /c ""%OLLAMA_DIR%\ollama.exe" serve > "%TEMP%\ollama-serve.log" 2>&1"
  )
)

:: Kiem tra server da chay san chua
powershell -NoProfile -Command "try { Invoke-WebRequest -Uri 'http://127.0.0.1:%PORT%/api/system-telemetry' -TimeoutSec 2 -UseBasicParsing | Out-Null; exit 0 } catch { exit 1 }"
if %errorlevel% neq 0 (
  if not exist "%APP_DIR%\node_modules" (
    echo [Lan dau] Chua co node_modules, dang cai thu vien vao %NPM_CONFIG_CACHE% ...
    call npm install --legacy-peer-deps
    if !errorlevel! neq 0 (
      echo [LOI] Cai thu vien that bai!
      pause
      exit /b 1
    )
  )

  echo [Server] Dang khoi chay may chu cuc bo tai http://localhost:%PORT% ...
  start "Manga Recap Studio Server (Port %PORT%)" /MIN cmd /c "cd /d "%APP_DIR%" && npm run dev"
) else (
  echo [Server] May chu da san sang tai http://localhost:%PORT%
)

:: Cho toi khi http://localhost:%PORT% san sang
echo [Cho] Dang kiem tra cong http://localhost:%PORT% ...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$url = 'http://127.0.0.1:%PORT%/api/system-telemetry'; $ready = $false; for ($i=0; $i -lt 45; $i++) { try { $r = Invoke-WebRequest -Uri $url -TimeoutSec 2 -UseBasicParsing; if ($r.StatusCode -eq 200) { $ready = $true; break } } catch {}; Start-Sleep -Milliseconds 700 }; if (-not $ready) { Write-Host '[CANH BAO] Server khoi dong hoi cham, van thu mo trinh duyet...' }"

:: Mo thang Chrome / Edge hoac trinh duyet mac dinh
set "APP_URL=http://localhost:%PORT%"
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" "%APP_URL%"
) else if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" "%APP_URL%"
) else (
  start "" "%APP_URL%"
)

echo [OK] Da mo giao dien web tai %APP_URL% !
timeout /t 3 /nobreak >nul
