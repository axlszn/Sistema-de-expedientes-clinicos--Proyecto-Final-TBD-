# Sistema de Gestión Clínica y Diagnóstico

Un proyecto sencillo diseñado con un único propósito: agilizar la administración de consultas médicas, el control de pacientes y el seguimiento de diagnósticos sin complicaciones innecesarias.

## Estructura del Repositorio

El sistema opera sobre un servidor en Node.js y divide sus archivos según su nivel de exposición en el entorno web:

* **Archivos de interfaz pública (Deben ir dentro de `public/`):** 
  Contienen las vistas y recursos que el navegador del usuario renderiza directamente:
  * **Vistas (`*.html`):** `index.html`, `login.html`, `registro.html`, `consulta.html`, `historial.html`, `pacientes.html`, `inventario.html`, `reportes.html`, `admin.html` y `navbar.html`.
  * **Estilos y lógica visual:** `style.css`, `inventario.js` y `navegacion.js`.

* **Archivos del servidor y configuración (Deben permanecer fuera de `public/`, en la raíz):** 
  Contienen la lógica de negocio, la conexión con la base de datos y las dependencias del sistema:
  * `server.js`: Servidor principal y rutas del backend.
  * `package.json` y `package-lock.json`: Manifiesto de dependencias y paquetes de Node.js.
  * `.env`: Variables de entorno y credenciales de conexión *(Nota: en entornos de producción este archivo debe omitirse mediante `.gitignore` por seguridad)*.
