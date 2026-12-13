@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Compilar Yuyelight Launcher (.EXE)
cd /d "%~dp0"
set "RUNTIME_DIR=%~dp0.runtime"
set "NODE_VER=v22.14.0"
set "NODE_DIR=%RUNTIME_DIR%\node-%NODE_VER%-win-x64"
set "NODE_ZIP=%RUNTIME_DIR%\node.zip"
set "NODE_URL=https://nodejs.org/dist/%NODE_VER%/node-%NODE_VER%-win-x64.zip"
set "NPM_CMD=npm"

if exist "%NODE_DIR%\node.exe" (
  set "PATH=%NODE_DIR%;%PATH%"
  set "NPM_CMD=%NODE_DIR%\npm.cmd"
  goto :NODE_READY
)

where node >nul 2>&1
if not errorlevel 1 goto :NODE_READY

echo ====================================================================
echo   Preparando motor portatil de Yuyelight Launcher (solo 1a vez)...
echo   No necesitas instalar Node.js ni programas adicionales.
echo ====================================================================
if not exist "%RUNTIME_DIR%" mkdir "%RUNTIME_DIR%"

echo [1/3] Descargando motor portatil ligero (~28 MB)...
where curl.exe >nul 2>&1
if not errorlevel 1 (
  curl.exe -L --fail --progress-bar -o "%NODE_ZIP%" "%NODE_URL%"
) else (
  powershell -NoProfile -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri '%NODE_URL%' -OutFile '%NODE_ZIP%'"
)
if not exist "%NODE_ZIP%" (
  echo Error: No se pudo descargar el motor portatil. Comprueba tu conexion a internet.
  pause
  exit /b 1
)

echo [2/3] Extrayendo motor portatil...
where tar.exe >nul 2>&1
if not errorlevel 1 (
  tar.exe -xf "%NODE_ZIP%" -C "%RUNTIME_DIR%"
) else (
  powershell -NoProfile -Command "Expand-Archive -Force -Path '%NODE_ZIP%' -DestinationPath '%RUNTIME_DIR%'"
)
del /q "%NODE_ZIP%" >nul 2>&1

if not exist "%NODE_DIR%\node.exe" (
  echo Error: No se pudo extraer el motor portatil en "%RUNTIME_DIR%".
  pause
  exit /b 1
)
set "PATH=%NODE_DIR%;%PATH%"
set "NPM_CMD=%NODE_DIR%\npm.cmd"

:NODE_READY
echo [1/2] Preparando dependencias de Electron y Electron Builder...
call "%NPM_CMD%" install --no-audit --no-fund
if errorlevel 1 (
  echo Error preparando dependencias.
  pause
  exit /b 1
)
echo [2/2] Compilando instalador NSIS y ejecutable portable (.exe x64)...
call "%NPM_CMD%" run build:exe
if errorlevel 1 (
  echo Error compilando el ejecutable .exe.
  pause
  exit /b 1
)
echo.
echo Listo. Busca tu instalador y portable .EXE dentro de la carpeta "dist".
if exist "dist" explorer "dist"
pause