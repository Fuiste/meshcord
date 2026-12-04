@echo off
setlocal
"%~dp0node.exe" "%~dp0meshcord.cjs" %*
exit /b %errorlevel%
