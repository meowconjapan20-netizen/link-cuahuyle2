@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title App Tu Recap Manga - Local AI Vo Han (100%% Portable O Dia Chua App)

echo ============================================================================
echo   MANGA AUTO-RECAP STUDIO - LOCAL AI VO HAN (OLLAMA + OCR CUC BO)
echo   Toan bo model, trinh duyet, cache va file tam chi luu tai: %~dp0runtime\
echo   TUYET DOI KHONG GHI DU LIEU AI VAO O DIA HE THONG (C:\)
echo ============================================================================
echo.

:: 1. Ep toan bo bien moi truong ve thu muc con .\runtime\ ngay tai noi chua app
set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"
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
  echo [LOI] Khong tim thay Node.js! Vui long cai Node.js 20 LTS tai https://nodejs.org
  pause
  exit /b 1
)

:: 2. Tu dong tai va giai nen Ollama Portable neu chua co .\runtime\ollama\ollama.exe
if not exist "%OLLAMA_DIR%\ollama.exe" (
  echo [1/5] Lan dau chay: Dang tai ollama-windows-amd64.zip vao %TEMP% ...
  echo       Goi Ollama Portable se duoc giai nen thang vao %OLLAMA_DIR%
  powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "$ProgressPreference='Continue'; $url='https://ollama.com/download/ollama-windows-amd64.zip'; $zip='%TEMP%\ollama-windows-amd64.zip'; Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing; Write-Host 'Dang giai nen Ollama...'; Expand-Archive -Path $zip -DestinationPath '%OLLAMA_DIR%' -Force; Remove-Item $zip -Force"
  if not exist "%OLLAMA_DIR%\ollama.exe" (
    echo [CANH BAO] Khong tu tai duoc Ollama Portable. Ban co the bam nut Cai dat trong giao dien web.
  ) else (
    echo [OK] Da cai dat xong Ollama Portable tai %OLLAMA_DIR%
  )
) else (
  echo [1/5] Da co san Ollama Portable tai %OLLAMA_DIR%\ollama.exe
)

:: 3. Khoi dong ngam ollama serve tro thang vao .\runtime\models
if exist "%OLLAMA_DIR%\ollama.exe" (
  echo [2/5] Dang kiem tra & khoi chay Ollama cuc bo tai %OLLAMA_HOST% ...
  powershell -NoProfile -Command "try { Invoke-WebRequest -Uri 'http://127.0.0.1:11434/api/tags' -TimeoutSec 2 -UseBasicParsing | Out-Null; exit 0 } catch { exit 1 }"
  if %errorlevel% neq 0 (
    start "" /B cmd /c ""%OLLAMA_DIR%\ollama.exe" serve > "%TEMP%\ollama-serve.log" 2>&1"
    timeout /t 3 /nobreak >nul
  )

  :: Tu chon model theo dung luong VRAM NVIDIA neu co (RTX >= 6GB -> qwen2.5vl:7b, con lai -> gemma3:4b / qwen2.5:7b)
  set "TARGET_MODEL=qwen2.5:7b"
  for /f "usebackq tokens=*" %%V in (`nvidia-smi --query-gpu^=memory.total --format^=csv^,noheader^,nounits 2^>nul`) do (
    if %%V GEQ 6000 set "TARGET_MODEL=qwen2.5vl:7b"
    if %%V GEQ 3500 if %%V LSS 6000 set "TARGET_MODEL=gemma3:4b"
  )

  "%OLLAMA_DIR%\ollama.exe" list 2>nul | findstr /C:"!TARGET_MODEL!" >nul
  if %errorlevel% neq 0 (
    echo [3/5] Dang tai model AI (!TARGET_MODEL!) vao %OLLAMA_MODELS% ...
    "%OLLAMA_DIR%\ollama.exe" pull !TARGET_MODEL!
  ) else (
    echo [3/5] Da co san model !TARGET_MODEL! trong %OLLAMA_MODELS%
  )
)

echo [4/5] Dang kiem tra & cai dat thu vien Node (cache tai %NPM_CONFIG_CACHE%) ...
if not exist "%~dp0node_modules" (
  call npm install --legacy-peer-deps
  if %errorlevel% neq 0 (
    echo [LOI] Cai dat thu vien that bai!
    pause
    exit /b 1
  )
)

echo [5/5] Dang build & khoi dong Studio tai http://localhost:3000 ...
if not exist "%~dp0dist\index.html" (
  call npm run build
  if %errorlevel% neq 0 (
    echo [LOI] Build giao dien that bai!
    pause
    exit /b 1
  )
)

start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:3000"
set NODE_ENV=production
call npm run start
pause
