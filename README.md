# CaptaClientes

Herramienta para encontrar negocios reales que pueden necesitar una página web, analizar su presencia online y preparar llamadas comerciales.

## Qué hace

Escribes un tipo de negocio (por ejemplo "Restaurantes"), una cantidad (por ejemplo 50) y una ubicación (por ejemplo "Marbella"), y pulsas **BUSCAR NEGOCIOS**. La aplicación busca negocios reales en Google Maps (Google Places API), visita la web de cada uno para comprobar cómo está, calcula una puntuación de oportunidad del 1 al 10 y pide a la IA (Claude, de Anthropic) una descripción breve de cada negocio. Los resultados van apareciendo según están listos, y al final se indica cuántos se han encontrado de verdad.

Cada negocio tiene un botón **PREPARAR LLAMADA** que genera un guion natural para esa llamada. Puedes guardar negocios en **Mis clientes**, cambiar su estado (pendiente de llamar, llamado, interesado, no interesado, cliente conseguido), escribir notas, marcarlos como **Favoritos** y exportarlos a CSV.

## Qué necesitas

Necesitas Node.js 20.18 o más reciente, una clave de **Google Places API (New)** y una clave de la **API de Anthropic**.

Para la clave de Google: entra en Google Cloud Console, crea un proyecto, activa la facturación, activa "Places API (New)" y crea una clave en "APIs y servicios → Credenciales". Google cobra por cada consulta según su tarifa; la aplicación tiene un límite de consultas por búsqueda que puedes cambiar en Configuración.

Para la clave de Anthropic: créala en platform.claude.com (sección API keys).

## Cómo ponerla en marcha

```bash
npm install
```

```bash
npm start
```

Después abre `http://localhost:3000` en el navegador, entra en **Configuración**, pega tus dos claves, pulsa **Guardar** y luego **Probar conexión**.

Las claves se guardan solo en el servidor, en `data/config.json` (con permisos de lectura solo para tu usuario). El navegador nunca recibe las claves completas, solo los cuatro últimos caracteres. También puedes darlas con las variables de entorno `GOOGLE_PLACES_API_KEY` y `ANTHROPIC_API_KEY`.

Por defecto el servidor solo escucha en tu ordenador (`127.0.0.1`). Si lo instalas en un servidor de internet, arráncalo con `HOST=0.0.0.0` y pon siempre una contraseña con `APP_PASSWORD=tu-contraseña`.

## Cómo consigue tantos resultados

Google devuelve como máximo 20 negocios por consulta y 60 por búsqueda. Si pides más, la aplicación divide la zona en cuadrículas y busca en cada una, y vuelve a dividir las que siguen llenas. Se quitan los duplicados y los negocios cerrados definitivamente. Si al final hay menos de los que pediste, la pantalla te dice cuántos hay y por qué (Google no tiene más, se llegó al límite de consultas o el filtro descartó algunos).

## Cómo se decide la oportunidad

Todo sale de comprobaciones reales, no de suposiciones. "No tiene página web" significa que Google Maps no tiene ninguna web registrada. Si la web enlazada es Instagram, Facebook o similar, se marca "Solo usa Instagram/Facebook". Si la web existe, se descarga y se mira si tiene la etiqueta para móviles (viewport), el año del pie de página, tecnología antigua (Flash, marcos, etiquetas `<font>`, versiones viejas de WordPress, Joomla o jQuery), si usa HTTPS, si es un dominio gratuito, cuánto texto tiene y si aparece algún sistema de reservas o citas. También se buscan el email y las redes sociales en la portada y, si hace falta, en la página de contacto o aviso legal.

Lo que no se puede comprobar aparece como **no verificado**. La IA solo recibe estos datos reales, y si son pocos lo dice en la descripción.

## Pruebas

```bash
npm test
```

Las pruebas usan un servidor local que imita a Google y unas webs de ejemplo. Sirven para comprobar la lógica sin gastar cuota; esos datos nunca aparecen en la aplicación real.

## Archivos

El servidor está en `server/` (`index.js` las rutas, `places.js` Google Places, `analyzer.js` el análisis de webs y la puntuación, `ai.js` la IA, `store.js` los clientes guardados, `config.js` las claves). La interfaz está en `public/`. Tus datos se guardan en `data/`.

## Ponerla en internet (Render)

El archivo `render.yaml` deja la app lista para Render.com. Sube esta carpeta a un repositorio de GitHub, entra en Render, elige "New → Blueprint" y selecciona el repositorio. Render te pedirá tres valores: `APP_PASSWORD` (la contraseña para entrar en la app), `GOOGLE_PLACES_API_KEY` y `ANTHROPIC_API_KEY`. Al terminar te da un enlace. Al abrirlo, el navegador pide usuario y contraseña: el usuario puede ser cualquiera y la contraseña es `APP_PASSWORD`.

En el plan gratuito de Render el servidor borra sus archivos cuando se reinicia. Por eso la app guarda también una copia de tus clientes en tu navegador y los vuelve a subir sola. Las claves, ponlas siempre en Render (no en Configuración), porque así no se pierden.
