@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
title DURNITI panel - restore the original game app
set "HERE=%~dp0"
set "GAMEEXE="
if not "%~1"=="" set "GAMEEXE=%~1"
if defined GAMEEXE goto fromexe

for %%P in (
  "%LOCALAPPDATA%\Programs\call-of-durniti\Call of Durniti.exe"
  "%LOCALAPPDATA%\Programs\Call of Durniti\Call of Durniti.exe"
  "%LOCALAPPDATA%\call-of-durniti\Call of Durniti.exe"
  "%PROGRAMFILES%\Call of Durniti\Call of Durniti.exe"
  "%PROGRAMFILES(X86)%\Call of Durniti\Call of Durniti.exe"
) do if exist %%P set "GAMEEXE=%%~P"

if not defined GAMEEXE (
  echo  গেমের exe পাওয়া যায়নি - exe টা এই ফাইলের উপর ড্র্যাগ করো।
  pause
  exit /b 1
)

:fromexe
for %%F in ("%GAMEEXE%") do set "RES=%%~dpFresources"
if not exist "%RES%\app.asar.orig" (
  echo  ব্যাকআপ পাওয়া যায়নি - কিছু বদলানো হলো না।
  pause
  exit /b 1
)
copy /y "%RES%\app.asar.orig" "%RES%\app.asar" >nul
del /q "%RES%\durniti-panel.js" 2>nul
echo  [OK] গেমটা আগের অবস্থায় ফিরে গেছে।
pause
