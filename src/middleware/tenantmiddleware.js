// src/middleware/tenantmiddleware.js
// Aislamiento entre negocios y permisos por módulo.
const { query } = require("../../db");

const esSpider = (user) => user?.rol_nombre === "Spider Admin";

const negociosDe = (user) =>
  [...new Set((user?.stores || []).map((s) => Number(s.id_negocio)))];

const error = (status, message) => Object.assign(new Error(message), { status });

const presentes = (valores) =>
  valores
    .flat()
    .filter((v) => v !== undefined && v !== null && v !== "" && v !== "todas" && v !== "todos" && v !== "null" && v !== "undefined");

/** Lanza 403 si el negocio no es uno de los del usuario. */
const verificarNegocios = (user, ids) => {
  if (esSpider(user)) return;
  const permitidos = negociosDe(user);
  for (const id of presentes(ids)) {
    if (!permitidos.includes(Number(id))) throw error(403, "No tienes acceso a este negocio");
  }
};

/** Lanza 403 si alguna tienda no pertenece a los negocios del usuario. */
const verificarTiendas = async (user, ids) => {
  if (esSpider(user)) return;
  const lista = [...new Set(presentes(ids).map(Number))];
  if (lista.length === 0) return;
  if (lista.some((id) => !Number.isInteger(id))) throw error(400, "ID de tienda inválido");
  const propias = (user?.stores || []).map((s) => Number(s.id_tienda));
  const otras = lista.filter((id) => !propias.includes(id));
  if (otras.length === 0) return;
  const { rows } = await query(
    "SELECT id_tienda FROM tienda WHERE id_tienda = ANY($1::int[]) AND id_negocio = ANY($2::int[])",
    [otras, negociosDe(user)]
  );
  if (rows.length !== otras.length) throw error(403, "No tienes acceso a esta tienda");
};

const responderError = (res, err) => {
  if (!err.status) console.error("Error verificando acceso:", err);
  return res.status(err.status || 500).json({
    success: false,
    message: err.status ? err.message : "Error al verificar el acceso",
  });
};

/**
 * Revisa los negocioId / tiendaId recibidos por query o body.
 * Se ejecuta dentro de `authenticate`, por lo que cubre todas las rutas protegidas.
 */
const verificarAmbito = async (req) => {
  const q = req.query || {};
  const b = req.body || {};
  // Un parámetro repetido llega como arreglo y cada capa podría leer un valor distinto.
  if (Array.isArray(q.negocioId) || Array.isArray(q.tiendaId)) {
    throw error(400, "Parámetros duplicados");
  }
  verificarNegocios(req.user, [q.negocioId, b.negocioId]);
  await verificarTiendas(req.user, [
    q.tiendaId,
    b.tiendaId,
    b.tiendaOrigen,
    b.tiendaDestino,
    Array.isArray(b.tiendasSeleccionadas) ? b.tiendasSeleccionadas : [],
  ]);
};

/** La tienda de req.params[nombre] debe ser de un negocio del usuario. */
const tiendaParam = (nombre) => async (req, res, next) => {
  try {
    await verificarTiendas(req.user, [req.params[nombre]]);
    next();
  } catch (err) {
    responderError(res, err);
  }
};

const negocioParam = (nombre) => (req, res, next) => {
  try {
    verificarNegocios(req.user, [req.params[nombre]]);
    next();
  } catch (err) {
    responderError(res, err);
  }
};

/** El usuario de req.params[nombre] debe compartir negocio con quien consulta. */
const usuarioParam = (nombre) => async (req, res, next) => {
  try {
    if (esSpider(req.user)) return next();
    const id = Number(req.params[nombre]);
    if (!Number.isInteger(id)) throw error(400, "ID de usuario inválido");
    if (id === Number(req.user.id_usuario)) return next();
    const { rows } = await query(
      `SELECT 1 FROM usuario_tienda ut
       INNER JOIN tienda t ON t.id_tienda = ut.id_tienda
       WHERE ut.id_usuario = $1 AND t.id_negocio = ANY($2::int[])
       LIMIT 1`,
      [id, negociosDe(req.user)]
    );
    if (rows.length === 0) throw error(404, "Usuario no encontrado");
    next();
  } catch (err) {
    responderError(res, err);
  }
};

/** Lanza 404 si la persona no es cliente de un negocio del usuario. */
const verificarPersona = async (user, idPersona) => {
  if (esSpider(user)) return;
  const id = Number(idPersona);
  if (!Number.isInteger(id)) throw error(400, "ID de cliente inválido");
  const { rows } = await query(
    "SELECT 1 FROM persona_negocio WHERE id_persona = $1 AND id_negocio = ANY($2::int[]) LIMIT 1",
    [id, negociosDe(user)]
  );
  if (rows.length === 0) throw error(404, "Cliente no encontrado");
};

const personaDe = (obtenerId) => async (req, res, next) => {
  try {
    await verificarPersona(req.user, await obtenerId(req));
    next();
  } catch (err) {
    responderError(res, err);
  }
};

const tienePermiso = async (user, permiso) => {
  if (esSpider(user)) return true;
  const { rows } = await query(
    `SELECT
       EXISTS (SELECT 1 FROM rol_permiso rp INNER JOIN permiso p USING (id_permiso)
               WHERE rp.id_rol = $2 AND p.nombre = $3) AS por_rol,
       (SELECT up.tipo FROM usuario_permiso up INNER JOIN permiso p USING (id_permiso)
        WHERE up.id_usuario = $1 AND p.nombre = $3) AS propio`,
    [user.id_usuario, user.id_rol, permiso]
  );
  if (rows[0].propio) return rows[0].propio === "concedido";
  return rows[0].por_rol;
};

const requierePermiso = (permiso) => async (req, res, next) => {
  try {
    if (!(await tienePermiso(req.user, permiso))) {
      throw error(403, "No tienes permiso para realizar esta acción");
    }
    next();
  } catch (err) {
    responderError(res, err);
  }
};

module.exports = {
  esSpider,
  negociosDe,
  verificarNegocios,
  verificarTiendas,
  verificarAmbito,
  tiendaParam,
  negocioParam,
  usuarioParam,
  personaDe,
  tienePermiso,
  requierePermiso,
};
