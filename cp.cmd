@echo off
setlocal

REM Usage: cp <source> <destination>
set "SRC=%~1"
set "DST=%~2"

if "%SRC%"=="" exit /b 1
if "%DST%"=="" exit /b 1

REM Ensure destination folder exists
for %%F in ("%DST%") do (
  if not exist "%%~dpF" mkdir "%%~dpF" >nul 2>nul
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "Copy-Item -Force -LiteralPath '%SRC%' -Destination '%DST%'"

exit /b %ERRORLEVEL%
