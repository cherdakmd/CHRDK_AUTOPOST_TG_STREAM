@echo off
chcp 65001 >nul
title CHRDK Autopost — Установка в OBS Studio в 1 клик
cd /d "%~dp0"

call "%~dp0scripts\ensure-runtime.bat"
if %errorlevel% neq 0 (
  pause
  exit /b 1
)

"%NODE_EXE%" "%~dp0scripts\obs-installer.mjs" --install
if %errorlevel% neq 0 (
  pause
  exit /b 1
)

echo Запускаю фоновый сервер и открываю мастер подключения Telegram...
wscript.exe "%~dp0start-windows-hidden.vbs"
timeout /t 2 /nobreak >nul
start "" "http://localhost:3737/?welcome=1"

echo.
echo [ГОТОВО] В браузере открылась панель настройки Telegram.
echo          После ввода токена бота просто открывайте OBS Studio — панель уже внутри!
echo.
pause
