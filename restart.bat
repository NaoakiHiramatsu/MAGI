@echo off
rem Reload MAGI after editing magi.config.json:
rem apply config, back up, import and publish the workflow, restart n8n.
rem Usage: restart.bat [--dry-run] [--no-pause]
cd /d "%~dp0"
node scripts\restart.mjs %*
set RC=%ERRORLEVEL%
echo %* | find "--no-pause" >nul || pause
exit /b %RC%
