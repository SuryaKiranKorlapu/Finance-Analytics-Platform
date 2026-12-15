@echo off
setlocal
cd /d "%~dp0backend"
if not exist .venv\Scripts\python.exe py -m venv .venv
if not exist .env copy .env.example .env >nul
.venv\Scripts\python.exe -m pip install --upgrade pip
if errorlevel 1 goto error
.venv\Scripts\python.exe -m pip install -r requirements.txt
if errorlevel 1 goto error
echo.
echo Finance Analytics API will run at http://127.0.0.1:8000/
echo Stop the server with Ctrl+C.
.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
goto end
:error
echo Setup failed. Check the Python installation and network connection.
pause
:end
endlocal
