@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Экспорт в Ollama (GGUF)

set "OLLAMA=ollama"
if not exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" goto :skip_path
where ollama >nul 2>nul
if errorlevel 1 set "OLLAMA=%LOCALAPPDATA%\Programs\Ollama\ollama.exe"
:skip_path

.venv\Scripts\python.exe export_gguf.py
if not exist "gguf\Modelfile" goto :end

echo.
echo Создаю модель в Ollama...
pushd gguf
"%OLLAMA%" create nora -f Modelfile
popd
echo.
echo Готово! Запуск:  ollama run nora
:end
pause
