@echo off
title FrameForge Studio
cd /d "%~dp0"
echo.
echo   FrameForge Studio
echo   ------------------
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup_windows.ps1"
if errorlevel 1 goto fail
set "FFMPEG=%~dp0runtime\ffmpeg\ffmpeg.exe"
"%~dp0runtime\python\python.exe" "%~dp0server.py" --app
echo.
echo   FrameForge has stopped.
pause
exit /b

:fail
echo.
echo   Setup did not finish. Fix the problem above, then double-click start_windows.bat again.
pause
