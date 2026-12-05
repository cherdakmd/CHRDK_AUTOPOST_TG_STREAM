@echo off
chcp 65001 >nul
title CHRDK Autopost — Настройка OBS Studio в 1 клик
cd /d "%~dp0"

set "NODE_BIN=%~dp0runtime\node.exe"
if not exist "%NODE_BIN%" set "NODE_BIN=node"

"%NODE_BIN%" "%~dp0scripts\obs-installer.mjs" --install --launch
if %errorlevel% neq 0 (
  echo.
  echo [ОШИБКА] Скачайте полную версию CHRDK_Autopost_Portable_Win64.zip из раздела Releases на GitHub.
  pause
  exit /b 1
)

explorer "http://localhost:3737/?welcome=1"
pause
