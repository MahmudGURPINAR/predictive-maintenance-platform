@echo off
title Kestirimci Bakim ve XAI - Baslatici
set "KOK=%~dp0"
if "%KOK:~-1%"=="\" set "KOK=%KOK:~0,-1%"

if not exist "%KOK%\.venv\Scripts\uvicorn.exe" (
    echo [HATA] .venv icinde uvicorn.exe bulunamadi!
    pause
    exit /b 1
)

if not exist "%KOK%\frontend\node_modules" (
    echo [HATA] frontend\node_modules bulunamadi!
    echo Once frontend klasorunde "npm install" calistirin.
    pause
    exit /b 1
)

echo [1/3] Backend (FastAPI + ML + Simulator) baslatiliyor...
start "PMP Backend (8000)" /D "%KOK%" cmd /k ".venv\Scripts\uvicorn.exe backend.main:app --host 127.0.0.1 --port 8000"

echo [2/3] Frontend (SCADA Arayuzu) baslatiliyor...
start "PMP Frontend (5173)" /D "%KOK%\frontend" cmd /k "npm run dev"

echo [3/3] Modellerin yuklenmesi bekleniyor...
set /a DENEME=0
:BEKLE
set /a DENEME+=1
curl.exe -s -f http://127.0.0.1:8000/health >nul 2>&1
if %errorlevel%==0 goto HAZIR
if %DENEME% GEQ 30 goto HAZIR
timeout /t 1 /nobreak >nul
goto BEKLE

:HAZIR
timeout /t 2 /nobreak >nul
echo Sistem hazir! Tarayici aciliyor: http://127.0.0.1:5173
start "" "http://127.0.0.1:5173"
echo.
echo Sistemi kapatmak icin acilan Backend ve Frontend pencerelerini kapatmaniz yeterli.
timeout /t 4 >nul
exit /b 0
