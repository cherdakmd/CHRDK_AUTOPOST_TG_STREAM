@echo off
chcp 65001 >nul
set SILENT_MODE=0
if "%~1"=="--silent" set SILENT_MODE=1

if %SILENT_MODE% equ 0 echo Останавливаю сервер CHRDK Autopost (порт 3737)...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":3737 " ^| findstr "LISTENING"') do (
  taskkill /F /T /PID %%a >nul 2>nul
  if %SILENT_MODE% equ 0 echo Процесс PID %%a остановлен.
)
if %SILENT_MODE% equ 0 timeout /t 2 >nul
