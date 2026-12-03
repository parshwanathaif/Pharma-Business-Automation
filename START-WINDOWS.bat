@echo off
title PLS Smart Commercial Control
cd /d "%~dp0"
echo.
echo  PARSHWANATH LIFE SCIENCE - PLS Smart Commercial Control
echo  ------------------------------------------------------
docker info >nul 2>&1
if errorlevel 1 (
  echo  Docker Desktop is not running.
  echo  1. Install it once from https://www.docker.com/products/docker-desktop/
  echo  2. Open Docker Desktop and wait until it says "Engine running".
  echo  3. Double-click this file again.
  echo.
  pause
  exit /b 1
)
echo  Building and starting. The first time takes 5-10 minutes...
docker compose up -d --build
if errorlevel 1 (
  echo.
  echo  Start failed. Send the text above to support.
  pause
  exit /b 1
)
echo  Waiting for the app to answer...
set /a tries=0
:wait
set /a tries+=1
curl -fs http://localhost:3000/login >nul 2>&1 && goto ready
if %tries% GEQ 120 goto slow
timeout /t 3 /nobreak >nul
goto wait
:slow
echo  The app is taking long to start. Recent log:
docker compose logs --tail 40 app
pause
exit /b 1
:ready
echo.
type "local-data\LOGIN.txt"
echo.
echo  Opening http://localhost:3000 ...
start "" http://localhost:3000
echo  To stop the app later, double-click STOP-WINDOWS.bat
pause
