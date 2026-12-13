@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Nora Core — сайт
.venv\Scripts\python.exe site\server.py
pause
