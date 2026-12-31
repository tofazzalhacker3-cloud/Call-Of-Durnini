@echo off
title DURNITI panel - restore
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0restore-panel.ps1" %*
echo.
pause
