@echo off
chcp 932 >nul
cd /d "%~dp0"
echo ===== 1. GitHubから最新を取ってくる (git pull) =====
git pull
if errorlevel 1 goto err
echo.
echo ===== 2. 直したファイルをまとめる (git add) =====
git add .
git diff --cached --quiet
if not errorlevel 1 (
  echo 新しく直したファイルはありません。
  goto push
)
echo.
set "MSG="
set /p MSG=何を直したか入れて Enter（何も入れなければ「更新」）: 
if "%MSG%"=="" set "MSG=更新"
git commit -m "%MSG%"
if errorlevel 1 goto err
:push
echo.
echo ===== 3. GitHubへ送る (git push) =====
git push
if errorlevel 1 goto err
echo.
echo ===== 終わりました（Push できました）=====
goto end
:err
echo.
echo ***** うまくいきませんでした。この画面をClaudeに見せてください *****
:end
echo.
pause
