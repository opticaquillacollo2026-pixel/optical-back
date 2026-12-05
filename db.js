const { AsyncLocalStorage } = require("async_hooks");
const { Pool } = require("pg");
require("dotenv").config();

const pool = new Pool({
  user: process.env.DB_USER || "postgres",
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD ,
  port: process.env.DB_PORT,
  // Fuera de localhost la conexión viaja por internet: siempre cifrada.
  ssl: /^(localhost|127\.0\.0\.1|::1)$/.test(process.env.DB_HOST || "localhost")
    ? false
    : { rejectUnauthorized: false },
});

// Sin este manejador, una conexión inactiva cortada por el servidor tumba el proceso.
pool.on("error", (error) => {
  console.error("Conexión inactiva de PostgreSQL perdida:", error.message);
});

// Transacción activa de la petición actual. `query` la usa automáticamente.
const transaccion = new AsyncLocalStorage();

const LENTA_MS = Number(process.env.DB_LOG_LENTA_MS) || 500;
const resumir = (text) => String(text).replace(/\s+/g, " ").trim().slice(0, 300);

const query = async (text, params) => {
  try {
    const start = Date.now();
    const res = await (transaccion.getStore()?.client || pool).query(text, params);
    const duration = Date.now() - start;
    // Solo las lentas (o todas con DB_LOG=todo): registrar cada consulta frena y llena los logs.
    if (duration >= LENTA_MS || process.env.DB_LOG === "todo") {
      console.log(duration >= LENTA_MS ? "Consulta lenta" : "Query ejecutada", { text: resumir(text), duration, rows: res.rowCount });
    }
    return res;
  } catch (error) {
    // Sin parámetros: pueden llevar datos de clientes.
    console.error("Error en query:", { text: resumir(text), error: error.message, code: error.code });
    throw error;
  }
};

/**
 * Ejecuta `fn` en una transacción: todo lo que llame a `query` dentro se
 * confirma o se revierte junto. Anidada, usa un SAVEPOINT.
 * Dentro de `fn` las consultas deben hacerse en secuencia (comparten conexión).
 */
const withTransaction = async (fn) => {
  const actual = transaccion.getStore();

  if (actual) {
    const punto = `sp_${++actual.puntos}`;
    await actual.client.query(`SAVEPOINT ${punto}`);
    try {
      const resultado = await fn();
      await actual.client.query(`RELEASE SAVEPOINT ${punto}`);
      return resultado;
    } catch (error) {
      await actual.client.query(`ROLLBACK TO SAVEPOINT ${punto}`);
      throw error;
    }
  }

  const client = await pool.connect();
  let fallo;
  try {
    await client.query("BEGIN");
    const resultado = await transaccion.run({ client, puntos: 0 }, fn);
    // Si una consulta falló y su error se ignoró, PostgreSQL responde ROLLBACK al COMMIT.
    const fin = await client.query("COMMIT");
    if (fin.command !== "COMMIT") {
      throw new Error("No se pudo completar la operación. No se guardó ningún cambio.");
    }
    return resultado;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (errorRollback) {
      fallo = errorRollback; // conexión inservible: se descarta del pool
    }
    throw error;
  } finally {
    client.release(fallo);
  }
};

const connectDB = async () => {
  try {
    const client = await pool.connect();
    client.release();
    console.log("PostgreSQL conectado correctamente 🚀");
    return pool;
  } catch (error) {
    console.error("Error al conectar a PostgreSQL:", error);
    process.exit(1);
  }
};

module.exports = {
  connectDB,
  query,
  withTransaction,
  pool,
};
