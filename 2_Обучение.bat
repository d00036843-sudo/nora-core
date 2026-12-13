@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Обучение QLoRA
.venv\Scripts\python.exe train.py
pause
