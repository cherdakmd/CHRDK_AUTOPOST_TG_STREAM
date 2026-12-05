@echo off
chcp 65001 >nul
title CHRDK Autopost — OBS Studio Dock Server
cd /d "%~dp0"

set SILENT_MODE=0
if "%~1"=="--silent" set SILENT_MODE=1

REM Проверяем, не запущен ли сервер уже на порту 3737
netstat -aon | findstr ":3737 " | findstr "LISTENING" >nul 2>nul
if %errorlevel% equ 0 (
  echo [OK] Сервер CHRDK Autopost уже работает на порту 3737.
  if %SILENT_MODE% equ 0 timeout /t 2 >nul
  exit /b 0
)

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ОШИБКА] Node.js не найден на компьютере!
  echo Скачайте и установите Node.js LTS: https://nodejs.org/
  if %SILENT_MODE% equ 0 pause
  exit /b 1
)

if not exist "node_modules\" (
  echo [1/3] Первый запуск — устанавливаю зависимости npm...
  call npm install
  if %errorlevel% neq 0 (
    echo [ОШИБКА] Не удалось установить пакеты npm.
    if %SILENT_MODE% equ 0 pause
    exit /b 1
  )
)

if not exist "dist\index.js" (
  echo [2/3] Собираю оптимизированную версию...
  call npm run build
)

echo [OK] Запускаю локальный сервер CHRDK Autopost (http://localhost:3737)...
if exist "dist\index.js" (
  node dist/index.js
) else (
  call npm start
)

if %SILENT_MODE% equ 0 pause
