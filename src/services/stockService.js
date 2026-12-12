// Cambios de stock por venta, entrega o anulación, siempre con su movimiento
// (para el reporte de entradas y salidas).
const { query } = require("../../db");

/**
 * Suma (delta > 0) o resta (delta < 0) stock de un material en una tienda.
 * Sin registro o con stock NULL, el material no controla stock: no hace nada.
 * Debe llamarse dentro de una transacción.
 */
const moverStock = async ({ idMaterial, tiendaId, delta, userId, motivo, idPedido = null, descripcion = null }) => {
  const { rows } = await query(
    `SELECT id_material_tienda, stock FROM material_tienda
     WHERE id_material = $1 AND id_tienda = $2
     FOR UPDATE`,
    [parseInt(idMaterial), parseInt(tiendaId)]
  );
  if (rows.length === 0 || rows[0].stock === null) return false;

  const anterior = parseInt(rows[0].stock) || 0;
  const nuevo = anterior + delta;
  if (nuevo < 0) {
    const nombre = await query("SELECT nombre_material FROM material WHERE id_material = $1", [parseInt(idMaterial)]);
    throw new Error(
      `Stock insuficiente de ${nombre.rows[0]?.nombre_material || "un producto"} (disponible: ${anterior}, requerido: ${-delta})`
    );
  }

  await query("UPDATE material_tienda SET stock = $1 WHERE id_material_tienda = $2", [nuevo, rows[0].id_material_tienda]);
  await query(
    `INSERT INTO movimientos_stock (
       id_material_tienda, id_usuario, cantidad_anterior, cantidad_nueva, cantidad_modificada,
       tipo, motivo, id_pedido, descripcion
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      rows[0].id_material_tienda, parseInt(userId), anterior, nuevo, delta,
      delta >= 0 ? "ENTRADA" : "SALIDA", motivo, idPedido, descripcion,
    ]
  );
  return true;
};

/** Comprueba que el material sea del negocio y del tipo indicado (MONTURA, FRANELA, ESTUCHE). */
const materialDeTipo = async (idMaterial, negocioId, tipo) => {
  if (!idMaterial) return null;
  const { rows } = await query(
    `SELECT m.id_material
     FROM material m
     INNER JOIN tipo_material tm ON m.id_tipo_material = tm.id_tipo_material
     WHERE m.id_material = $1 AND m.id_negocio = $2 AND UPPER(tm.nombre_tipo_material) = $3`,
    [parseInt(idMaterial), parseInt(negocioId), tipo]
  );
  return rows[0]?.id_material ?? null;
};

module.exports = { moverStock, materialDeTipo };
