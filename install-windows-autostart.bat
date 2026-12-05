@echo off
chcp 65001 >nul
title CHRDK Autopost — Настройка автозапуска с Windows
cd /d "%~dp0"

set "STARTUP_DIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "VBS_TARGET=%~dp0start-windows-hidden.vbs"
set "SHORTCUT_PATH=%STARTUP_DIR%\CHRDK_Autopost_Server.lnk"

echo ========================================================
echo   CHRDK Autopost — Автозапуск в фоне вместе с Windows
echo ========================================================
echo.
if exist "%SHORTCUT_PATH%" (
  echo Статус сейчас: [ВКЛЮЧЕН]
  echo.
  set /p CHOICE="Удалить из автозагрузки Windows? (Y/N): "
  if /i "%CHOICE%"=="Y" (
    del /f /q "%SHORTCUT_PATH%"
    echo [OK] Автозагрузка с Windows отключена.
  )
  pause
  exit /b 0
)

echo Этот скрипт создаст ярлык тихого запуска в папке автозагрузки Windows
echo и сразу установит зависимости npm (если они ещё не установлены).
echo.
if not exist "node_modules\" (
  echo Устанавливаю пакеты npm...
  call npm install
)

powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut('%SHORTCUT_PATH%'); $s.TargetPath = 'wscript.exe'; $s.Arguments = '\"%VBS_TARGET%\"'; $s.WorkingDirectory = '%~dp0'; $s.Description = 'CHRDK Autopost OBS Dock Server'; $s.Save()"

if exist "%SHORTCUT_PATH%" (
  echo [OK] Готово! Теперь сервер будет тихо стартовать вместе с Windows.
  wscript.exe "%VBS_TARGET%"
  echo [OK] Сервер также запущен прямо сейчас (http://localhost:3737).
) else (
  echo [ОШИБКА] Не удалось создать ярлык автозагрузки.
)
pause
