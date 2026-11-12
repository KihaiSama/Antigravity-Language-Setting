@echo off
rem Deep compatibility: Antigravity 2.31.2, Windows x64, Electron 44.9.1, CL 1019359392
rem Other builds use compatibility mode and may show incomplete translations or errors.
setlocal
chcp 65001 >nul
set "AGY_LANGUAGE_NODE=node.exe"
where.exe node.exe >nul 2>&1
if errorlevel 1 (
    if exist "%ProgramFiles%\nodejs\node.exe" (
        set "AGY_LANGUAGE_NODE=%ProgramFiles%\nodejs\node.exe"
    ) else (
        echo Node.js 24 or later is required.
        if "%~1"=="" pause
        exit /b 1
    )
)
"%AGY_LANGUAGE_NODE%" "%~dp0AntigravityLanguage.cjs" %*
set "AGY_LANGUAGE_EXIT=%ERRORLEVEL%"
if "%~1"=="" pause
exit /b %AGY_LANGUAGE_EXIT%
