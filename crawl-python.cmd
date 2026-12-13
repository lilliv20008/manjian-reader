@echo off
setlocal
cd /d "%~dp0"
set "PY_RUN="
if exist ".venv\Scripts\python.exe" set "PY_RUN=%CD%\.venv\Scripts\python.exe"
if not defined PY_RUN if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe" set "PY_RUN=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"
if not defined PY_RUN for /f "delims=" %%P in ('where python 2^>nul') do if not defined PY_RUN set "PY_RUN=%%P"
if not defined PY_RUN (
 echo Python 3.11+ is required. Install Python and retry.
 pause
 exit /b 1
)
"%PY_RUN%" -c "import sys; sys.path.insert(0, '.python-deps'); import lxml, PIL, playwright" >nul 2>&1
if errorlevel 1 (
 "%PY_RUN%" -m pip install --target .python-deps -r requirements-crawler.txt
 if errorlevel 1 exit /b 1
)
set "COMIC_OUTPUT=%CD%\downloads"
if exist D:\ set "COMIC_OUTPUT=D:/manjian-resources"
"%PY_RUN%" scripts\tencent_crawler.py --output "%COMIC_OUTPUT%" %*
set "CRAWL_EXIT=%ERRORLEVEL%"
echo.
echo Crawler finished. Exit code: %CRAWL_EXIT%
if not defined MANJIAN_NO_PAUSE pause
exit /b %CRAWL_EXIT%
