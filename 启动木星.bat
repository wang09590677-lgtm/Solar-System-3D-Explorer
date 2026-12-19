@echo off
setlocal
cd /d "%~dp0"
title Jupiter 3D - Launcher

set "PORT=8792"
set "URL=http://127.0.0.1:%PORT%/jupiter.html"

rem ---- 1. Locate Python 3 ----
rem     Avoid reading a %VAR% inside a parenthesized block: cmd expands
rem     all %VAR% before the block runs, which silently gives stale values.
set "PYEXE="
set "PYARG="

where py >nul 2>&1
if errorlevel 1 goto :TRY_PYTHON
set "PYEXE=py"
set "PYARG=-3"
goto :PY_OK

:TRY_PYTHON
where python >nul 2>&1
if errorlevel 1 goto :TRY_PYTHON3
set "PYEXE=python"
set "PYARG="
goto :PY_OK

:TRY_PYTHON3
where python3 >nul 2>&1
if errorlevel 1 goto :NO_PYTHON
set "PYEXE=python3"
set "PYARG="
goto :PY_OK

:NO_PYTHON
echo [ERROR] Python 3 was not found on PATH.
echo Please install Python 3, then run this file again.
echo.
echo TIP: jupiter-standalone.html needs no Python at all - just double-click it.
pause
exit /b 1

:PY_OK
echo Python: %PYEXE% %PYARG%

rem ---- 2. Start the local server if it is not already listening ----
netstat -ano | findstr ":%PORT%" | findstr "LISTENING" >nul
if not errorlevel 1 goto :SERVER_READY

echo Starting local server on port %PORT% ...
start "Jupiter-Server" /min cmd /c ""%PYEXE%" %PYARG% server.py %PORT%"

set /a TRIES=0
:WAIT_SERVER
timeout /t 1 /nobreak >nul
set /a TRIES+=1
netstat -ano | findstr ":%PORT%" | findstr "LISTENING" >nul
if not errorlevel 1 goto :SERVER_READY
if %TRIES% LSS 30 goto :WAIT_SERVER
echo [ERROR] Server did not start within 30 seconds.
pause
exit /b 1

:SERVER_READY
rem ---- 3. Open the browser ----
echo Opening %URL%
start "" "%URL%"
echo.
echo Done. Close the "Jupiter-Server" window to stop the server.
timeout /t 4 >nul
endlocal
