// src/socket/puente.js
// Lleva los avisos en tiempo real entre servidores (Render y cada PC con la app de
// escritorio, que trae su propio servidor) usando LISTEN/NOTIFY de la base compartida.
// Si no se puede escuchar, cada servidor sigue avisando a sus propios clientes.
const { randomUUID } = require("crypto");
const { Client } = require("pg");
const { pool } = require("../../db");

const CANAL = "optisystem_avisos";
const MAX_BYTES = 7500; // NOTIFY admite hasta 8000
const LATIDO_MS = 60_000;
const ORIGEN = randomUUID(); // para no repetir los avisos propios

/** Publica un aviso para los demás servidores. Nunca lanza ni demora la petición. */
const publicar = (event, data, options) => {
  let texto = JSON.stringify({ o: ORIGEN, event, data, options });
  // Las pantallas vuelven a consultar al recibir el aviso: sin los datos también sirve.
  if (Buffer.byteLength(texto) > MAX_BYTES) texto = JSON.stringify({ o: ORIGEN, event, data: { recortado: true }, options });
  pool.query("SELECT pg_notify($1, $2)", [CANAL, texto])
    .catch((error) => console.error("No se pudo publicar el aviso:", error.message));
};

/** Escucha los avisos de otros servidores; se reconecta sola. */
const escuchar = (alRecibir) => {
  let espera = 5_000;

  const conectar = async () => {
    // El puerto 6543 de Supabase (modo transacción) no admite LISTEN; el 5432 (sesión) sí.
    const puerto = Number(process.env.DB_PORT) || 5432;
    const cliente = new Client({
      user: process.env.DB_USER || "postgres",
      host: process.env.DB_HOST,
      database: process.env.DB_NAME,
      password: process.env.DB_PASSWORD,
      port: puerto === 6543 ? 5432 : puerto,
      ssl: /^(localhost|127\.0\.0\.1|::1)$/.test(process.env.DB_HOST || "localhost") ? false : { rejectUnauthorized: false },
      keepAlive: true,
      connectionTimeoutMillis: 15_000,
      query_timeout: 15_000,
    });

    let latido = null;
    let cerrado = false;
    const reintentar = (motivo) => {
      if (cerrado) return;
      cerrado = true;
      clearInterval(latido);
      cliente.end().catch(() => {});
      console.warn(`Avisos entre servidores: sin conexión (${motivo}). Reintento en ${espera / 1000} s.`);
      setTimeout(conectar, espera).unref();
      espera = Math.min(espera * 2, 60_000);
    };

    cliente.on("error", (error) => reintentar(error.message));
    cliente.on("end", () => reintentar("conexión cerrada"));
    cliente.on("notification", ({ payload }) => {
      try {
        const aviso = JSON.parse(payload);
        if (aviso.o !== ORIGEN) alRecibir(aviso.event, aviso.data, aviso.options || {});
      } catch (error) {
        console.error("Aviso inválido:", error.message);
      }
    });

    try {
      await cliente.connect();
      await cliente.query(`LISTEN ${CANAL}`);
      espera = 5_000;
      console.log("✅ Avisos entre servidores activos");
      // Tras suspender la PC la conexión puede quedar muerta sin avisar.
      latido = setInterval(() => cliente.query("SELECT 1").catch((e) => reintentar(e.message)), LATIDO_MS);
      latido.unref();
    } catch (error) {
      reintentar(error.message);
    }
  };

  void conectar();
};

module.exports = { publicar, escuchar };
