// ==========================================
// BLOQUE 1: Importaciones, app y conexión MySQL
// ==========================================
const express = require('express');
const app = express();
const path = require('path');
const fs = require('fs');
const mysql = require('mysql2');
const session = require('express-session');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const ExcelJS = require('exceljs');
const multer = require('multer');
const PDFDocument = require('pdfkit');

require('dotenv').config();

// Carpeta para guardar copias físicas en el servidor además de la BD
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);

const connection = mysql.createConnection({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || 'consultorio_db',
  timezone: '-08:00'
});
const db = connection.promise();

connection.connect(err => {
  if (err) {
    console.error('Error conectando a MySQL:', err);
    return;
  }
  db.query("SET time_zone = '-08:00'");
  console.log('Conexión exitosa a MySQL (consultorio_db) con zona horaria -08:00');
});

// ==========================================
// BLOQUE 2: Middlewares, sesiones y caché
// ==========================================
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(session({
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: false }
}));

app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// ==========================================
// BLOQUE 3: Rutas públicas (Login y Registro)
// ==========================================
app.get('/style.css', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'style.css'));
});

app.get(['/login', '/login.html'], (req, res) => {
  if (req.session.userId) return res.redirect('/');
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.get(['/registro', '/registro.html'], (req, res) => {
  if (req.session.userId) return res.redirect('/');
  res.sendFile(path.join(__dirname, 'public', 'registro.html'));
});

app.post('/registrar', async (req, res, next) => {
  const { nombre_usuario, password, codigo_acceso } = req.body;
  const nombre = typeof nombre_usuario === 'string' ? nombre_usuario.trim() : '';
  const codigo = typeof codigo_acceso === 'string' ? codigo_acceso.trim() : '';

  if (!nombre || nombre.length > 50 || typeof password !== 'string' ||
      password.length < 8 || Buffer.byteLength(password, 'utf8') > 72 ||
      !codigo || codigo.length > 30) {
    return res.status(400).send('Revisa el usuario, la contraseña (mínimo 8 caracteres) y el código. <a href="/registro">Volver</a>');
  }

  try {
    const [codigos] = await db.execute(
      'SELECT tipo_usuario FROM codigos_acceso WHERE codigo = ?',
      [codigo]
    );
    if (codigos.length === 0) {
      return res.status(400).send('Código de registro inválido. <a href="/registro">Volver</a>');
    }

    const rol = codigos[0].tipo_usuario;
    const hash = await bcrypt.hash(password, 10);

    await db.execute(
      'INSERT INTO usuarios (nombre_usuario, password_hash, tipo_usuario) VALUES (?, ?, ?)',
      [nombre, hash, rol]
    );
    res.redirect('/login');
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).send('Ese nombre de usuario ya existe. <a href="/registro">Volver</a>');
    }
    next(err);
  }
});

app.post('/login', async (req, res, next) => {
  const { nombre_usuario, password } = req.body;
  const nombre = typeof nombre_usuario === 'string' ? nombre_usuario.trim() : '';

  if (!nombre || typeof password !== 'string' || !password) {
    return res.status(400).send('Datos incompletos. <a href="/login">Volver</a>');
  }

  try {
    const [results] = await db.execute(
      'SELECT id, nombre_usuario, password_hash, tipo_usuario, medico_id FROM usuarios WHERE nombre_usuario = ?',
      [nombre]
    );
    const usuario = results[0];

    if (!usuario || !(await bcrypt.compare(password, usuario.password_hash))) {
      return res.status(401).send(`
        <!DOCTYPE html>
        <html lang="es">
        <head><meta charset="UTF-8"><link rel="stylesheet" href="/style.css"><title>Acceso Denegado</title></head>
        <body>
          <div class="error-container"><div class="error-card">
            <div class="status-icon icon-error">✕</div>
            <h2>Acceso Denegado</h2>
            <p>Usuario o contraseña incorrectos.</p>
            <button onclick="window.location.href='/login'">Volver a intentar</button>
          </div></div>
        </body>
        </html>
      `);
    }

    req.session.regenerate(err => {
      if (err) return next(err);
      req.session.userId = usuario.id;
      req.session.nombreUsuario = usuario.nombre_usuario;
      req.session.tipoUsuario = usuario.tipo_usuario;
      req.session.medicoId = usuario.medico_id;

      req.session.save(err => {
        if (err) return next(err);
        res.redirect('/');
      });
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// BLOQUE 4: Protección de sesión y roles
// ==========================================
function requireLogin(req, res, next) {
  if (!req.session.userId) {
    if (req.path.startsWith('/api/')) {
      return res.status(401).json({ success: false, message: 'Sesión expirada.' });
    }
    return res.redirect('/login');
  }
  next();
}

function requireRole(...rolesPermitidos) {
  return (req, res, next) => {
    if (!req.session.userId) return res.redirect('/login');
    if (!rolesPermitidos.includes(req.session.tipoUsuario)) {
      if (req.path.startsWith('/api/')) {
        return res.status(403).json({ success: false, message: 'No tienes permiso para esta acción.' });
      }
      return res.status(403).send(`
        <!DOCTYPE html>
        <html lang="es">
        <head><meta charset="UTF-8"><link rel="stylesheet" href="/style.css"><title>Acceso Restringido</title></head>
        <body>
          <div class="error-container"><div class="error-card">
            <div class="status-icon icon-error">✕</div>
            <h2>Permiso Denegado (403)</h2>
            <p>Tu rol (${req.session.tipoUsuario}) no tiene acceso a esta sección.</p>
            <button onclick="window.location.href='/'">Volver al Inicio</button>
          </div></div>
        </body>
        </html>
      `);
    }
    next();
  };
}

app.use(requireLogin);

// ==========================================
// BLOQUE 5: Archivos estáticos protegidos por rol
// ==========================================
app.get('/tipo-usuario', (req, res) => {
  res.json({
    nombre_usuario: req.session.nombreUsuario,
    tipo_usuario: req.session.tipoUsuario,
    medico_id: req.session.medicoId
  });
});

app.get('/admin.html', requireRole('admin'), (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});
app.get('/pacientes.html', requireRole('recepcionista', 'admin'), (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'pacientes.html'));
});
app.get('/consulta.html', requireRole('medico', 'admin'), (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'consulta.html'));
});
app.get('/reportes.html', requireRole('medico', 'admin'), (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'reportes.html'));
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ==========================================
// BLOQUE 6: APIs del Consultorio
// ==========================================

// --- A. PACIENTES (Búsqueda, Alta, Actualización) ---
app.get('/api/pacientes', async (req, res, next) => {
  const q = String(req.query.q || '').trim();
  try {
    let sql = `
      SELECT id_paciente, nombre, DATE_FORMAT(fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento,
             TIMESTAMPDIFF(YEAR, fecha_nacimiento, CURDATE()) AS edad,
             sexo, telefono, alergias
      FROM PACIENTE
    `;
    const params = [];
    if (q) {
      sql += ' WHERE nombre LIKE ? OR telefono LIKE ?';
      params.push(`%${q}%`, `%${q}%`);
    }
    sql += ' ORDER BY nombre ASC';
    const [filas] = await db.execute(sql, params);
    res.json(filas);
  } catch (err) {
    next(err);
  }
});

app.post('/api/pacientes', requireRole('recepcionista', 'admin'), async (req, res, next) => {
  const { nombre, fecha_nacimiento, sexo, telefono, alergias } = req.body;
  if (!nombre || !fecha_nacimiento || !sexo) {
    return res.status(400).json({ success: false, message: 'Nombre, fecha de nacimiento y sexo son obligatorios.' });
  }
  try {
    const [result] = await db.execute(
      'INSERT INTO PACIENTE (nombre, fecha_nacimiento, sexo, telefono, alergias) VALUES (?, ?, ?, ?, ?)',
      [nombre.trim(), fecha_nacimiento, sexo, (telefono || '').trim(), (alergias || 'Ninguna conocida').trim()]
    );
    res.json({ success: true, id_paciente: result.insertId, message: `Paciente ${nombre} registrado correctamente.` });
  } catch (err) {
    next(err);
  }
});

app.put('/api/pacientes/:id', requireRole('recepcionista', 'admin'), async (req, res, next) => {
  const { nombre, fecha_nacimiento, sexo, telefono, alergias } = req.body;
  if (!nombre || !fecha_nacimiento || !sexo) {
    return res.status(400).json({ success: false, message: 'Nombre, fecha de nacimiento y sexo son obligatorios.' });
  }
  try {
    await db.execute(
      'UPDATE PACIENTE SET nombre = ?, fecha_nacimiento = ?, sexo = ?, telefono = ?, alergias = ? WHERE id_paciente = ?',
      [nombre.trim(), fecha_nacimiento, sexo, (telefono || '').trim(), (alergias || 'Ninguna conocida').trim(), req.params.id]
    );
    res.json({ success: true, message: 'Datos del paciente actualizados.' });
  } catch (err) {
    next(err);
  }
});

// --- B. HISTORIAL CLÍNICO Y DESCARGA EN PDF ---
app.get('/api/pacientes/:id/historial', async (req, res, next) => {
  try {
    const [pacientes] = await db.execute(
      `SELECT id_paciente, nombre, DATE_FORMAT(fecha_nacimiento, '%Y-%m-%d') AS fecha_nacimiento,
              TIMESTAMPDIFF(YEAR, fecha_nacimiento, CURDATE()) AS edad,
              sexo, telefono, alergias
       FROM PACIENTE WHERE id_paciente = ?`,
      [req.params.id]
    );
    if (pacientes.length === 0) {
      return res.status(404).json({ success: false, message: 'Paciente no encontrado.' });
    }

    // Consultamos usando la VISTA creada en la BD
    const [consultas] = await db.execute(
      `SELECT id_consulta, DATE_FORMAT(fecha, '%Y-%m-%d %H:%i') AS fecha,
              motivo, notas, estado, medico, especialidad, clave_diagnostico, diagnostico
       FROM vista_consultas_completas
       WHERE id_paciente = ?
       ORDER BY fecha DESC`,
      [req.params.id]
    );

    for (const consulta of consultas) {
      const [recetas] = await db.execute(
        `SELECT r.id_receta, med.nombre AS medicamento, med.presentacion, med.via_administracion,
                r.dosis, r.frecuencia, r.duracion_dias
         FROM RECETA r
         INNER JOIN MEDICAMENTO med ON r.id_medicamento = med.id_medicamento
         WHERE r.id_consulta = ?`,
        [consulta.id_consulta]
      );
      consulta.receta = recetas;
    }

    // Archivos PDF adjuntos del paciente
    const [archivos] = await db.execute(
      `SELECT id_archivo, nombre_original, DATE_FORMAT(subido_en, '%Y-%m-%d %H:%i') AS subido_en
       FROM ARCHIVOS_CLINICOS WHERE id_paciente = ? ORDER BY subido_en DESC`,
      [req.params.id]
    );

    res.json({ paciente: pacientes[0], consultas, archivos });
  } catch (err) {
    next(err);
  }
});

// Descargar Expediente Clínico generado en PDF (Tipo de archivo 1: PDF)
app.get('/api/pacientes/:id/historial/pdf', async (req, res, next) => {
  try {
    const [pacientes] = await db.execute(
      `SELECT *, TIMESTAMPDIFF(YEAR, fecha_nacimiento, CURDATE()) AS edad
       FROM PACIENTE WHERE id_paciente = ?`,
      [req.params.id]
    );
    if (pacientes.length === 0) return res.status(404).send('Paciente no encontrado.');
    const p = pacientes[0];

    const [consultas] = await db.execute(
      `SELECT id_consulta, DATE_FORMAT(fecha, '%Y-%m-%d %H:%i') AS fecha,
              motivo, notas, medico, diagnostico
       FROM vista_consultas_completas
       WHERE id_paciente = ? AND estado = 'Completada'
       ORDER BY fecha DESC`,
      [req.params.id]
    );

    const doc = new PDFDocument({ margin: 50 });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Expediente_${p.nombre.replace(/\s+/g, '_')}.pdf"`);
    doc.pipe(res);

    doc.fontSize(18).fillColor('#0f766e').text('EXPEDIENTE CLÍNICO DIGITAL', { align: 'center' });
    doc.moveDown(0.5);
    doc.fontSize(11).fillColor('#0f172a').text(`Paciente: ${p.nombre} | Edad: ${p.edad} años | Sexo: ${p.sexo}`);
    doc.text(`Teléfono: ${p.telefono || 'N/A'}`);
    doc.fillColor('#dc2626').text(`ALERGIAS: ${p.alergias || 'Ninguna conocida'}`);
    doc.moveDown();

    doc.fillColor('#0f766e').fontSize(14).text('Historial de Consultas y Recetas');
    doc.moveDown(0.5);

    for (const c of consultas) {
      doc.fontSize(11).fillColor('#0f172a').text(`Fecha: ${c.fecha} | Médico: ${c.medico}`, { continued: false });
      doc.text(`Diagnóstico: ${c.diagnostico} | Motivo: ${c.motivo}`);
      if (c.notas) doc.text(`Notas: ${c.notas}`);

      const [recetas] = await db.execute(
        `SELECT med.nombre, r.dosis, r.frecuencia, r.duracion_dias
         FROM RECETA r INNER JOIN MEDICAMENTO med ON r.id_medicamento = med.id_medicamento
         WHERE r.id_consulta = ?`,
        [c.id_consulta]
      );
      if (recetas.length > 0) {
        doc.fontSize(10).fillColor('#334155').text('Receta:');
        recetas.forEach(r => {
          doc.text(`  - ${r.nombre}: ${r.dosis}, ${r.frecuencia} durante ${r.duracion_dias} días.`);
        });
      }
      doc.moveDown(0.8);
    }

    doc.end();
  } catch (err) {
    next(err);
  }
});

// Subir estudio médico en PDF al servidor Y a la base de datos
const uploadPdf = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }
}).single('archivo_pdf');

app.post('/api/pacientes/:id/archivos', (req, res, next) => {
  uploadPdf(req, res, async err => {
    if (err || !req.file) {
      return res.status(400).json({ success: false, message: 'Selecciona un archivo PDF válido (máx. 5 MB).' });
    }
    if (req.file.mimetype !== 'application/pdf') {
      return res.status(400).json({ success: false, message: 'Solo se permiten archivos en formato PDF.' });
    }

    try {
      const nombreServidor = `${Date.now()}_${req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      fs.writeFileSync(path.join(uploadDir, nombreServidor), req.file.buffer);

      await db.execute(
        `INSERT INTO ARCHIVOS_CLINICOS (id_paciente, nombre_original, nombre_servidor, tipo_mime, archivo_blob)
         VALUES (?, ?, ?, ?, ?)`,
        [req.params.id, req.file.originalname, nombreServidor, req.file.mimetype, req.file.buffer]
      );

      res.json({ success: true, message: 'Estudio PDF guardado en el servidor y en la base de datos.' });
    } catch (error) {
      next(error);
    }
  });
});

// Descargar archivo PDF guardado en la BD
app.get('/api/archivos/:idArchivo', async (req, res, next) => {
  try {
    const [rows] = await db.execute(
      'SELECT nombre_original, tipo_mime, archivo_blob FROM ARCHIVOS_CLINICOS WHERE id_archivo = ?',
      [req.params.idArchivo]
    );
    if (rows.length === 0) return res.status(404).send('Archivo no encontrado.');

    res.setHeader('Content-Type', rows[0].tipo_mime);
    res.setHeader('Content-Disposition', `attachment; filename="${rows[0].nombre_original}"`);
    res.send(rows[0].archivo_blob);
  } catch (err) {
    next(err);
  }
});

// --- C. CATÁLOGOS, EXCEL (IMPORTAR/EXPORTAR) Y ELIMINAR ---
app.get('/api/catalogos', async (req, res, next) => {
  try {
    const [medicos] = await db.execute('SELECT * FROM MEDICO ORDER BY nombre');
    const [diagnosticos] = await db.execute('SELECT * FROM DIAGNOSTICO ORDER BY nombre');
    const [medicamentos] = await db.execute('SELECT * FROM MEDICAMENTO ORDER BY nombre');
    res.json({ medicos, diagnosticos, medicamentos });
  } catch (err) {
    next(err);
  }
});

// Descargar Catálogo de Medicamentos en Excel (.xlsx) (Tipo de archivo 2: Excel)
app.get('/api/medicamentos/excel', requireRole('admin', 'medico'), async (req, res, next) => {
  try {
    const [medicamentos] = await db.execute('SELECT nombre, presentacion, via_administracion FROM MEDICAMENTO ORDER BY nombre');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Medicamentos');

    sheet.columns = [
      { header: 'nombre', key: 'nombre', width: 30 },
      { header: 'presentacion', key: 'presentacion', width: 28 },
      { header: 'via_administracion', key: 'via_administracion', width: 22 }
    ];
    medicamentos.forEach(m => sheet.addRow(m));

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Catalogo_Medicamentos.xlsx"');
    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    next(err);
  }
});

// Importar Medicamentos desde Excel (.xlsx) al servidor y BD
const uploadExcel = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 }
}).single('archivo_excel');

app.post('/api/medicamentos/excel', requireRole('admin'), (req, res, next) => {
  uploadExcel(req, res, async err => {
    if (err || !req.file) {
      return res.status(400).json({ success: false, message: 'Selecciona un archivo .xlsx válido.' });
    }
    try {
      fs.writeFileSync(path.join(uploadDir, `${Date.now()}_${req.file.originalname}`), req.file.buffer);

      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(req.file.buffer);
      const sheet = workbook.worksheets[0];
      if (!sheet) return res.status(400).json({ success: false, message: 'El archivo Excel no tiene hojas.' });

      const h1 = String(sheet.getCell(1, 1).value || '').trim();
      const h2 = String(sheet.getCell(1, 2).value || '').trim();
      const h3 = String(sheet.getCell(1, 3).value || '').trim();
      if (h1 !== 'nombre' || h2 !== 'presentacion' || h3 !== 'via_administracion') {
        return res.status(400).json({
          success: false,
          message: 'Encabezados inválidos. Usa exactamente: nombre, presentacion, via_administracion'
        });
      }

      let insertados = 0;
      for (let i = 2; i <= sheet.rowCount; i++) {
        const row = sheet.getRow(i);
        const nombre = String(row.getCell(1).value || '').trim();
        const presentacion = String(row.getCell(2).value || '').trim();
        const via = String(row.getCell(3).value || '').trim();
        if (!nombre || !presentacion || !via) continue;

        await db.execute(
          'INSERT INTO MEDICAMENTO (nombre, presentacion, via_administracion) VALUES (?, ?, ?)',
          [nombre, presentacion, via]
        );
        insertados++;
      }

      res.json({ success: true, message: `Se importaron ${insertados} medicamentos desde Excel.` });
    } catch (error) {
      next(error);
    }
  });
});

// Eliminar Medicamento (DELETE)
app.delete('/api/medicamentos/:id', requireRole('admin'), async (req, res, next) => {
  try {
    await db.execute('DELETE FROM MEDICAMENTO WHERE id_medicamento = ?', [req.params.id]);
    res.json({ success: true, message: 'Medicamento eliminado del catálogo.' });
  } catch (err) {
    if (err.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(400).json({ success: false, message: 'No se puede eliminar: ya fue recetado en consultas.' });
    }
    next(err);
  }
});

// --- D. AGENDAR Y CANCELAR (ELIMINAR) CONSULTAS ---
app.get('/api/consultas/agendadas', async (req, res, next) => {
  try {
    const [filas] = await db.execute(`
      SELECT id_consulta, id_paciente, id_medico,
             DATE_FORMAT(fecha, '%Y-%m-%d %H:%i') AS fecha,
             motivo, paciente, alergias, medico
      FROM vista_consultas_completas
      WHERE estado = 'Agendada'
      ORDER BY fecha ASC
    `);
    res.json(filas);
  } catch (err) {
    next(err);
  }
});

app.post('/api/consultas/agendar', requireRole('recepcionista', 'admin'), async (req, res, next) => {
  const { id_paciente, id_medico, fecha, motivo } = req.body;
  if (!id_paciente || !id_medico || !fecha || !motivo) {
    return res.status(400).json({ success: false, message: 'Paciente, médico, fecha y motivo son obligatorios.' });
  }
  try {
    await db.execute(
      `INSERT INTO CONSULTA (id_paciente, id_medico, fecha, motivo, estado)
       VALUES (?, ?, ?, ?, 'Agendada')`,
      [id_paciente, id_medico, fecha.replace('T', ' '), motivo.trim()]
    );
    res.json({ success: true, message: 'Consulta agendada correctamente.' });
  } catch (err) {
    next(err);
  }
});

// Eliminar / Cancelar cita agendada (DELETE)
app.delete('/api/consultas/:id', requireRole('recepcionista', 'admin'), async (req, res, next) => {
  try {
    await db.execute("DELETE FROM CONSULTA WHERE id_consulta = ? AND estado = 'Agendada'", [req.params.id]);
    res.json({ success: true, message: 'Consulta agendada cancelada y eliminada.' });
  } catch (err) {
    next(err);
  }
});

// --- E. REGISTRAR CONSULTA CON TRANSACCIÓN ---
app.post('/api/consultas', requireRole('medico', 'admin'), async (req, res, next) => {
  const { id_consulta_agendada, id_paciente, id_medico, id_diagnostico, motivo, notas, medicamentos } = req.body;

  if (!id_paciente || !id_medico || !id_diagnostico || !motivo) {
    return res.status(400).json({ success: false, message: 'Paciente, médico, diagnóstico y motivo son obligatorios.' });
  }

  try {
    await db.beginTransaction();

    let idConsulta = id_consulta_agendada ? parseInt(id_consulta_agendada, 10) : null;

    if (idConsulta) {
      await db.execute(
        `UPDATE CONSULTA
         SET id_paciente = ?, id_medico = ?, id_diagnostico = ?, motivo = ?, notas = ?, estado = 'Completada'
         WHERE id_consulta = ?`,
        [id_paciente, id_medico, id_diagnostico, motivo.trim(), (notas || '').trim(), idConsulta]
      );
    } else {
      const [resConsulta] = await db.execute(
        `INSERT INTO CONSULTA (id_paciente, id_medico, id_diagnostico, motivo, notas, estado)
         VALUES (?, ?, ?, ?, ?, 'Completada')`,
        [id_paciente, id_medico, id_diagnostico, motivo.trim(), (notas || '').trim()]
      );
      idConsulta = resConsulta.insertId;
    }

    if (Array.isArray(medicamentos) && medicamentos.length > 0) {
      for (const item of medicamentos) {
        if (!item.id_medicamento || !item.dosis || !item.frecuencia || !item.duracion_dias) continue;
        await db.execute(
          'INSERT INTO RECETA (id_consulta, id_medicamento, dosis, frecuencia, duracion_dias) VALUES (?, ?, ?, ?, ?)',
          [idConsulta, item.id_medicamento, item.dosis.trim(), item.frecuencia.trim(), parseInt(item.duracion_dias, 10)]
        );
      }
    }

    await db.commit();
    res.json({ success: true, id_consulta: idConsulta, message: 'Consulta, diagnóstico y receta guardados con éxito.' });
  } catch (err) {
    await db.rollback();
    next(err);
  }
});

// --- F. ADMINISTRACIÓN ---
app.post('/api/medicos', requireRole('admin'), async (req, res, next) => {
  const { nombre, especialidad, cedula_profesional } = req.body;
  if (!nombre || !especialidad || !cedula_profesional) {
    return res.status(400).json({ success: false, message: 'Todos los campos del médico son obligatorios.' });
  }
  try {
    await db.execute(
      'INSERT INTO MEDICO (nombre, especialidad, cedula_profesional) VALUES (?, ?, ?)',
      [nombre.trim(), especialidad.trim(), cedula_profesional.trim()]
    );
    res.json({ success: true, message: `Médico ${nombre} registrado.` });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'Ya existe un médico con esa cédula profesional.' });
    }
    next(err);
  }
});

app.post('/api/medicamentos', requireRole('admin'), async (req, res, next) => {
  const { nombre, presentacion, via_administracion } = req.body;
  if (!nombre || !presentacion || !via_administracion) {
    return res.status(400).json({ success: false, message: 'Todos los campos del medicamento son obligatorios.' });
  }
  try {
    await db.execute(
      'INSERT INTO MEDICAMENTO (nombre, presentacion, via_administracion) VALUES (?, ?, ?)',
      [nombre.trim(), presentacion.trim(), via_administracion.trim()]
    );
    res.json({ success: true, message: `Medicamento ${nombre} agregado.` });
  } catch (err) {
    next(err);
  }
});

app.post('/api/diagnosticos', requireRole('admin'), async (req, res, next) => {
  const { clave, nombre } = req.body;
  if (!clave || !nombre) {
    return res.status(400).json({ success: false, message: 'Clave y nombre del diagnóstico son obligatorios.' });
  }
  try {
    await db.execute(
      'INSERT INTO DIAGNOSTICO (clave, nombre) VALUES (?, ?)',
      [clave.trim().toUpperCase(), nombre.trim()]
    );
    res.json({ success: true, message: `Diagnóstico ${nombre} agregado.` });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'Esa clave de diagnóstico ya existe.' });
    }
    next(err);
  }
});

// --- G. REPORTES AVANZADOS (Vista + Agregaciones COUNT/AVG + Subconsulta) ---
app.get('/api/reportes/consultas', requireRole('admin', 'medico'), async (req, res, next) => {
  const { id_medico, fecha_inicio, fecha_fin } = req.query;
  try {
    // 1. Consulta utilizando la VISTA (vista_consultas_completas)
    let sql = `
      SELECT id_consulta, DATE_FORMAT(fecha, '%Y-%m-%d %H:%i') AS fecha,
             paciente, medico, clave_diagnostico, diagnostico, motivo, estado
      FROM vista_consultas_completas
      WHERE 1=1
    `;
    const params = [];

    if (id_medico) {
      sql += ' AND id_medico = ?';
      params.push(id_medico);
    }
    if (fecha_inicio) {
      sql += ' AND DATE(fecha) >= ?';
      params.push(fecha_inicio);
    }
    if (fecha_fin) {
      sql += ' AND DATE(fecha) <= ?';
      params.push(fecha_fin);
    }
    sql += ' ORDER BY fecha DESC';
    const [consultas] = await db.execute(sql, params);

    // 2. Agregación 1: COUNT por diagnóstico respetando filtros
    let sqlStats = `
      SELECT d.clave, d.nombre AS diagnostico, COUNT(c.id_consulta) AS total
      FROM DIAGNOSTICO d
      LEFT JOIN CONSULTA c ON d.id_diagnostico = c.id_diagnostico AND c.estado = 'Completada'
    `;
    const paramsStats = [];
    if (id_medico) { sqlStats += ' AND c.id_medico = ?'; paramsStats.push(id_medico); }
    if (fecha_inicio) { sqlStats += ' AND DATE(c.fecha) >= ?'; paramsStats.push(fecha_inicio); }
    if (fecha_fin) { sqlStats += ' AND DATE(c.fecha) <= ?'; paramsStats.push(fecha_fin); }
    sqlStats += ' GROUP BY d.id_diagnostico ORDER BY total DESC';
    const [estadisticas] = await db.execute(sqlStats, paramsStats);

    // 3. Agregación 2: AVG (Promedio de duración de tratamientos y edad promedio)
    const [[promedios]] = await db.execute(`
      SELECT
        ROUND(COALESCE((SELECT AVG(duracion_dias) FROM RECETA), 0), 1) AS promedio_dias_tratamiento,
        ROUND(COALESCE((SELECT AVG(TIMESTAMPDIFF(YEAR, fecha_nacimiento, CURDATE())) FROM PACIENTE), 0), 1) AS edad_promedio_pacientes
    `);

    // 4. Subconsulta: Pacientes con más consultas que el promedio general
    const [pacientesFrecuentes] = await db.execute(`
      SELECT p.nombre, COUNT(c.id_consulta) AS total_consultas
      FROM PACIENTE p
      INNER JOIN CONSULTA c ON p.id_paciente = c.id_paciente
      GROUP BY p.id_paciente, p.nombre
      HAVING COUNT(c.id_consulta) >= (
        SELECT AVG(conteo) FROM (
          SELECT COUNT(*) AS conteo FROM CONSULTA GROUP BY id_paciente
        ) AS sub
      )
      ORDER BY total_consultas DESC
    `);

    res.json({ consultas, estadisticas, promedios, pacientesFrecuentes });
  } catch (err) {
    next(err);
  }
});

// ==========================================
// BLOQUE 7: Cierre de sesión, errores y puerto
// ==========================================
app.post('/logout', (req, res, next) => {
  req.session.destroy(err => {
    if (err) return next(err);
    res.clearCookie('connect.sid');
    res.redirect('/login');
  });
});

app.use((err, req, res, next) => {
  console.error('Error no controlado:', err);
  if (req.path.startsWith('/api/')) {
    return res.status(500).json({ success: false, message: 'Error interno en el servidor.' });
  }
  res.status(500).send('Ha ocurrido un error interno en el servidor.');
});

app.listen(3000, () => {
  console.log('Servidor corriendo en http://localhost:3000');
});