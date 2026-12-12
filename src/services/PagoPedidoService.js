// src/services/PagoPedidoService.js
// Única implementación de "cobrar un pedido". La usan Pagos Pendientes,
// Entregas Pendientes y la entrega con cobro simultáneo.
const { query, withTransaction } = require("../../db");
const { moverStock, materialDeTipo } = require("./stockService");

// Los importes se comparan en centavos: 0.1 + 0.2 no es 0.3 en coma flotante.
const centavos = (valor) => Math.round(Number(valor) * 100);

const validarPago = (pago) => {
  const metodo = pago?.metodo;
  const monto = centavos(pago?.monto);

  if (!Number.isFinite(monto) || monto <= 0) {
    throw new Error("El monto debe ser mayor a 0");
  }

  if (metodo === "Efectivo") return { metodo, monto, efectivo: monto, qr: 0 };
  if (metodo === "QR") return { metodo, monto, efectivo: 0, qr: monto };
  if (metodo !== "Mixto") throw new Error("Método de pago inválido");

  const efectivo = centavos(pago.detalleMixto?.efectivo);
  const qr = centavos(pago.detalleMixto?.qr);
  if (!(efectivo > 0) || !(qr > 0)) {
    throw new Error("Para pago mixto, ambos montos (QR y Efectivo) deben ser mayores a 0");
  }
  if (efectivo + qr !== monto) {
    throw new Error("La suma de QR y Efectivo no coincide con el monto del pago");
  }
  return { metodo, monto, efectivo, qr };
};

/** Suma efectivo a la caja de la tienda. Debe llamarse dentro de una transacción. */
const ingresarEfectivo = async (tiendaId, userId, efectivo, idVenta, descripcion) => {
  // Suma a la caja abierta y registra el movimiento en un solo viaje a la base.
  const { rows } = await query(
    `WITH c AS (
       UPDATE caja SET total = ROUND(total + $2::numeric / 100, 2)
        WHERE id_tienda = $1 AND estado = 'abierta'
        RETURNING id_caja, total
     )
     INSERT INTO transaccion_caja (
       id_caja, id_usuario, monto_nuevo, monto_anterior, monto,
       tipo_movimiento, descripcion, id_venta
     )
     SELECT c.id_caja, $3, c.total, ROUND(c.total - $2::numeric / 100, 2), $2::numeric / 100, 'ingreso', $4, $5
       FROM c
     RETURNING id_caja`,
    [tiendaId, efectivo, userId, descripcion, idVenta]
  );
  if (rows.length > 0) return;
  // No se registró: ¿no hay caja o está cerrada?
  const caja = await query("SELECT estado FROM caja WHERE id_tienda = $1", [tiendaId]);
  if (caja.rows.length === 0) throw new Error("No se encontró caja para la tienda");
  throw new Error("La caja de la tienda está cerrada. No se pueden registrar pagos en efectivo.");
};

/** Bloquea la entrega y su pedido para que dos operaciones no se pisen. */
const bloquearEntrega = async (idEntrega, negocioId) => {
  const { rows } = await query(
    `SELECT ep.id_entrega_pendiente, ep.estado_entrega, p.id_pedido, p.id_tienda, p.total
     FROM entrega_pendiente ep
     INNER JOIN pedido p ON ep.id_pedido = p.id_pedido
     INNER JOIN tienda t ON p.id_tienda = t.id_tienda
     WHERE ep.id_entrega_pendiente = $1 AND t.id_negocio = $2
     FOR UPDATE OF ep, p`,
    [parseInt(idEntrega), parseInt(negocioId)]
  );
  if (rows.length === 0) throw new Error("Entrega no encontrada");
  return rows[0];
};

const registrarPagoPedido = async (idEntrega, pagoData, registradoPor, { negocioId, userId }, origen = "ABONO") => {
  const pago = validarPago(pagoData);
  // Bloqueo, suma de pagos, venta, pago pendiente y caja: todo dentro de la base.
  await query("SELECT fn_registrar_pago($1, $2, $3, $4, $5, $6, $7, $8, $9)", [
    parseInt(idEntrega), parseInt(negocioId), parseInt(userId), pago.monto / 100, pago.metodo,
    pago.efectivo / 100, pago.qr / 100, `Pago registrado por ${registradoPor}`, origen,
  ]);
};

/**
 * Marca como entregado. Si llega `pago`, lo cobra en la misma transacción.
 * `accesorios`: [{ idLente, franelaId, estucheId }]; se guardan en cada lente
 * y se descuentan del stock al entregar (no al vender).
 */
const entregarPedido = async (idEntrega, userInfo, pago = null, accesorios = []) => {
  const p = pago ? validarPago(pago) : null;
  await query("SELECT fn_entregar_pedido($1::jsonb)", [JSON.stringify({
    idEntrega: parseInt(idEntrega), negocioId: parseInt(userInfo.negocioId), userId: parseInt(userInfo.userId),
    pago: p ? {
      monto: p.monto / 100, metodo: p.metodo, efectivo: p.efectivo / 100, qr: p.qr / 100,
      descripcion: `Pago registrado por ${userInfo.username || "Usuario"}`,
    } : null,
    accesorios: (Array.isArray(accesorios) ? accesorios : []).map((a) => ({
      idLente: a?.idLente ?? null, franelaId: a?.franelaId ? String(a.franelaId) : "", estucheId: a?.estucheId ? String(a.estucheId) : "",
    })),
  })]);
};

module.exports = { centavos, ingresarEfectivo, registrarPagoPedido, entregarPedido };
