@echo off
setlocal
cd /d "%~dp0"
title Jupiter 3D - Storm Observer

rem Opens the self-contained single-file build (no Python / no server / no network).
rem The planet body does NOT auto-rotate: you turn it yourself.
rem Only the cloud bands slide and the Great Red Spot spins.

set "TARGET=%~dp0jupiter-standalone.html"
if not exist "%TARGET%" (
  echo [ERROR] jupiter-standalone.html not found next to this script.
  echo Run:  python tools\build_jupiter_standalone.py
  pause
  exit /b 1
)

echo Opening Jupiter storm observer ...
start "" "%TARGET%"
echo.
echo How to use:
echo   - The planet body stays still. Turn it with the "manual angle" slider,
echo     the West/East buttons (hold to keep turning), or the Left/Right arrow keys.
echo   - "Face GRS" turns the planet so the Great Red Spot faces the camera.
echo   - Cloud bands and the Great Red Spot keep flowing on their own.
echo.
timeout /t 4 >nul
endlocal
