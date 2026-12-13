@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Дообучение Норы на твоих диалогах

set "OLLAMA=ollama"
if not exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" goto :skip_path
where ollama >nul 2>nul
if errorlevel 1 set "OLLAMA=%LOCALAPPDATA%\Programs\Ollama\ollama.exe"
:skip_path

echo.
echo ============================================================
echo   ДООБУЧЕНИЕ НОРЫ
echo ============================================================
echo.
echo  1) Пересоберу датасет из всех data\*.jsonl
echo     (включая то, что сайт собрал из ваших диалогов)
echo  2) Обучу модель заново - около 6-10 минут на RTX 4060
echo  3) Соберу GGUF и обновлю модель nora в Ollama
echo.
echo  Во время обучения компьютер будет занят.
echo  Не закрывай это окно.
echo.
pause

if not exist "data\train_from_chat.jsonl" (
  echo.
  echo  [!] Файла data\train_from_chat.jsonl пока нет.
  echo      Это нормально: сначала поговори с Норой на сайте,
  echo      нажми "Дообучение" -^> "Подготовить датасет",
  echo      и запусти этот файл снова.
  echo.
  echo      Обучу только на старых данных, без диалогов с сайта.
  echo.
  timeout /t 4 >nul
)

echo.
echo [1/3] Обучение...
.venv\Scripts\python.exe train.py
if errorlevel 1 goto :fail

echo.
echo [2/3] Сборка GGUF...
.venv\Scripts\python.exe export_gguf.py
if not exist "gguf\Modelfile" goto :fail

echo.
echo [3/3] Обновляю модель nora в Ollama...
pushd gguf
"%OLLAMA%" create nora -f Modelfile
popd
if errorlevel 1 goto :fail

echo.
echo ============================================================
echo   ГОТОВО. Модель nora обновлена.
echo   Запуск:  ollama run nora
echo   Сайт:    5_Сайт.bat
echo ============================================================
pause
exit /b 0

:fail
echo.
echo [!] Что-то пошло не так. Прокрути окно вверх и посмотри ошибку.
echo     Частые причины: мало памяти (закрой браузер и игры),
echo     или Ollama не запущен.
pause
exit /b 1
