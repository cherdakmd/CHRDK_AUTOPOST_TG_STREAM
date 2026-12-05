@echo off
chcp 65001 >nul
title CHRDK Autopost — Удаление из OBS Studio
cd /d "%~dp0"

set "NODE_BIN=%~dp0runtime\node.exe"
if not exist "%NODE_BIN%" set "NODE_BIN=node"

"%NODE_BIN%" "%~dp0scripts\daemon-ctl.mjs" stop
"%NODE_BIN%" "%~dp0scripts\obs-installer.mjs" --uninstall
pause
