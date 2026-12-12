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

const registrarPagoPedido = (idEntrega, pagoData, registradoPor, { negocioId, userId }, origen = "ABONO") =>
  withTransaction(async () => {
    const pago = validarPago(pagoData);
    const pedido = await bloquearEntrega(idEntrega, negocioId);
    const total = centavos(pedido.total || 0);

    const pagado = await query(
      "SELECT COALESCE(SUM(monto_pagado), 0) AS total FROM venta WHERE id_pedido = $1",
      [pedido.id_pedido]
    );
    const nuevoPagado = centavos(pagado.rows[0].total) + pago.monto;

    if (nuevoPagado > total) {
      throw new Error(
        `El monto total pagado (${(nuevoPagado / 100).toFixed(2)}) excede el total del pedido (${(total / 100).toFixed(2)})`
      );
    }

    const estado = nuevoPagado === total ? "Completo" : "Parcial";
    const saldo = (total - nuevoPagado) / 100;

    const venta = await query(
      `INSERT INTO venta (
         id_pedido, id_usuario, monto_pagado, metodo_pago, monto_efectivo, monto_qr, descripcion, origen
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id_venta`,
      [
        pedido.id_pedido, parseInt(userId), pago.monto / 100, pago.metodo,
        pago.efectivo / 100, pago.qr / 100, `Pago registrado por ${registradoPor}`, origen,
      ]
    );

    await query("UPDATE pedido SET estado_pago = $1 WHERE id_pedido = $2", [estado, pedido.id_pedido]);

    const actualizado = await query(
      `UPDATE pago_pendiente SET monto_pagado = $1, saldo_pendiente = $2, estado_pago = $3
       WHERE id_pedido = $4`,
      [nuevoPagado / 100, saldo, estado, pedido.id_pedido]
    );
    if (actualizado.rowCount === 0) {
      await query(
        `INSERT INTO pago_pendiente (id_pedido, total, monto_pagado, saldo_pendiente, estado_pago)
         VALUES ($1, $2, $3, $4, $5)`,
        [pedido.id_pedido, total / 100, nuevoPagado / 100, saldo, estado]
      );
    }

    if (pago.efectivo > 0) {
      await ingresarEfectivo(
        pedido.id_tienda, parseInt(userId), pago.efectivo,
        venta.rows[0].id_venta, "Pago en efectivo registrado"
      );
    }
  });

/**
 * Marca como entregado. Si llega `pago`, lo cobra en la misma transacción.
 * `accesorios`: [{ idLente, franelaId, estucheId }]; se guardan en cada lente
 * y se descuentan del stock al entregar (no al vender).
 */
const entregarPedido = (idEntrega, userInfo, pago = null, accesorios = []) =>
  withTransaction(async () => {
    const entrega = await bloquearEntrega(idEntrega, userInfo.negocioId);
    if (entrega.estado_entrega === "Entregado") {
      throw new Error("Esta entrega ya fue marcada como entregada");
    }

    if (pago) {
      await registrarPagoPedido(idEntrega, pago, userInfo.username || "Usuario", userInfo, "ENTREGA");
    }

    for (const a of Array.isArray(accesorios) ? accesorios : []) {
      const idLente = parseInt(a?.idLente);
      if (!Number.isInteger(idLente)) continue;
      const lente = await query(
        `SELECT l.id_lente, l.id_franela, l.id_estuche
         FROM lente l
         INNER JOIN entrega_detalle_lente edl ON edl.id_lente = l.id_lente
         WHERE l.id_lente = $1 AND edl.id_entrega_pendiente = $2
         FOR UPDATE OF l`,
        [idLente, entrega.id_entrega_pendiente]
      );
      if (lente.rows.length === 0) throw new Error("El lente no pertenece a esta entrega");

      const piezas = [
        ["FRANELA", "id_franela", a.franelaId],
        ["ESTUCHE", "id_estuche", a.estucheId],
      ];
      for (const [tipo, columna, valor] of piezas) {
        if (!valor || lente.rows[0][columna]) continue; // vacío o ya asignado (ventas antiguas)
        const idMaterial = await materialDeTipo(valor, userInfo.negocioId, tipo);
        if (!idMaterial) throw new Error(`${tipo === "FRANELA" ? "La franela" : "El estuche"} elegido no existe`);
        await query(`UPDATE lente SET ${columna} = $1 WHERE id_lente = $2`, [idMaterial, idLente]);
        await moverStock({
          idMaterial, tiendaId: entrega.id_tienda, delta: -1, userId: userInfo.userId,
          motivo: "ENTREGA", idPedido: entrega.id_pedido,
        });
      }
    }

    await query(
      `UPDATE entrega_pendiente
       SET estado_entrega = 'Entregado',
           fecha_entrega = TIMEZONE('America/La_Paz', NOW()),
           id_usuario = $1
       WHERE id_entrega_pendiente = $2`,
      [parseInt(userInfo.userId), entrega.id_entrega_pendiente]
    );
  });

module.exports = { centavos, ingresarEfectivo, registrarPagoPedido, entregarPedido };
