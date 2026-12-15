@echo off
setlocal
cd /d "%~dp0backend"
if not exist .venv\Scripts\python.exe py -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
if errorlevel 1 goto error
.venv\Scripts\python.exe -m pytest -q test_api.py
if errorlevel 1 goto error
.venv\Scripts\python.exe -m py_compile main.py test_api.py
if errorlevel 1 goto error
cd /d "%~dp0"
node tests\smoke.js
if errorlevel 1 goto error
node tests\workflow-ui-smoke.js
if errorlevel 1 goto error
node --check Frontend\assets\js\collaboration.js
if errorlevel 1 goto error
node --check Frontend\assets\js\app.js
if errorlevel 1 goto error
node --check Frontend\assets\js\access.js
if errorlevel 1 goto error
echo All configured regression tests passed.
pause
goto end
:error
echo One or more checks failed. Review the output above.
pause
:end
endlocal
