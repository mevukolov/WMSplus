@echo off
setlocal
pushd "%~dp0"
runtime\python.exe -X utf8 -B reports.py
if errorlevel 1 pause
popd
