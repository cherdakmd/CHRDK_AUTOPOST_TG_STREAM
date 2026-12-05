@echo off
chcp 65001 >nul
title CHRDK Autopost — OBS Studio Dock Server
cd /d "%~dp0"

set "NODE_BIN=%~dp0runtime\node.exe"
if not exist "%NODE_BIN%" set "NODE_BIN=node"

if exist "%~dp0dist\index.js" (
  "%NODE_BIN%" "%~dp0dist\index.js"
) else (
  call npm start
)
pause
