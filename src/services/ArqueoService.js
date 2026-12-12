// Arqueo de caja diario: ingresos, egresos, QR, efectivo entregado y diferencia.
// Uno vigente por tienda y día; el administrador puede anularlo si se hizo por error.
const { query } = require("../../db");

const HOY = "(NOW() AT TIME ZONE 'America/La_Paz')::date";
const centavos = (v) => Math.round(Number(v || 0) * 100);
const bs = (c) => c / 100;
const esFecha = (f) => typeof f === "string" && /^\d{4}-\d{2}-\d{2}$/.test(f);

const hoyBolivia = async () => (await query(`SELECT ${HOY}::text AS d`)).rows[0].d;

/** Calcula el arqueo de una tienda en un día, sin guardarlo. */
const calcularArqueo = async (tiendaId, fecha) => {
  if (!esFecha(fecha)) throw new Error("Fecha inválida");
  const id = parseInt(tiendaId);

  const [pagos, manuales] = await Promise.all([
    // Pagos del día: cada uno con su origen y si el pedido tiene lentes (orden) o no (venta directa).
    query(
      `SELECT v.monto_pagado, v.monto_efectivo, v.monto_qr, v.origen, p.codigo_pedido,
              EXISTS (
                SELECT 1 FROM entrega_pendiente ep
                INNER JOIN entrega_detalle_lente edl ON edl.id_entrega_pendiente = ep.id_entrega_pendiente
                WHERE ep.id_pedido = p.id_pedido
              ) AS con_lentes
       FROM venta v
       INNER JOIN pedido p ON p.id_pedido = v.id_pedido
       WHERE p.id_tienda = $1 AND v.fecha_hora::date = $2::date
       ORDER BY v.fecha_hora, v.id_venta`,
      [id, fecha]
    ),
    // Todo lo registrado a mano en caja (apertura, ingresos y egresos sin venta).
    query(
      `SELECT tc.tipo_movimiento, tc.monto, tc.descripcion
       FROM transaccion_caja tc
       INNER JOIN caja c ON c.id_caja = tc.id_caja
       WHERE c.id_tienda = $1 AND tc.fecha::date = $2::date
         AND tc.id_venta IS NULL AND tc.tipo_movimiento IN ('apertura', 'ingreso', 'egreso')
       ORDER BY tc.fecha, tc.id_transaccion_caja`,
      [id, fecha]
    ),
  ]);

  let ordenes = 0, entregadas = 0, directa = 0, qr = 0;
  const detalleQr = [];
  for (const p of pagos.rows) {
    const monto = centavos(p.monto_pagado);
    if (!p.con_lentes) directa += monto;
    else if (p.origen === "ENTREGA") entregadas += monto;
    else ordenes += monto;
    const q = centavos(p.monto_qr);
    if (q > 0) {
      qr += q;
      detalleQr.push({ codigo: p.codigo_pedido, monto: bs(q) });
    }
  }

  const ingresosManuales = [];
  const egresos = [];
  for (const m of manuales.rows) {
    const linea = {
      concepto: m.descripcion || (m.tipo_movimiento === "apertura" ? "APERTURA DE CAJA" : "SIN DESCRIPCIÓN"),
      monto: bs(centavos(m.monto)),
    };
    if (m.tipo_movimiento === "egreso") egresos.push(linea);
    else if (centavos(m.monto) > 0) ingresosManuales.push(linea);
  }

  const ingresos = [
    { concepto: "A CUENTA ÓRDENES", monto: bs(ordenes) },
    { concepto: "ÓRDENES ENTREGADAS", monto: bs(entregadas) },
    { concepto: "VENTA DIRECTA", monto: bs(directa) },
    ...ingresosManuales,
  ];
  const totalIngresos = ingresos.reduce((s, l) => s + centavos(l.monto), 0);
  const totalEgresos = egresos.reduce((s, l) => s + centavos(l.monto), 0);

  return {
    fecha,
    ingresos,
    egresos,
    totalIngresos: bs(totalIngresos),
    totalEgresos: bs(totalEgresos),
    saldoTotal: bs(totalIngresos - totalEgresos),
    qr: bs(qr),
    detalleQr,
  };
};

const mapArqueo = (r) => ({
  id: String(r.id_arqueo),
  tiendaId: String(r.id_tienda),
  fecha: r.fecha_texto,
  ...r.detalle,
  totalIngresos: parseFloat(r.total_ingresos),
  totalEgresos: parseFloat(r.total_egresos),
  saldoTotal: parseFloat(r.saldo_total),
  efectivoEntregado: parseFloat(r.efectivo_entregado),
  qr: parseFloat(r.qr),
  totalEntregado: parseFloat(r.total_entregado),
  diferencia: parseFloat(r.diferencia),
  motivoDiferencia: r.motivo_diferencia || "",
  usuario: r.usuario || "",
  creado: r.creado,
  estado: r.estado,
});

const SELECT_ARQUEO = `
  SELECT a.*, a.fecha::text AS fecha_texto, u.usuario
  FROM arqueo_caja a LEFT JOIN usuario u ON u.id_usuario = a.id_usuario`;

/** Guarda el arqueo del día. Llamar dentro de la transacción del cierre de caja. */
const crearArqueo = async ({ tiendaId, userId, efectivoEntregado, motivoDiferencia }) => {
  const fecha = await hoyBolivia();
  const existe = await query(
    "SELECT 1 FROM arqueo_caja WHERE id_tienda = $1 AND fecha = $2 AND estado = 'VIGENTE'",
    [parseInt(tiendaId), fecha]
  );
  if (existe.rows.length > 0) {
    throw new Error("El arqueo de hoy ya fue hecho. Si fue un error, el administrador puede anularlo.");
  }

  const efectivo = centavos(efectivoEntregado);
  if (!Number.isFinite(efectivo) || efectivo < 0) throw new Error("Efectivo entregado inválido");

  const a = await calcularArqueo(tiendaId, fecha);
  const totalEntregado = efectivo + centavos(a.qr);
  const diferencia = totalEntregado - centavos(a.saldoTotal);
  const motivo = String(motivoDiferencia || "").trim();
  if (diferencia !== 0 && !motivo) throw new Error("Hay diferencia: escribe el motivo");

  const { rows } = await query(
    `INSERT INTO arqueo_caja (
       id_tienda, fecha, total_ingresos, total_egresos, saldo_total, efectivo_entregado,
       qr, total_entregado, diferencia, motivo_diferencia, detalle, id_usuario
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id_arqueo`,
    [
      parseInt(tiendaId), fecha, a.totalIngresos, a.totalEgresos, a.saldoTotal, bs(efectivo),
      a.qr, bs(totalEntregado), bs(diferencia), motivo || null,
      JSON.stringify({ ingresos: a.ingresos, egresos: a.egresos, detalleQr: a.detalleQr }),
      parseInt(userId),
    ]
  );
  return obtenerArqueo(rows[0].id_arqueo);
};

const obtenerArqueo = async (idArqueo) => {
  const { rows } = await query(`${SELECT_ARQUEO} WHERE a.id_arqueo = $1`, [parseInt(idArqueo)]);
  return rows[0] ? mapArqueo(rows[0]) : null;
};

/** El arqueo vigente del día, o el cálculo del día si aún no se hizo. */
const arqueoDelDia = async (tiendaId, fecha) => {
  const dia = fecha || (await hoyBolivia());
  if (!esFecha(dia)) throw new Error("Fecha inválida");
  const { rows } = await query(
    `${SELECT_ARQUEO} WHERE a.id_tienda = $1 AND a.fecha = $2 AND a.estado = 'VIGENTE'`,
    [parseInt(tiendaId), dia]
  );
  if (rows[0]) return { hecho: true, arqueo: mapArqueo(rows[0]) };
  return { hecho: false, arqueo: await calcularArqueo(tiendaId, dia) };
};

const anularArqueo = async (idArqueo, userId, motivo) => {
  const { rows } = await query(
    `UPDATE arqueo_caja
     SET estado = 'ANULADO', anulado_por = $2, fecha_anulacion = TIMEZONE('America/La_Paz', NOW()),
         motivo_anulacion = $3
     WHERE id_arqueo = $1 AND estado = 'VIGENTE'
     RETURNING id_tienda`,
    [parseInt(idArqueo), parseInt(userId), String(motivo || "").trim() || null]
  );
  if (rows.length === 0) throw new Error("El arqueo no existe o ya fue anulado");
  return rows[0];
};

/** Tienda del arqueo, para verificar el acceso del usuario. */
const tiendaDeArqueo = async (idArqueo) =>
  (await query("SELECT id_tienda FROM arqueo_caja WHERE id_arqueo = $1", [parseInt(idArqueo)])).rows[0]?.id_tienda;

module.exports = { calcularArqueo, crearArqueo, arqueoDelDia, anularArqueo, obtenerArqueo, tiendaDeArqueo, hoyBolivia };
