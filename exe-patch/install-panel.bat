@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
title DURNITI panel - install into the game app
set "HERE=%~dp0"

rem the game folder: drop "Call of Durniti.exe" onto this file to point at it
set "GAMEEXE="
if not "%~1"=="" set "GAMEEXE=%~1"
if defined GAMEEXE goto fromexe

for %%P in (
  "%LOCALAPPDATA%\Programs\call-of-durniti\Call of Durniti.exe"
  "%LOCALAPPDATA%\Programs\Call of Durniti\Call of Durniti.exe"
  "%LOCALAPPDATA%\call-of-durniti\Call of Durniti.exe"
  "%PROGRAMFILES%\Call of Durniti\Call of Durniti.exe"
  "%PROGRAMFILES(X86)%\Call of Durniti\Call of Durniti.exe"
  "%USERPROFILE%\Desktop\Call of Durniti\Call of Durniti.exe"
) do if exist %%P set "GAMEEXE=%%~P"

if not defined GAMEEXE (
  echo.
  echo  গেমটা কোথায় ইনস্টল আছে খুঁজে পাইনি।
  echo  "Call of Durniti.exe" ফাইলটা এই install-panel.bat এর উপর ড্র্যাগ করে ছেড়ে দাও।
  echo.
  pause
  exit /b 1
)

:fromexe
for %%F in ("%GAMEEXE%") do set "GAMEDIR=%%~dpF"
set "RES=%GAMEDIR%resources"
if not exist "%RES%\app.asar" (
  echo  %RES%\app.asar পাওয়া যায়নি - গেমটা আগে একবার চালাও, তারপর আবার।
  pause
  exit /b 1
)

echo  গেম ফোল্ডার: %GAMEDIR%
if not exist "%RES%\app.asar.orig" copy /y "%RES%\app.asar" "%RES%\app.asar.orig" >nul
copy /y "%HERE%app.asar" "%RES%\app.asar" >nul
if errorlevel 1 (
  echo  কপি হলো না। গেমটা বন্ধ করে আবার চালাও।
  pause
  exit /b 1
)
copy /y "%HERE%durniti-panel.js" "%RES%\durniti-panel.js" >nul

echo.
echo  [OK] প্যানেল বসে গেছে। এখন "Call of Durniti" চালাও।
echo       ভবিষ্যতে প্যানেল আপডেট = শুধু resources\durniti-panel.js বদলে দাও।
echo       আগের অবস্থায় ফিরতে: restore-panel.bat
echo.
pause
