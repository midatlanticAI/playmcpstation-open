@echo off
title playmcp station setup
rem The same as the line on playmcpstation.pages.dev, for people who would rather double-click.
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://playmcpstation.pages.dev/install.ps1 | iex"
pause
