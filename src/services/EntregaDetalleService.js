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

  const [pagos, medidas, lentes, pedidosInfo] = await Promise.all([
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
      `SELECT
         ep.id_pedido, l.id_lente, l.tipo_lente, o.nombre_organico,
         l.id_montura, l.id_franela, l.id_estuche,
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
    // Medidas e indicaciones guardadas en la propia venta, y teléfonos de la tienda.
    query(
      `SELECT p.id_pedido, p.medidas AS medidas_venta, p.intermedio, p.observacion,
              p.sub_total, p.descuento, p.motivo_descripcion,
              t.telefono_fijo AS tienda_telefono_fijo, t.celulares_extra AS tienda_celulares_extra
       FROM pedido p INNER JOIN tienda t ON t.id_tienda = p.id_tienda
       WHERE p.id_pedido = ANY($1::int[])`,
      [pedidos]
    ),
  ]);

  const pagosPorPedido = new Map();
  for (const row of pagos.rows) {
    if (!pagosPorPedido.has(row.id_pedido)) pagosPorPedido.set(row.id_pedido, []);
    pagosPorPedido.get(row.id_pedido).push(mapPago(row));
  }
  const medidaPorPersona = new Map(medidas.rows.map((r) => [r.id_persona, r]));
  const lentesPorPedido = new Map();
  for (const r of lentes.rows) {
    if (!lentesPorPedido.has(r.id_pedido)) lentesPorPedido.set(r.id_pedido, []);
    lentesPorPedido.get(r.id_pedido).push(r);
  }
  const infoPorPedido = new Map(pedidosInfo.rows.map((r) => [r.id_pedido, r]));

  return filas.map((fila) => ({
    ...fila,
    ...(medidaPorPersona.get(fila.id_persona) || {}),
    // El primer lente se mantiene en la fila (campos usados por las listas).
    ...((lentesPorPedido.get(fila.id_pedido) || [])[0] || {}),
    ...(infoPorPedido.get(fila.id_pedido) || {}),
    lentes_pedido: lentesPorPedido.get(fila.id_pedido) || [],
    pagos: pagosPorPedido.get(fila.id_pedido) || [],
  }));
};

/** Datos para imprimir y entregar: todos los lentes, medidas de la venta, intermedio y teléfonos. */
const datosImpresion = (row) => ({
  lentes: (row.lentes_pedido || []).map((l) => ({
    id: String(l.id_lente),
    tipo: l.tipo_lente || "Lejos",
    organico: l.nombre_organico || "",
    montura: l.nombre_montura || "",
    franelaId: l.id_franela ? String(l.id_franela) : "",
    estucheId: l.id_estuche ? String(l.id_estuche) : "",
    franela: l.franela_nombre || "",
    estuche: l.estuche_nombre || "",
    total: parseFloat(l.total_lente || 0),
  })),
  intermedio: !!row.intermedio,
  observacion: row.observacion || "",
  subtotal: parseFloat(row.sub_total ?? row.total_pedido ?? 0),
  descuento: parseFloat(row.descuento || 0),
  motivoDescuento: row.motivo_descripcion || "",
  tiendaTelefonoFijo: row.tienda_telefono_fijo || "",
  tiendaCelularesExtra: Array.isArray(row.tienda_celulares_extra) ? row.tienda_celulares_extra : [],
  ...(row.medidas_venta ? { medidas: normalizarMedidasVenta(row.medidas_venta) } : {}),
});

const ojo = (o) => ({ esfera: o?.esfera || "", cilindro: o?.cilindro || "", eje: o?.eje || "", av: "" });
const normalizarMedidasVenta = (m) => ({
  lejosDerecho: ojo(m.lejosDerecho),
  lejosIzquierdo: ojo(m.lejosIzquierdo),
  cercaDerecho: ojo(m.cercaDerecho),
  cercaIzquierdo: ojo(m.cercaIzquierdo),
  dip: m.dip || "",
  add: m.add || "",
});

module.exports = { agregarDetalles, datosImpresion, normalizarMedidasVenta };
