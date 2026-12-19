@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================================
echo   Kaggle 生图系统（独立）- http://127.0.0.1:8801/
echo   端口 8801，与原有 8799 监控台互不干扰
echo ============================================================
echo.
set PY=C:\Users\Administrator\.workbuddy\binaries\python\versions\3.13.12\python.exe
start "" http://127.0.0.1:8801/
"%PY%" server.py
pause
