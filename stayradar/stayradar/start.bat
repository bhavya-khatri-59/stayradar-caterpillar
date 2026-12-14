@echo off
cd /d "%~dp0"
echo StayRadar running at http://localhost:8080  (close this window to stop)
where py >nul 2>nul
if %errorlevel%==0 ( start "" http://localhost:8080 & py -m http.server 8080 & goto :eof )
where python >nul 2>nul
if %errorlevel%==0 ( start "" http://localhost:8080 & python -m http.server 8080 & goto :eof )
where npx >nul 2>nul
if %errorlevel%==0 ( start "" http://localhost:8080 & npx --yes http-server -p 8080 & goto :eof )
echo Python or Node.js is needed for the local server. Or just double-click index.html.
pause
