// src/services/EntregaDetalleService.js
// Carga en bloque pagos, medidas y lentes de una lista de entregas.
// Evita 3 consultas por fila, necesario ahora que los pendientes se listan siempre.
const { query } = require("../../db");

const mapPago = (row) => {
  const pago = {
    monto: parseFloat(row.monto || 0),
    metodo: row.metodo || "Efectivo",
    fecha: row.fecha ? new Date(row.fecha).toLocaleDateString("es-BO") : "",
    registradoPor: row.registrado_por || "Sistema",
  };
  if (row.metodo === "Mixto") {
    pago.detalleMixto = {
      qr: parseFloat(row.monto_qr || 0),
      efectivo: parseFloat(row.monto_efectivo || 0),
    };
  }
  return pago;
};

const agregarDetalles = async (filas) => {
  if (filas.length === 0) return [];
  const pedidos = filas.map((f) => f.id_pedido);
  const personas = [...new Set(filas.map((f) => f.id_persona))];

  const [pagos, medidas, lentes] = await Promise.all([
    query(
      `SELECT v.id_pedido, v.monto_pagado AS monto, v.metodo_pago AS metodo,
              v.monto_efectivo, v.monto_qr, v.fecha_hora AS fecha, u.usuario AS registrado_por
       FROM venta v
       LEFT JOIN usuario u ON v.id_usuario = u.id_usuario
       WHERE v.id_pedido = ANY($1::int[])
       ORDER BY v.fecha_hora ASC, v.id_venta ASC`,
      [pedidos]
    ),
    query(
      `SELECT DISTINCT ON (id_persona)
         id_persona,
         lejos_od_esfera, lejos_od_cilindro, lejos_od_eje,
         lejos_oi_esfera, lejos_oi_cilindro, lejos_oi_eje,
         cerca_od_esfera, cerca_od_cilindro, cerca_od_eje,
         cerca_oi_esfera, cerca_oi_cilindro, cerca_oi_eje,
         dip, add_medida, nota, fecha_medida
       FROM medida
       WHERE id_persona = ANY($1::int[])
       ORDER BY id_persona, fecha_medida DESC NULLS LAST, id_medida DESC`,
      [personas]
    ),
    query(
      `SELECT DISTINCT ON (ep.id_pedido)
         ep.id_pedido, l.tipo_lente, o.nombre_organico,
         m.nombre_material AS nombre_montura,
         m2.nombre_material AS franela_nombre,
         m3.nombre_material AS estuche_nombre,
         edl.total AS total_lente
       FROM entrega_pendiente ep
       INNER JOIN entrega_detalle_lente edl ON edl.id_entrega_pendiente = ep.id_entrega_pendiente
       INNER JOIN lente l ON edl.id_lente = l.id_lente
       LEFT JOIN organico o ON l.id_organico = o.id_organico
       LEFT JOIN material m ON l.id_montura = m.id_material
       LEFT JOIN material m2 ON l.id_franela = m2.id_material
       LEFT JOIN material m3 ON l.id_estuche = m3.id_material
       WHERE ep.id_pedido = ANY($1::int[])
       ORDER BY ep.id_pedido, edl.id_entrega_detalle_lente`,
      [pedidos]
    ),
  ]);

  const pagosPorPedido = new Map();
  for (const row of pagos.rows) {
    if (!pagosPorPedido.has(row.id_pedido)) pagosPorPedido.set(row.id_pedido, []);
    pagosPorPedido.get(row.id_pedido).push(mapPago(row));
  }
  const medidaPorPersona = new Map(medidas.rows.map((r) => [r.id_persona, r]));
  const lentePorPedido = new Map(lentes.rows.map((r) => [r.id_pedido, r]));

  return filas.map((fila) => ({
    ...fila,
    ...(medidaPorPersona.get(fila.id_persona) || {}),
    ...(lentePorPedido.get(fila.id_pedido) || {}),
    pagos: pagosPorPedido.get(fila.id_pedido) || [],
  }));
};

module.exports = { agregarDetalles };
