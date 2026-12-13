#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Falta Node.js. Descárgalo e instálalo desde https://nodejs.org y vuelve a abrir este archivo."
  read -p "Pulsa Enter para cerrar"
  exit 1
fi
if [ ! -d node_modules ]; then
  echo "Instalando la aplicación por primera vez. Espera un momento..."
  npm install
fi
(sleep 2 && open http://localhost:3000) &
echo "CaptaClientes está funcionando. No cierres esta ventana mientras la uses."
node server/index.js
