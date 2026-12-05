@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Starting PoseWear Studio (TokenDance Edition)...
start "" "http://127.0.0.1:8787/#studio"
node server.mjs
pause
