@echo off
cd /d "%~dp0"
set OLLAMA_MODEL=gemma2:2b
set MAX_AI_REWRITES_PER_RUN=8
set AUTO_GIT_PUSH=true
node scraper.js
pause
