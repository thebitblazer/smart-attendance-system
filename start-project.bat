@echo off
setlocal
title Smart Attendance - Start
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-project.ps1"
if errorlevel 1 (
  echo.
  pause
)
endlocal
