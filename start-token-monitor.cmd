@echo off
title Token Monitor
cd /d "%~dp0"
python token_monitor.py %*
if errorlevel 1 pause
