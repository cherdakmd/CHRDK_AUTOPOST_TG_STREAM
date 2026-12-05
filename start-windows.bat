@echo off
chcp 65001 >nul
title CHRDK Autopost — OBS Studio Dock Server
cd /d "%~dp0"

set SILENT_MODE=0
if "%~1"=="--silent" set SILENT_MODE=1

REM Проверяем, не запущен ли сервер уже на порту 3737
netstat -aon | findstr ":3737 " | findstr "LISTENING" >nul 2>nul
if %errorlevel% equ 0 (
  if %SILENT_MODE% equ 0 echo [OK] Сервер CHRDK Autopost уже работает на порту 3737.
  if %SILENT_MODE% equ 0 timeout /t 2 >nul
  exit /b 0
)

call "%~dp0scripts\ensure-runtime.bat"
if %errorlevel% neq 0 (
  if %SILENT_MODE% equ 0 pause
  exit /b 1
)

echo [OK] Запускаю локальный сервер CHRDK Autopost (http://localhost:3737)...
if exist "%~dp0dist\index.js" (
  "%NODE_EXE%" "%~dp0dist\index.js"
) else (
  call npm start
)

if %SILENT_MODE% equ 0 pause
