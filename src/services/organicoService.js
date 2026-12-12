// src/services/organicoService.js
const { query, withTransaction } = require("../../db");

// Un orgánico solo puede modificarse desde su propio negocio.
const FILTRO_NEGOCIO = `
      AND ($2::boolean OR id_negocio IN (
        SELECT t.id_negocio FROM usuario_tienda ut
        INNER JOIN tienda t ON t.id_tienda = ut.id_tienda
        WHERE ut.id_usuario = $3 AND t.estado = 'activo'
      ))`;

const getOrganicos = async (userId, userRole, negocioId = null) => {
  try {
    console.log("=== getOrganicos Service ===");
    console.log("userId:", userId);
    console.log("userRole:", userRole);
    console.log("negocioId:", negocioId);

    let negocioIds = [];

    if (negocioId) {
      negocioIds = [parseInt(negocioId)];
      console.log("Usando negocioId específico:", negocioIds);
    } else {
      let negocioQuery = "";
      let negocioParams = [];

      if (userRole === 'Spider Admin') {
        negocioQuery = `
          SELECT id_negocio 
          FROM tienda 
          WHERE estado = 'activo'
        `;
        negocioParams = [];
      } else {
        negocioQuery = `
          SELECT DISTINCT t.id_negocio 
          FROM usuario_tienda ut
          INNER JOIN tienda t ON ut.id_tienda = t.id_tienda
          WHERE ut.id_usuario = $1 AND t.estado = 'activo'
        `;
        negocioParams = [userId];
      }

      const negocioResult = await query(negocioQuery, negocioParams);
      negocioIds = negocioResult.rows.map(row => row.id_negocio);
    }

    console.log("Negocios encontrados:", negocioIds);

    if (negocioIds.length === 0) {
      console.log("No se encontraron negocios");
      return [];
    }

    const organicosQuery = `
      SELECT 
        id_organico,
        nombre_organico as nombre,
        tipo,
        estado
      FROM organico
      WHERE id_negocio = ANY($1::integer[])
      AND estado = 'activo'
      ORDER BY nombre_organico
    `;

    const organicosResult = await query(organicosQuery, [negocioIds]);

    console.log("Orgánicos encontrados:", organicosResult.rows.length);

    // Rangos de todos los orgánicos en una sola consulta (antes era una por orgánico).
    const ids = organicosResult.rows.map((o) => o.id_organico);
    const rangosResult = ids.length
      ? await query(
          `
        SELECT
          id_organico,
          id_rango_organico as id,
          precio_compra as "precioCompra",
          precio_venta as "precioVenta",
          inicio as "esferaInicio",
          fin as "esferaFin"
        FROM rango_organico
        WHERE id_organico = ANY($1::integer[])
        ORDER BY id_organico, inicio ASC, id_rango_organico
      `,
          [ids]
        )
      : { rows: [] };

    const rangosDe = new Map();
    for (const r of rangosResult.rows) {
      if (!rangosDe.has(r.id_organico)) rangosDe.set(r.id_organico, []);
      rangosDe.get(r.id_organico).push({
        id: String(r.id),
        esferaInicio: parseFloat(r.esferaInicio),
        esferaFin: parseFloat(r.esferaFin),
        cilindroInicio: -parseFloat(r.esferaInicio),
        cilindroFin: -parseFloat(r.esferaFin),
        precioCompra: parseFloat(r.precioCompra),
        precioVenta: parseFloat(r.precioVenta)
      });
    }

    const organicos = organicosResult.rows.map((org) => ({
      id: String(org.id_organico),
      nombre: org.nombre,
      tipo: org.tipo,
      estado: org.estado,
      rangos: rangosDe.get(org.id_organico) || []
    }));

    console.log("Total de orgánicos retornados:", organicos.length);
    return organicos;
  } catch (error) {
    console.error("Error en getOrganicos:", error);
    return [];
  }
};

const createOrganico = (userId, userRole, data) => withTransaction(async () => {
  try {
    const { nombre, tipo, rangos } = data;

    console.log("=== createOrganico Service ===");
    console.log("userId:", userId);
    console.log("nombre:", nombre);
    console.log("tipo:", tipo);
    console.log("rangos:", rangos.length);

    let negocioQuery = "";
    let negocioParams = [];

    if (userRole === 'Spider Admin') {
      negocioQuery = `
        SELECT id_negocio 
        FROM tienda 
        WHERE estado = 'activo'
        LIMIT 1
      `;
      negocioParams = [];
    } else {
      negocioQuery = `
        SELECT t.id_negocio 
        FROM usuario_tienda ut
        INNER JOIN tienda t ON ut.id_tienda = t.id_tienda
        WHERE ut.id_usuario = $1 AND t.estado = 'activo'
        LIMIT 1
      `;
      negocioParams = [userId];
    }

    const negocioResult = await query(negocioQuery, negocioParams);

    if (negocioResult.rows.length === 0) {
      throw new Error("No tienes tiendas activas para crear orgánicos");
    }

    const negocioId = negocioResult.rows[0].id_negocio;
    console.log("negocioId:", negocioId);

    const checkDuplicateQuery = `
      SELECT id_organico 
      FROM organico 
      WHERE UPPER(BTRIM(nombre_organico)) = UPPER(BTRIM($1)) AND id_negocio = $2 AND estado = 'activo'
    `;

    const duplicateResult = await query(checkDuplicateQuery, [nombre, negocioId]);

    if (duplicateResult.rows.length > 0) {
      throw new Error(`Ya existe un orgánico con el nombre "${nombre}" en este negocio`);
    }

    const insertOrganicoQuery = `
      INSERT INTO organico (nombre_organico, id_negocio, tipo, estado)
      VALUES ($1, $2, $3, 'activo')
      RETURNING id_organico
    `;

    const organicoResult = await query(insertOrganicoQuery, [nombre, negocioId, tipo]);
    const organicoId = organicoResult.rows[0].id_organico;

    console.log("Orgánico creado con ID:", organicoId);

    for (const rango of rangos) {
      const insertRangoQuery = `
        INSERT INTO rango_organico (
          id_organico,
          precio_compra,
          precio_venta,
          inicio,
          fin
        ) VALUES ($1, $2, $3, $4, $5)
        RETURNING id_rango_organico
      `;

      const rangoResult = await query(insertRangoQuery, [
        organicoId,
        rango.precioCompra,
        rango.precioVenta,
        rango.esferaInicio,
        rango.esferaFin
      ]);

      rango.id = String(rangoResult.rows[0].id_rango_organico);
    }

    console.log("Total de rangos insertados:", rangos.length);

    return {
      id: String(organicoId),
      nombre,
      tipo,
      estado: 'activo',
      rangos
    };
  } catch (error) {
    console.error("Error en createOrganico:", error);
    throw new Error(error.message || "Error al crear el orgánico");
  }
});

const updateOrganico = (userId, userRole, organicoId, data) => withTransaction(async () => {
  try {
    const { nombre, tipo, rangos } = data;

    console.log("=== updateOrganico Service ===");
    console.log("organicoId:", organicoId);
    console.log("nombre:", nombre);
    console.log("tipo:", tipo);
    console.log("rangos:", rangos.length);

    const checkQuery = `
      SELECT id_organico, id_negocio
      FROM organico 
      WHERE id_organico = $1 AND estado = 'activo'${FILTRO_NEGOCIO}
    `;

    const checkResult = await query(checkQuery, [organicoId, userRole === 'Spider Admin', userId]);

    if (checkResult.rows.length === 0) {
      throw new Error("Orgánico no encontrado o fue eliminado");
    }

    const negocioId = checkResult.rows[0].id_negocio;

    const checkDuplicateQuery = `
      SELECT id_organico 
      FROM organico 
      WHERE UPPER(BTRIM(nombre_organico)) = UPPER(BTRIM($1)) AND id_negocio = $2 AND estado = 'activo' AND id_organico != $3
    `;

    const duplicateResult = await query(checkDuplicateQuery, [nombre, negocioId, organicoId]);

    if (duplicateResult.rows.length > 0) {
      throw new Error(`Ya existe un orgánico con el nombre "${nombre}" en este negocio`);
    }

    const updateNombreQuery = `
      UPDATE organico 
      SET nombre_organico = $1, tipo = $2
      WHERE id_organico = $3
    `;

    await query(updateNombreQuery, [nombre, tipo, organicoId]);

    const deleteRangosQuery = `
      DELETE FROM rango_organico 
      WHERE id_organico = $1
    `;

    await query(deleteRangosQuery, [organicoId]);

    for (const rango of rangos) {
      const insertRangoQuery = `
        INSERT INTO rango_organico (
          id_organico,
          precio_compra,
          precio_venta,
          inicio,
          fin
        ) VALUES ($1, $2, $3, $4, $5)
        RETURNING id_rango_organico
      `;

      const rangoResult = await query(insertRangoQuery, [
        organicoId,
        rango.precioCompra,
        rango.precioVenta,
        rango.esferaInicio,
        rango.esferaFin
      ]);

      rango.id = String(rangoResult.rows[0].id_rango_organico);
    }

    console.log("Total de rangos actualizados:", rangos.length);

    return {
      id: String(organicoId),
      nombre,
      tipo,
      estado: 'activo',
      rangos
    };
  } catch (error) {
    console.error("Error en updateOrganico:", error);
    throw new Error(error.message || "Error al actualizar el orgánico");
  }
});

const deleteOrganico = async (userId, userRole, organicoId) => {
  try {
    console.log("=== deleteOrganico Service ===");
    console.log("organicoId:", organicoId);

    // Verificar que el orgánico existe y está activo
    const checkQuery = `
      SELECT id_organico 
      FROM organico 
      WHERE id_organico = $1 AND estado = 'activo'${FILTRO_NEGOCIO}
    `;

    const checkResult = await query(checkQuery, [organicoId, userRole === 'Spider Admin', userId]);

    if (checkResult.rows.length === 0) {
      throw new Error("Orgánico no encontrado o ya fue eliminado");
    }

    // SOLO SOFT DELETE - Actualizar estado a 'eliminado' sin verificar uso en lentes
    const deleteQuery = `
      UPDATE organico 
      SET estado = 'eliminado' 
      WHERE id_organico = $1
    `;

    await query(deleteQuery, [organicoId]);

    console.log("Orgánico marcado como eliminado:", organicoId);

    return { success: true };
  } catch (error) {
    console.error("Error en deleteOrganico:", error);
    throw new Error(error.message || "Error al eliminar el orgánico");
  }
};

module.exports = {
  getOrganicos,
  createOrganico,
  updateOrganico,
  deleteOrganico
};