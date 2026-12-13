@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Nora Core — выкладка на Vercel

echo.
echo ============================================================
echo   ВЫКЛАДКА САЙТА НА VERCEL
echo ============================================================
echo.
echo  Что нужно заранее:
echo    1. Бесплатный аккаунт на vercel.com
echo    2. Запущенный 8_Туннель.bat и его адрес https://....trycloudflare.com
echo.
echo  Модель на Vercel НЕ загружается - она остаётся у тебя дома.
echo  Vercel только раздаёт сайт и прячет адрес туннеля.
echo.

if not exist site\token.txt (
  echo  [!] Нет файла site\token.txt.
  echo      Сначала запусти 8_Туннель.bat - он его создаст.
  pause
  exit /b 1
)

set /p TOK=<site\token.txt
set "UPSTREAM="
set /p UPSTREAM=Вставь адрес туннеля и нажми Enter:
if "%UPSTREAM%"=="" (
  echo  [!] Адрес пустой.
  pause
  exit /b 1
)

cd site

echo.
echo  Вход в Vercel (откроется браузер)...
call npx --yes vercel@latest login
if errorlevel 1 goto :fail

echo.
echo  Прописываю адрес туннеля в настройках проекта...
echo %UPSTREAM%| call npx --yes vercel@latest env add NORA_UPSTREAM production
echo %TOK%| call npx --yes vercel@latest env add NORA_TOKEN production

echo.
echo  Публикую сайт...
call npx --yes vercel@latest deploy --prod
if errorlevel 1 goto :fail

echo.
echo ============================================================
echo   ГОТОВО. Ссылка на твой сайт - выше, вида
echo   https://nora-xxxx.vercel.app
echo.
echo   Пока 8_Туннель.bat открыт - сайт работает у всех.
echo   Закрыл туннель - сайт открывается, но чат не отвечает.
echo ============================================================
pause
exit /b 0

:fail
echo.
echo  [!] Не получилось. Смотри текст ошибки выше.
pause
exit /b 1
