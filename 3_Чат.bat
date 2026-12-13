@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Чат с моделью
.venv\Scripts\python.exe chat.py
pause
