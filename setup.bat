@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title App Tu Recap Manga - Cai Dat Tron Goi 1 Click (setup.bat)

set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"

echo ============================================================================
echo   APP TU RECAP MANGA - CAI DAT TRON GOI 1 CLICK (KHONG GHI RAC O C:\)
echo   Thu muc goc ung dung: %APP_DIR%
echo   Thu muc tai nguyen : %APP_DIR%\runtime\
echo ============================================================================
echo.

:: 1. Khoa toan bo bien moi truong ve thu muc con .\runtime\ ngay tai o dia chua app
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
set "ELECTRON_CACHE=%APP_RUNTIME%\electron-cache"
set "ELECTRON_BUILDER_CACHE=%APP_RUNTIME%\electron-builder-cache"
set "CSC_IDENTITY_AUTO_DISCOVERY=false"

for %%D in ("%APP_RUNTIME%" "%OLLAMA_DIR%" "%OLLAMA_MODELS%" "%PLAYWRIGHT_BROWSERS_PATH%" "%HF_HOME%" "%NPM_CONFIG_CACHE%" "%TEMP%" "%TESSDATA_PREFIX%" "%MANGA_RECAP_DATA_DIR%" "%ELECTRON_CACHE%" "%ELECTRON_BUILDER_CACHE%") do (
  if not exist "%%~D" mkdir "%%~D"
)

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [LOI] Khong tim thay Node.js! Vui long cai Node.js 20 LTS tai https://nodejs.org
  pause
  exit /b 1
)

:: 2. Kiem tra & don Electron bi loi cai do (thieu path.txt) + cai dat thu vien Node
echo [1/6] Dang kiem tra thu vien Node & Electron (cache tai %NPM_CONFIG_CACHE%)...
if exist "%APP_DIR%\node_modules\electron" (
  if not exist "%APP_DIR%\node_modules\electron\path.txt" (
    echo [SUA LOI] Phat hien node_modules\electron thieu path.txt - dang xoa sach de cai lai...
    rmdir /s /q "%APP_DIR%\node_modules\electron"
  )
)

call npm install --legacy-peer-deps
if %errorlevel% neq 0 (
  echo [LOI] npm install that bai! Hay kiem tra ket noi mang hoac quyen ghi thu muc.
  pause
  exit /b 1
)

echo [2/6] Dang kiem tra toan ven Electron & electron-builder...
call node "%APP_DIR%\desktop\ensure-electron.cjs"
if %errorlevel% neq 0 (
  echo [LOI] Khong the cai dat hoac sua loi Electron!
  pause
  exit /b 1
)

:: 3. Tai va giai nen Ollama Portable vao .\runtime\ollama\
if not exist "%OLLAMA_DIR%\ollama.exe" (
  echo [3/6] Dang tai ollama-windows-amd64.zip vao %TEMP% ...
  powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "$ProgressPreference='Continue'; $url='https://ollama.com/download/ollama-windows-amd64.zip'; $zip='%TEMP%\ollama-windows-amd64.zip'; Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing; Write-Host 'Dang giai nen Ollama vao %OLLAMA_DIR%...'; Expand-Archive -Path $zip -DestinationPath '%OLLAMA_DIR%' -Force; Remove-Item $zip -Force"
  if not exist "%OLLAMA_DIR%\ollama.exe" (
    echo [CANH BAO] Khong tu tai duoc Ollama Portable. Kiem tra mang hoac tai thu cong vao %OLLAMA_DIR%
  ) else (
    echo [OK] Da giai nen xong Ollama Portable tai %OLLAMA_DIR%
  )
) else (
  echo [3/6] Da co san Ollama Portable tai %OLLAMA_DIR%\ollama.exe
)

:: 4. Khoi dong Ollama cuc bo & tai model AI vao .\runtime\models\
if exist "%OLLAMA_DIR%\ollama.exe" (
  echo [4/6] Dang bat Ollama cuc bo & kiem tra model AI trong %OLLAMA_MODELS% ...
  powershell -NoProfile -Command "try { Invoke-WebRequest -Uri 'http://127.0.0.1:11434/api/tags' -TimeoutSec 2 -UseBasicParsing | Out-Null; exit 0 } catch { exit 1 }"
  if !errorlevel! neq 0 (
    start "" /B cmd /c ""%OLLAMA_DIR%\ollama.exe" serve > "%TEMP%\ollama-serve.log" 2>&1"
    timeout /t 4 /nobreak >nul
  )

  set "TARGET_MODEL=gemma3:4b"
  for /f "usebackq tokens=*" %%V in (`nvidia-smi --query-gpu^=memory.total --format^=csv^,noheader^,nounits 2^>nul`) do (
    if %%V GEQ 6000 set "TARGET_MODEL=qwen2.5vl:7b"
    if %%V GEQ 3500 if %%V LSS 6000 set "TARGET_MODEL=gemma3:4b"
  )

  "%OLLAMA_DIR%\ollama.exe" list 2>nul | findstr /C:"!TARGET_MODEL!" >nul
  if !errorlevel! neq 0 (
    echo       Dang tai model !TARGET_MODEL! vao %OLLAMA_MODELS% ...
    "%OLLAMA_DIR%\ollama.exe" pull !TARGET_MODEL!
  ) else (
    echo [OK] Da co san model !TARGET_MODEL! trong %OLLAMA_MODELS%
  )
) else (
  echo [4/6] Bo qua tai model vi chua co ollama.exe
)

:: 5. Build frontend + server
echo [5/6] Dang bien dich giao dien Web & Server cuc bo...
call npm run build
if %errorlevel% neq 0 (
  echo [LOI] Build giao dien that bai!
  pause
  exit /b 1
)

call npm run build:server
if %errorlevel% neq 0 (
  echo [LOI] Build server that bai!
  pause
  exit /b 1
)

:: 6. Dong goi san .exe sach loi (asar: false, CSC_IDENTITY_AUTO_DISCOVERY=false tranh loi symlink winCodeSign)
echo [6/6] Dang dong goi ban .exe sach loi vao dist-exe\ ...
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
call npx electron-builder --win portable nsis --x64
if %errorlevel% neq 0 (
  echo [LOI] Dong goi .exe that bai!
  pause
  exit /b 1
)

echo.
echo ============================================================================
echo   CAI DAT HOAN TAT 100%%!
echo   - Chay nhanh tren trinh duyet: Nhan dup file  test-nhanh.bat
echo   - Ban .EXE Portable (khong can cai): dist-exe\App-Tu-Recap-Manga-Portable.exe
echo   - Bo cai dat chon thu muc (D:\, E:\): dist-exe\App-Tu-Recap-Manga-Setup.exe
echo   - Toan bo du lieu AI nam gon trong : %APP_RUNTIME%
echo ============================================================================
pause
