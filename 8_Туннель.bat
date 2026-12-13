@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Nora Core — туннель в интернет

echo.
echo ============================================================
echo   ПУБЛИЧНЫЙ ДОСТУП ЧЕРЕЗ ТУННЕЛЬ
echo ============================================================
echo.
echo  Этот файл делает сайт доступным из любой точки мира.
echo  Модель при этом остаётся на твоём компьютере.
echo.
echo  Важно: закрой окно "Nora Core — сайт" (если оно открыто),
echo  иначе порт 8080 будет занят.
echo.
pause

netstat -ano | findstr ":8080" | findstr "LISTENING" >nul
if not errorlevel 1 (
  echo.
  echo  [!] Порт 8080 уже занят. Закрой окно сайта и запусти снова.
  echo.
  pause
  exit /b 1
)

if not exist tools mkdir tools
if not exist tools\cloudflared.exe (
  echo.
  echo  Скачиваю cloudflared (один раз, ~35 МБ)...
  powershell -NoProfile -Command "Invoke-WebRequest -Uri 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile 'tools\cloudflared.exe'"
)
if not exist tools\cloudflared.exe (
  echo.
  echo  [!] Не удалось скачать cloudflared. Проверь интернет.
  pause
  exit /b 1
)

if not exist site\token.txt (
  for /f "delims=" %%i in ('powershell -NoProfile -Command "[guid]::NewGuid().ToString('N')"') do set "TOK=%%i"
  > site\token.txt echo %TOK%
)
set /p TOK=<site\token.txt

echo.
echo  Запускаю сайт с защитой токеном...
start "Nora Core — сайт" cmd /c "set NORA_TOKEN=%TOK%&& .venv\Scripts\python.exe site\server.py"
timeout /t 5 >nul

echo.
echo ------------------------------------------------------------
echo  Ниже появится строка вида:
echo      https://что-то-случайное.trycloudflare.com
echo  Это и есть адрес для Vercel. Скопируй его.
echo ------------------------------------------------------------
echo.

tools\cloudflared.exe tunnel --url http://localhost:8080

echo.
echo  Туннель остановлен. Сайт остался работать на этом компьютере.
pause
