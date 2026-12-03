@echo off
cd /d "%~dp0"
docker compose stop
echo  PLS Smart Commercial Control stopped. Your data is kept. Start again with START-WINDOWS.bat
pause
