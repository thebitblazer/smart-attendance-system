@echo off
setlocal
title Smart Attendance - Stop
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop-project.ps1"
echo.
pause
endlocal
