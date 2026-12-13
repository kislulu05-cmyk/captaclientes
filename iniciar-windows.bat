@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Falta Node.js. Descargalo e instalalo desde https://nodejs.org y vuelve a abrir este archivo.
  pause
  exit /b
)
if not exist node_modules (
  echo Instalando la aplicacion por primera vez. Espera un momento...
  call npm install
)
start "" http://localhost:3000
echo CaptaClientes esta funcionando. No cierres esta ventana mientras la uses.
node server/index.js
pause
