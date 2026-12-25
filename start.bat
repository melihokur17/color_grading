@echo off
rem Starts the app and opens it in the browser. The first time it installs what it needs into this folder.
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONUTF8=1
set UV_TORCH_BACKEND=cpu
fc /b requirements.txt .venv\installed >nul 2>nul
if errorlevel 1 call :setup
if errorlevel 1 goto failed
.venv\Scripts\python.exe app\server.py --open
if not defined CI pause
exit /b

:setup
echo Installing. The first time can take a few minutes.
set "UV=uv"
where uv >nul 2>nul && goto haveuv
set "UV=%CD%\.uv\uv.exe"
if exist "%UV%" goto haveuv
set "UV_UNMANAGED_INSTALL=%CD%\.uv"
powershell -NoProfile -ExecutionPolicy ByPass -Command "irm https://astral.sh/uv/install.ps1 | iex"
if errorlevel 1 exit /b 1
:haveuv
if exist .venv\Scripts\python.exe goto packages
"%UV%" venv --python 3.12 .venv
if errorlevel 1 exit /b 1
:packages
"%UV%" pip install --python .venv\Scripts\python.exe -r requirements.txt
if errorlevel 1 exit /b 1
copy /y requirements.txt .venv\installed >nul
exit /b 0

:failed
echo The installation failed. Check your internet connection and try again.
if not defined CI pause
exit /b 1
