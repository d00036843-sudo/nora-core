@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Nora Core - обновить GitHub

echo.
echo ============================================================
echo   ОБНОВЛЕНИЕ РЕПОЗИТОРИЯ НА GITHUB
echo ============================================================
echo.

git rev-parse --is-inside-work-tree >nul 2>nul
if errorlevel 1 (
  echo [!] Здесь нет git-репозитория.
  echo     Сначала попроси агента опубликовать проект.
  pause
  exit /b 1
)

git add -A
git diff --cached --quiet
if not errorlevel 1 (
  echo Изменений нет - отправлять нечего.
  pause
  exit /b 0
)

git commit -m "обновление сайта и настроек"
if errorlevel 1 goto :fail

echo.
echo Отправляю на GitHub...
git push
if errorlevel 1 goto :fail

echo.
echo ============================================================
echo   ГОТОВО. Изменения в приватном репозитории.
echo ============================================================
pause
exit /b 0

:fail
echo.
echo [!] Не получилось. Проверь интернет и вход в GitHub (gh auth status).
echo.
pause
exit /b 1
