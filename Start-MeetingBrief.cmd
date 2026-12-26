@echo off
setlocal
cd /d "%~dp0" || exit /b 1
where npm.cmd >nul 2>nul || goto missing
if not exist "node_modules\.bin\next.cmd" (
  call npm.cmd ci
  if errorlevel 1 goto failed
)
if not exist ".env.local" (
  copy /-Y ".env.example" ".env.local" >nul
  if errorlevel 1 goto failed
  echo Paste your key after OPENROUTER_API_KEY= in Notepad. Save the file, then return here.
  start "" notepad.exe "%CD%\.env.local"
  pause
)
echo Open http://localhost:3000 in your browser when ready.
call npm.cmd run dev -- --hostname 127.0.0.1
if errorlevel 1 goto failed
exit /b 0
:missing
echo Please install Node.js 24 and npm first.
:failed
pause
exit /b 1
