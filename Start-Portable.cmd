@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 24 or later, then run this file again.
  pause
  exit /b 1
)
node -e "if(Number(process.versions.node.split('.')[0])<24)process.exit(1)"
if errorlevel 1 (
  echo This project requires Node.js 24 or later.
  pause
  exit /b 1
)
if not exist node_modules\vite\package.json (
  echo Installing locked project dependencies...
  call npm ci
  if errorlevel 1 goto failed
)
call npm run portable:build
if errorlevel 1 goto failed
echo.
echo Open http://127.0.0.1:8790 in two separate tabs.
echo Ctrl+C saves progress and stops the local demo.
call npm run portable:demo
if errorlevel 1 goto failed
exit /b 0
:failed
echo Something failed. See the error above.
pause
exit /b 1
