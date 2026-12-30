// src/socket/index.js
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const { query } = require('../../db');
const { publicar, escuchar } = require('./puente');

let io = null;

/**
 * Inicializa el servidor WebSocket
 * @param {import("http").Server} server - Servidor HTTP de Express
 */
const initSocket = (server, allowedOrigins = []) => {
  if (io) return io;

  io = new Server(server, {
    cors: {
      origin: [...allowedOrigins, process.env.CLIENT_URL].filter(Boolean),
      methods: ["GET", "POST"],
      credentials: true
    },
    transports: ['websocket', 'polling']
  });

  // Middleware de autenticación
  io.use(async (socket, next) => {
    const token = socket.handshake.auth.token;
    if (!token) {
      return next(new Error('Token no proporcionado'));
    }
    try {
      const { id_usuario } = jwt.verify(token, process.env.JWT_SECRET);
      const { rows } = await query(
        `SELECT t.id_tienda, t.id_negocio
         FROM usuario u
         INNER JOIN usuario_tienda ut ON ut.id_usuario = u.id_usuario
         INNER JOIN tienda t ON t.id_tienda = ut.id_tienda
         WHERE u.id_usuario = $1 AND u.estado = 'activo' AND t.estado = 'activo'`,
        [id_usuario]
      );
      // Las salas salen de la base de datos, nunca de lo que diga el cliente.
      socket.userId = id_usuario;
      socket.negocios = [...new Set(rows.map((r) => r.id_negocio))];
      socket.tiendas = rows.map((r) => r.id_tienda);
      next();
    } catch (error) {
      next(new Error('No autorizado'));
    }
  });

  io.on('connection', (socket) => {
    console.log(`🔌 Cliente conectado: ${socket.id}`);

    // Unirse a salas según negocio/tienda
    socket.negocios.forEach((id) => socket.join(`negocio_${id}`));
    socket.tiendas.forEach((id) => socket.join(`tienda_${id}`));

    socket.on('disconnect', () => {
      console.log(`🔌 Cliente desconectado: ${socket.id}`);
    });
  });

  // Avisos de otros servidores (la web en Render y las PC con la app de escritorio).
  escuchar(emitirLocal);

  console.log('✅ WebSocket Server inicializado');
  return io;
};

/**
 * Obtiene la instancia de io
 */
const getIO = () => {
  if (!io) {
    throw new Error('Socket.io no inicializado');
  }
  return io;
};

/**
 * Emite un evento a todos los clientes o a una sala específica, también a los
 * conectados a otros servidores.
 * @param {string} event - Nombre del evento
 * @param {*} data - Datos a enviar
 * @param {Object} options - Opciones de emisión
 * @param {string} options.room - Sala específica (opcional)
 * @param {string} options.negocioId - ID del negocio (opcional)
 * @param {string} options.tiendaId - ID de la tienda (opcional)
 */
const emitEvent = (event, data, options = {}) => {
  emitirLocal(event, data, options);
  publicar(event, data, options);
};

/** Solo a los clientes conectados a este servidor. */
const emitirLocal = (event, data, options = {}) => {
  try {
    const socketIO = getIO();
    
    if (options.room) {
      socketIO.to(options.room).emit(event, data);
    } else if (options.negocioId) {
      const room = `negocio_${options.negocioId}`;
      socketIO.to(room).emit(event, data);
    } else {
      socketIO.emit(event, data);
    }
  } catch (error) {
    console.error('Error emitiendo evento WebSocket:', error);
  }
};

module.exports = {
  initSocket,
  getIO,
  emitEvent
};