@echo off
chcp 65001 >nul

set "ROOT_DIR=%~dp0.."
for %%I in ("%ROOT_DIR%") do set "ROOT_DIR=%%~fI"

set "PORTABLE_DIR=%ROOT_DIR%\runtime"
set "NODE_VERSION=v22.14.0"
set "NODE_ZIP_URL=https://nodejs.org/dist/%NODE_VERSION%/node-%NODE_VERSION%-win-x64.zip"

REM 1. Сначала проверяем встроенный портативный движок в папке runtime\node.exe
if exist "%PORTABLE_DIR%\node.exe" (
  set "NODE_EXE=%PORTABLE_DIR%\node.exe"
  set "PATH=%PORTABLE_DIR%;%PATH%"
  goto :CHECK_DEPS
)

REM 2. Если нет портативного — проверяем установленный в системе Node.js
where node >nul 2>nul
if %errorlevel% equ 0 (
  set "NODE_EXE=node"
  goto :CHECK_DEPS
)

REM 3. Ничего не установлено — автоматически скачиваем портативный движок прямо в папку runtime\
echo ====================================================================
echo   [Авто-подготовка] Node.js не требуется устанавливать вручную!
echo   Скачиваю портативный движок (%NODE_VERSION%) прямо внутрь папки...
echo ====================================================================

if not exist "%PORTABLE_DIR%" mkdir "%PORTABLE_DIR%"

where curl.exe >nul 2>nul
if %errorlevel% equ 0 (
  curl.exe -fSL "%NODE_ZIP_URL%" -o "%PORTABLE_DIR%\node-portable.zip"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-WebRequest -Uri '%NODE_ZIP_URL%' -OutFile '%PORTABLE_DIR%\node-portable.zip'"
)

if not exist "%PORTABLE_DIR%\node-portable.zip" (
  echo [ОШИБКА] Не удалось скачать портативный движок. Проверьте подключение к интернету.
  exit /b 1
)

echo Распаковываю портативный движок...
where tar.exe >nul 2>nul
if %errorlevel% equ 0 (
  tar.exe -xf "%PORTABLE_DIR%\node-portable.zip" -C "%PORTABLE_DIR%"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -Path '%PORTABLE_DIR%\node-portable.zip' -DestinationPath '%PORTABLE_DIR%' -Force"
)

del /f /q "%PORTABLE_DIR%\node-portable.zip" >nul 2>nul

if exist "%PORTABLE_DIR%\node-%NODE_VERSION%-win-x64\node.exe" (
  xcopy /E /I /Y "%PORTABLE_DIR%\node-%NODE_VERSION%-win-x64\*" "%PORTABLE_DIR%\" >nul
  rmdir /S /Q "%PORTABLE_DIR%\node-%NODE_VERSION%-win-x64" >nul 2>nul
)

if not exist "%PORTABLE_DIR%\node.exe" (
  echo [ОШИБКА] Не удалось распаковать runtime\node.exe.
  exit /b 1
)

set "NODE_EXE=%PORTABLE_DIR%\node.exe"
set "PATH=%PORTABLE_DIR%;%PATH%"
echo [OK] Портативный движок готов!

:CHECK_DEPS
pushd "%ROOT_DIR%"
if not exist "node_modules\" (
  echo [Авто-подготовка] Устанавливаю библиотеки проекта ^(один раз^)...
  call npm install --no-audit --no-fund
  if %errorlevel% neq 0 (
    popd
    echo [ОШИБКА] Не удалось установить пакеты npm.
    exit /b 1
  )
)

if not exist "dist\index.js" (
  if exist "node_modules\.bin\tsc.cmd" (
    echo [Авто-подготовка] Собираю оптимизированный код...
    call npm run build
  )
)
popd
exit /b 0
