@echo off
title DURNITI panel verify
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0verify-panel.ps1" %*
echo.
pause
