@echo off
rem Double-click this file to start CodeAtlas on Windows. All the work happens in scripts\launch.mjs.
setlocal
title CodeAtlas
set "here=%~dp0"
if "%here:~0,2%"=="\\" goto network
cd /d "%~dp0"
if not exist "scripts\launch.mjs" goto notextracted
where node >nul 2>nul
if errorlevel 1 goto nonode
node "scripts\launch.mjs"
if errorlevel 1 goto failed
goto end

:notextracted
echo.
echo CodeAtlas cannot find its own files.
echo You are probably still looking inside the ZIP file. Right-click the ZIP, choose "Extract All",
echo and then double-click start-codeatlas in the new folder.
goto failed

:network
echo.
echo This folder is on a network drive, and CodeAtlas cannot start from there.
echo Copy the CodeAtlas folder to this computer, for example to your Desktop, and start it there.
goto failed

:nonode
echo.
echo CodeAtlas needs a free program called Node.js, and it is not installed yet.
echo Get it from https://nodejs.org, install it, and then double-click this file again.
echo If you have just installed it, restart your computer first.

:failed
echo.
echo Press any key to close this window.
pause >nul
exit /b 1

:end
endlocal
