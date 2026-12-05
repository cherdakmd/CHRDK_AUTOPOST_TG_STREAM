@echo off
chcp 65001 >nul
title CHRDK Autopost — Удаление интеграции из OBS Studio
cd /d "%~dp0"

call "%~dp0stop-windows.bat" --silent

call "%~dp0scripts\ensure-runtime.bat"
if %errorlevel% neq 0 (
  pause
  exit /b 1
)

"%NODE_EXE%" "%~dp0scripts\obs-installer.mjs" --uninstall
pause
