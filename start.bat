@echo off
setlocal
title MixTaper Launcher
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or is not available on PATH.
  echo Install Node.js, then run this file again.
  pause
  exit /b 1
)

if not exist "node_modules\react-scripts\package.json" (
  echo Installing project dependencies...
  call npm install
  if errorlevel 1 goto :failed
)

if not exist ".tools\spotdl.exe" (
  echo Installing spotDL, FFmpeg, and Deno...
  call npm run setup:spotdl
  if errorlevel 1 goto :failed
)

if not exist "%USERPROFILE%\.spotdl\ffmpeg.exe" (
  echo Installing FFmpeg for uninterrupted phone playback...
  call ".tools\spotdl.exe" --download-ffmpeg
  if errorlevel 1 goto :failed
)

powershell -NoProfile -Command "$client = New-Object Net.Sockets.TcpClient; try { $task = $client.ConnectAsync('127.0.0.1', 3000); if ($task.Wait(1500) -and $client.Connected) { exit 0 } } catch {} finally { $client.Dispose() }; exit 1" >nul 2>&1
if not errorlevel 1 (
  echo MixTaper is already running.
  start "" "http://localhost:3000/"
  exit /b 0
)

echo Starting MixTaper...
start "MixTaper Server" cmd /k "set BROWSER=none&&set HOST=0.0.0.0&&npm start"

echo Waiting for the app to become ready...
powershell -NoProfile -Command "$deadline = (Get-Date).AddSeconds(90); while ((Get-Date) -lt $deadline) { $client = New-Object Net.Sockets.TcpClient; try { $task = $client.ConnectAsync('127.0.0.1', 3000); if ($task.Wait(1500) -and $client.Connected) { exit 0 } } catch {} finally { $client.Dispose() }; Start-Sleep -Seconds 1 }; exit 1"
if errorlevel 1 (
  echo [WARNING] MixTaper did not become ready within 90 seconds.
  echo Check the MixTaper Server window for details.
  pause
  exit /b 1
)

echo MixTaper is ready at http://localhost:3000/
start "" "http://localhost:3000/"
exit /b 0

:failed
echo.
echo [ERROR] MixTaper setup failed. Review the messages above.
pause
exit /b 1
