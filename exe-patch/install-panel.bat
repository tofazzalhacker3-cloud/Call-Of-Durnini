@echo off
title DURNITI panel installer
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-panel.ps1" %*
echo.
pause
