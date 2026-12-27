@echo off
rem Scores records whose prices are out. Schedule it yourself; see the README.
cd /d "%~dp0.."
if not exist live\logs mkdir live\logs
set PYTHONUTF8=1
echo ==== %date% %time% >> live\logs\score.log
.venv\Scripts\python.exe -m gridtrader.live score >> live\logs\score.log 2>&1
exit /b %errorlevel%
