@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Проверка окружения
.venv\Scripts\python.exe check_env.py
pause
