#!/usr/bin/env bash
# Starts a tiny local web server and opens StayRadar in your browser.
cd "$(dirname "$0")"
PORT=8080
URL="http://localhost:$PORT"
echo "StayRadar running at $URL   (Ctrl+C to stop)"
( sleep 1; (command -v open >/dev/null && open "$URL") || (command -v xdg-open >/dev/null && xdg-open "$URL") ) >/dev/null 2>&1 &
if command -v python3 >/dev/null; then exec python3 -m http.server $PORT
elif command -v python >/dev/null; then exec python -m http.server $PORT
elif command -v npx >/dev/null; then exec npx --yes http-server -p $PORT
else echo "Please install Python 3 or Node.js, or just double-click index.html"; fi
