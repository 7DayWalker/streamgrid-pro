@echo off
setlocal
pushd "%~dp0\..\.."
where node >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 20 or newer, then open this file again.
  pause
  exit /b 1
)
if not exist "node_modules\express" (
  echo Installing the existing StreamGrid dependencies...
  call npm.cmd ci
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
set "HOST=127.0.0.1"
set "PORT=3000"
set "STREAMGRID_ROUTED_MODE=demo"
echo Local demo only - no VPN or public IPs.
echo When the server is listening, open http://127.0.0.1:3000/wall/#routed in Chrome or Edge.
echo Leave this window open while you test. Press Ctrl+C here when done.
node server.js
if errorlevel 1 pause
popd