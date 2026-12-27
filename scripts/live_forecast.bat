@echo off
rem Writes one record before the gate. Schedule it yourself; see the README.
cd /d "%~dp0.."
if not exist live\logs mkdir live\logs
set PYTHONUTF8=1
echo ==== %date% %time% >> live\logs\forecast.log
.venv\Scripts\python.exe -m gridtrader.live forecast --day auto >> live\logs\forecast.log 2>&1
exit /b %errorlevel%
