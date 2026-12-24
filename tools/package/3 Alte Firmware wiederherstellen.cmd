@echo off
chcp 65001 >nul
title NEXUS
if not exist "%~dp0runtime\python.exe" (
  echo Bitte zuerst die ZIP-Datei komplett entpacken: Rechtsklick, "Alle extrahieren".
  pause
  exit /b 1
)
"%~dp0runtime\python.exe" -I "%~dp0app\nexus_tool.py" wiederherstellen
if not defined NEXUS_TEST pause
