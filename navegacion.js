window.mostrarConfirmacion = function(esExito, titulo, mensaje, callbackCerrar) {
  const prev = document.getElementById('modal-confirmacion');
  if (prev) prev.remove();

  const overlay = document.createElement('div');
  overlay.id = 'modal-confirmacion';
  overlay.className = 'modal-overlay';

  overlay.innerHTML = `
    <div class="confirm-card">
      <div class="status-icon ${esExito ? 'icon-success' : 'icon-error'}">
        ${esExito ? '✓' : '✕'}
      </div>
      <h2 style="color: ${esExito ? '#0f766e' : '#dc2626'}; margin-bottom: 10px;">${titulo}</h2>
      <p style="color: #475569; margin-bottom: 24px; line-height: 1.5;">${mensaje}</p>
      <button type="button" id="btn-cerrar-modal" class="${esExito ? '' : 'btn-danger'}">Aceptar</button>
    </div>
  `;

  document.body.appendChild(overlay);
  document.getElementById('btn-cerrar-modal').onclick = () => {
    overlay.remove();
    if (typeof callbackCerrar === 'function') callbackCerrar();
  };
};

async function configurarNavegacion() {
  const estado = document.getElementById('estado-sesion');

  try {
    const respuestaMenu = await fetch('/navbar.html');
    if (respuestaMenu.redirected) {
      window.location.href = '/login';
      return;
    }
    document.getElementById('navbar').innerHTML = await respuestaMenu.text();

    const respuestaUsuario = await fetch('/tipo-usuario');
    if (respuestaUsuario.redirected) {
      window.location.href = '/login';
      return;
    }

    const usuario = await respuestaUsuario.json();
    const rol = usuario.tipo_usuario;
    window.usuarioActual = usuario;

    const menu = document.getElementById('menu');
    function agregarEnlace(texto, destino) {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.textContent = texto;
      a.href = destino;
      li.appendChild(a);
      menu.appendChild(li);
    }

    if (rol === 'recepcionista' || rol === 'admin') {
      agregarEnlace('Pacientes y Agenda', '/pacientes.html');
    }

    if (rol === 'medico' || rol === 'admin') {
      agregarEnlace('Registrar Consulta', '/consulta.html');
    }

    agregarEnlace('Historial Clínico', '/historial.html');

    if (rol === 'medico' || rol === 'admin') {
      agregarEnlace('Reportes', '/reportes.html');
    }

    if (rol === 'admin') {
      agregarEnlace('Administración', '/admin.html');
    }

    if (estado) {
      estado.textContent = `Usuario: ${usuario.nombre_usuario} | Rol: ${rol.toUpperCase()}`;
    }

    if (typeof window.onUsuarioCargado === 'function') {
      window.onUsuarioCargado(usuario);
    }
  } catch (error) {
    if (estado) estado.textContent = error.message;
    console.error(error);
  }
}

configurarNavegacion();