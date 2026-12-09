@echo off
chcp 65001 >nul
setlocal
title App Tu Recap Manga - Dong goi EXE doc lap (100%% Portable O Dia Chua App)

set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"

echo ============================================================================
echo   MANGA AUTO-RECAP STUDIO - DONG GOI .EXE PORTABLE (LUU TAI .\runtime\)
echo ============================================================================
echo.

set "MANGA_RECAP_APP_ROOT=%APP_DIR%"
set "APP_RUNTIME=%APP_DIR%\runtime"
set "OLLAMA_MODELS=%APP_RUNTIME%\models"
set "OLLAMA_HOST=127.0.0.1:11434"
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

for %%D in ("%APP_RUNTIME%" "%OLLAMA_MODELS%" "%PLAYWRIGHT_BROWSERS_PATH%" "%HF_HOME%" "%NPM_CONFIG_CACHE%" "%TEMP%" "%TESSDATA_PREFIX%" "%MANGA_RECAP_DATA_DIR%" "%ELECTRON_CACHE%" "%ELECTRON_BUILDER_CACHE%") do (
  if not exist "%%~D" mkdir "%%~D"
)

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [LOI] Khong tim thay Node.js! Vui long cai Node.js 20 LTS tai https://nodejs.org
  pause
  exit /b 1
)

echo [1/4] Dang cai dat thu vien du an (cache luu tai %NPM_CONFIG_CACHE%)...
if exist "%APP_DIR%\node_modules\electron" (
  if not exist "%APP_DIR%\node_modules\electron\path.txt" (
    echo [SUA LOI] Phat hien node_modules\electron thieu path.txt - dang xoa de cai lai...
    rmdir /s /q "%APP_DIR%\node_modules\electron"
  )
)
call npm install --legacy-peer-deps
if %errorlevel% neq 0 (
  echo [LOI] Cai dat thu vien that bai!
  pause
  exit /b 1
)

echo [2/4] Dang kiem tra toan ven Electron & electron-builder...
call node "%APP_DIR%\desktop\ensure-electron.cjs"
if %errorlevel% neq 0 (
  echo [LOI] Khong cai dat duoc Electron & electron-builder!
  pause
  exit /b 1
)

echo [3/4] Dang bien dich giao dien React va may chu cuc bo...
call npm run build
if %errorlevel% neq 0 (
  echo [LOI] Build giao dien that bai!
  pause
  exit /b 1
)

call npm run build:server
if %errorlevel% neq 0 (
  echo [LOI] Build may chu Node that bai!
  pause
  exit /b 1
)

echo [4/4] Dang dong goi file .exe doc lap vao thu muc dist-exe\ ...
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
call npx electron-builder --win portable nsis --x64
if %errorlevel% neq 0 (
  echo [LOI] Dong goi .exe that bai!
  pause
  exit /b 1
)

echo.
echo ============================================================================
echo   HOAN TAT! File .exe da san sang trong thu muc dist-exe\
echo   - App-Tu-Recap-Manga-Portable.exe (Chay ngay, du lieu luu tai .\runtime\)
echo   - App-Tu-Recap-Manga-Setup.exe (Bo cai dat chon thu muc tren Windows)
echo ============================================================================
if exist "%APP_DIR%\dist-exe" explorer "%APP_DIR%\dist-exe"
pause
