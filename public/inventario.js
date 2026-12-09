// ==========================================
// BÚSQUEDA DE USUARIOS
// ==========================================
const entradaConsulta = document.getElementById('consulta');
const aviso = document.getElementById('aviso');
const listaResultados = document.getElementById('resultados');
let temporizadorBusqueda;

if (entradaConsulta) {
  entradaConsulta.addEventListener('input', () => {
    clearTimeout(temporizadorBusqueda);
    const texto = entradaConsulta.value.trim();

    if (!texto) {
      aviso.textContent = 'Escribe parte del nombre.';
      listaResultados.innerHTML = '';
      return;
    }

    temporizadorBusqueda = setTimeout(async () => {
      try {
        const respuesta = await fetch(`/api/cuentas?q=${encodeURIComponent(texto)}`);
        if (!respuesta.ok) throw new Error('Error al buscar usuarios.');

        const cuentas = await respuesta.json();
        listaResultados.innerHTML = '';

        if (cuentas.length === 0) {
          aviso.textContent = 'No se encontraron cuentas.';
          return;
        }

        aviso.textContent = `Resultados encontrados: ${cuentas.length}`;
        cuentas.forEach(cuenta => {
          const li = document.createElement('li');
          li.textContent = `${cuenta.nombre_usuario} (${cuenta.tipo_usuario})`;
          listaResultados.appendChild(li);
        });
      } catch (error) {
        aviso.textContent = error.message;
      }
    }, 250);
  });
}

// ==========================================
// DETECCIÓN DE UBICACIÓN Y ÚLTIMA IMPORTACIÓN
// ==========================================
async function inicializarInventario() {
  const inputUbicacion = document.getElementById('ubicacion');
  const textoUltima = document.getElementById('ultima-importacion');

  // 1. Detectar ubicación desde zona horaria
  try {
    const zona = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (zona.includes('Tijuana')) {
      inputUbicacion.value = 'Tijuana, BC';
    } else if (zona.includes('/')) {
      inputUbicacion.value = zona.split('/').pop().replace(/_/g, ' ');
    }
  } catch {
    inputUbicacion.value = 'Tijuana, BC';
  }

  // Intentar geolocalización exacta si el navegador tiene permiso
  if ('geolocation' in navigator) {
    navigator.geolocation.getCurrentPosition(async (pos) => {
      try {
        const { latitude, longitude } = pos.coords;
        const resp = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}`);
        if (resp.ok) {
          const datos = await resp.json();
          const ciudad = datos.address.city || datos.address.town || datos.address.municipality || 'Tijuana';
          const estado = datos.address.state === 'Baja California' ? 'BC' : (datos.address.state || '');
          inputUbicacion.value = estado ? `${ciudad}, ${estado}` : ciudad;
        }
      } catch {
        // Conserva el valor por defecto
      }
    }, () => {}, { timeout: 4000 });
  }

  // 2. Consultar última importación en el servidor
  if (textoUltima) {
    try {
      const res = await fetch('/api/equipos/ultima-importacion');
      if (res.ok) {
        const info = await res.json();
        if (info && info.importado_utc) {
          const fechaLocal = new Date(info.importado_utc + 'Z');
          const hora = fechaLocal.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });
          const fecha = fechaLocal.toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' });
          textoUltima.textContent = `Última importación: ${info.ubicacion}, ${hora} (${fecha})`;
        } else {
          textoUltima.textContent = 'Aún no se han realizado importaciones de equipos.';
        }
      }
    } catch {
      textoUltima.textContent = 'No se pudo verificar la última importación.';
    }
  }
}

inicializarInventario();