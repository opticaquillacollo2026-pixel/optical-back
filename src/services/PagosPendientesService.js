// src/services/PagosPendientesService.js
const { query } = require("../../db");
const { agregarDetalles } = require("./EntregaDetalleService");
const { registrarPagoPedido } = require("./PagoPedidoService");

// ============================================
// MAPEO DE DATOS
// ============================================

const mapEntregaToFrontend = (row, pagos = []) => {
  const medidas = {
    lejosDerecho: {
      esfera: row.lejos_od_esfera || "",
      cilindro: row.lejos_od_cilindro || "",
      eje: row.lejos_od_eje || "",
      av: ""
    },
    lejosIzquierdo: {
      esfera: row.lejos_oi_esfera || "",
      cilindro: row.lejos_oi_cilindro || "",
      eje: row.lejos_oi_eje || "",
      av: ""
    },
    cercaDerecho: {
      esfera: row.cerca_od_esfera || "",
      cilindro: row.cerca_od_cilindro || "",
      eje: row.cerca_od_eje || "",
      av: ""
    },
    cercaIzquierdo: {
      esfera: row.cerca_oi_esfera || "",
      cilindro: row.cerca_oi_cilindro || "",
      eje: row.cerca_oi_eje || "",
      av: ""
    },
    dip: row.dip || "",
    add: row.add_medida || ""
  };

  const accesorios = {
    franela: row.franela_nombre || "",
    estuche: row.estuche_nombre || ""
  };

  return {
    id: row.id_entrega_pendiente?.toString(),
    ventaId: row.codigo_pedido || "",
    clientName: `${row.nombre || ''} ${row.apellido || ''}`.trim() || "Cliente",
    clientPhone: row.celular || "",
    sistemaLente: row.tipo_lente || "Lejos",
    materialName: row.nombre_organico || "Sin material",
    frameName: row.nombre_montura || "",
    total: parseFloat(row.total_pedido || 0),
    montoPagado: parseFloat(row.monto_pagado || 0),
    estadoEntrega: row.estado_entrega || "Pendiente",
    estadoPago: row.estado_pago || "Pendiente",
    fechaVenta: row.fecha_pedido ? new Date(row.fecha_pedido).toLocaleDateString('es-BO') : "",
    fechaVentaRaw: row.fecha_pedido || "",
    fechaEntregaEstimada: row.fecha_entrega_estimada || "",
    vendedor: row.vendedor || "",
    // ✅ CORREGIDO: usuario_registro viene del LEFT JOIN usuario
    registradoPor: row.usuario_registro || row.registrado_por || "",
    pagos: pagos,
    tiendaId: row.id_tienda?.toString() || "",
    tiendaNombre: row.nombre_tienda || "",
    tiendaCelular: row.tienda_celular || "",
    medidas: medidas,
    accesorios: accesorios
  };
};

// ============================================
// FUNCIÓN PARA OBTENER PAGOS DE UNA ENTREGA
// ============================================

const getPagosByEntregaId = async (idPedido) => {
  try {
    const result = await query(
      `
      SELECT 
        v.id_venta,
        v.monto_pagado as monto,
        v.metodo_pago as metodo,
        v.monto_efectivo,
        v.monto_qr,
        v.fecha_hora as fecha,
        u.usuario as registrado_por
      FROM venta v
      LEFT JOIN usuario u ON v.id_usuario = u.id_usuario
      WHERE v.id_pedido = $1
      ORDER BY v.fecha_hora ASC
      `,
      [idPedido]
    );

    return result.rows.map(row => {
      const pago = {
        monto: parseFloat(row.monto || 0),
        metodo: row.metodo || "Efectivo",
        fecha: row.fecha ? new Date(row.fecha).toLocaleDateString('es-BO') : "",
        registradoPor: row.registrado_por || "Sistema"
      };

      if (row.metodo === "Mixto") {
        pago.detalleMixto = {
          qr: parseFloat(row.monto_qr || 0),
          efectivo: parseFloat(row.monto_efectivo || 0)
        };
      }

      return pago;
    });
  } catch (error) {
    console.error("Error getting pagos by entrega:", error);
    return [];
  }
};

// ============================================
// FUNCIÓN PARA OBTENER LA MEDIDA MÁS RECIENTE DEL CLIENTE
// ============================================

const getMedidaMasRecienteByClienteId = async (clientId) => {
  try {
    const result = await query(
      `
      SELECT 
        lejos_od_esfera, lejos_od_cilindro, lejos_od_eje,
        lejos_oi_esfera, lejos_oi_cilindro, lejos_oi_eje,
        cerca_od_esfera, cerca_od_cilindro, cerca_od_eje,
        cerca_oi_esfera, cerca_oi_cilindro, cerca_oi_eje,
        dip, add_medida, nota, fecha_medida
      FROM medida
      WHERE id_persona = $1
      ORDER BY fecha_medida DESC NULLS LAST, id_medida DESC
      LIMIT 1
      `,
      [clientId]
    );

    if (result.rows.length === 0) return null;
    return result.rows[0];
  } catch (error) {
    console.error("Error getting medida más reciente:", error);
    return null;
  }
};

// ============================================
// FUNCIÓN PARA APLICAR FILTROS DE FECHA
// ============================================

const getFechaBolivia = (valor) => {
  if (!valor) return null;

  // Una fecha de calendario no debe convertirse a UTC.
  if (typeof valor === "string" && /^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    return valor;
  }

  // Fecha/hora sin zona: conservar el día indicado por el calendario.
  if (typeof valor === "string" && /^\d{4}-\d{2}-\d{2}T/.test(valor) && !/(Z|[+-]\d{2}:?\d{2})$/i.test(valor)) {
    return valor.slice(0, 10);
  }

  const fecha = new Date(valor);
  if (Number.isNaN(fecha.getTime())) return null;

  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/La_Paz",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(fecha);

  const obtener = (tipo) => partes.find(parte => parte.type === tipo)?.value;
  return `${obtener("year")}-${obtener("month")}-${obtener("day")}`;
};

const applyDateFilters = (queryText, params, dateFilter) => {
  if (!dateFilter || dateFilter.type === "all") {
    return { queryText, params };
  }

  let filterQuery = "";
  const { type, specificDate, startDate, endDate } = dateFilter;
  const hoyBolivia = "(NOW() AT TIME ZONE 'America/La_Paz')::date";

  switch (type) {
    case "today": {
      filterQuery = ` AND (CASE WHEN pg_typeof(p.fecha_pedido) = 'timestamp with time zone'::regtype THEN (p.fecha_pedido::timestamptz AT TIME ZONE 'America/La_Paz')::date ELSE p.fecha_pedido::date END) = ${hoyBolivia}`;
      break;
    }
    case "yesterday": {
      filterQuery = ` AND (CASE WHEN pg_typeof(p.fecha_pedido) = 'timestamp with time zone'::regtype THEN (p.fecha_pedido::timestamptz AT TIME ZONE 'America/La_Paz')::date ELSE p.fecha_pedido::date END) = ${hoyBolivia} - 1`;
      break;
    }
    case "thisWeek": {
      filterQuery = ` AND (CASE WHEN pg_typeof(p.fecha_pedido) = 'timestamp with time zone'::regtype THEN (p.fecha_pedido::timestamptz AT TIME ZONE 'America/La_Paz')::date ELSE p.fecha_pedido::date END) >= DATE_TRUNC('week', ${hoyBolivia})::date
                      AND (CASE WHEN pg_typeof(p.fecha_pedido) = 'timestamp with time zone'::regtype THEN (p.fecha_pedido::timestamptz AT TIME ZONE 'America/La_Paz')::date ELSE p.fecha_pedido::date END) < (DATE_TRUNC('week', ${hoyBolivia}) + INTERVAL '7 days')::date`;
      break;
    }
    case "lastWeek": {
      filterQuery = ` AND (CASE WHEN pg_typeof(p.fecha_pedido) = 'timestamp with time zone'::regtype THEN (p.fecha_pedido::timestamptz AT TIME ZONE 'America/La_Paz')::date ELSE p.fecha_pedido::date END) >= (DATE_TRUNC('week', ${hoyBolivia}) - INTERVAL '7 days')::date
                      AND (CASE WHEN pg_typeof(p.fecha_pedido) = 'timestamp with time zone'::regtype THEN (p.fecha_pedido::timestamptz AT TIME ZONE 'America/La_Paz')::date ELSE p.fecha_pedido::date END) < DATE_TRUNC('week', ${hoyBolivia})::date`;
      break;
    }
    case "thisMonth": {
      filterQuery = ` AND (CASE WHEN pg_typeof(p.fecha_pedido) = 'timestamp with time zone'::regtype THEN (p.fecha_pedido::timestamptz AT TIME ZONE 'America/La_Paz')::date ELSE p.fecha_pedido::date END) >= DATE_TRUNC('month', ${hoyBolivia})::date
                      AND (CASE WHEN pg_typeof(p.fecha_pedido) = 'timestamp with time zone'::regtype THEN (p.fecha_pedido::timestamptz AT TIME ZONE 'America/La_Paz')::date ELSE p.fecha_pedido::date END) < (DATE_TRUNC('month', ${hoyBolivia}) + INTERVAL '1 month')::date`;
      break;
    }
    case "lastMonth": {
      filterQuery = ` AND (CASE WHEN pg_typeof(p.fecha_pedido) = 'timestamp with time zone'::regtype THEN (p.fecha_pedido::timestamptz AT TIME ZONE 'America/La_Paz')::date ELSE p.fecha_pedido::date END) >= (DATE_TRUNC('month', ${hoyBolivia}) - INTERVAL '1 month')::date
                      AND (CASE WHEN pg_typeof(p.fecha_pedido) = 'timestamp with time zone'::regtype THEN (p.fecha_pedido::timestamptz AT TIME ZONE 'America/La_Paz')::date ELSE p.fecha_pedido::date END) < DATE_TRUNC('month', ${hoyBolivia})::date`;
      break;
    }
    case "specific": {
      const fecha = getFechaBolivia(specificDate);
      if (fecha) {
        params.push(fecha);
        filterQuery = ` AND (CASE WHEN pg_typeof(p.fecha_pedido) = 'timestamp with time zone'::regtype THEN (p.fecha_pedido::timestamptz AT TIME ZONE 'America/La_Paz')::date ELSE p.fecha_pedido::date END) = $${params.length}::date`;
      }
      break;
    }
    case "range": {
      const inicio = getFechaBolivia(startDate);
      const fin = getFechaBolivia(endDate);
      if (inicio && fin) {
        params.push(inicio);
        const inicioIndex = params.length;
        params.push(fin);
        const finIndex = params.length;
        filterQuery = ` AND (CASE WHEN pg_typeof(p.fecha_pedido) = 'timestamp with time zone'::regtype THEN (p.fecha_pedido::timestamptz AT TIME ZONE 'America/La_Paz')::date ELSE p.fecha_pedido::date END) >= $${inicioIndex}::date AND (CASE WHEN pg_typeof(p.fecha_pedido) = 'timestamp with time zone'::regtype THEN (p.fecha_pedido::timestamptz AT TIME ZONE 'America/La_Paz')::date ELSE p.fecha_pedido::date END) < ($${finIndex}::date + 1)`;
      }
      break;
    }
  }

  if (filterQuery) {
    // La fecha solo acota lo ya terminado: los pendientes se muestran siempre.
    // El ámbito de negocio y tienda se mantiene.
    filterQuery = ` AND (p.estado_pago IN ('Pendiente', 'Parcial') OR (${filterQuery.replace(/^\s*AND\s+/i, "")}))`;
  }
  return { queryText: queryText + filterQuery, params };
};

// ============================================
// GET - OBTENER ENTREGAS CON SALDO PENDIENTE (CON FILTROS DE FECHA)
// ============================================

const getEntregasConSaldo = async (userInfo, dateFilter = null) => {
  try {
    const { negocioId, tiendaId, role } = userInfo;

    console.log("🔍 getEntregasConSaldo service - negocioId:", negocioId, "tiendaId:", tiendaId, "role:", role);

    if (!negocioId) {
      console.warn("⚠️ negocioId no proporcionado");
      return { conSaldo: [], completos: [] };
    }

    // ✅ CORREGIDO: LEFT JOIN usuario + usuario_registro
    let queryText = `
      SELECT 
        ep.id_entrega_pendiente,
        ep.estado_entrega,
        ep.fecha_entrega as fecha_entrega_estimada,
        p.id_pedido,
        p.codigo_pedido,
        p.fecha_pedido,
        p.total as total_pedido,
        p.estado_pago,
        p.id_tienda,
        per.id_persona,
        per.nombre,
        per.apellido,
        per.celular,
        t.nombre_tienda,
        t.celular AS tienda_celular,
        COALESCE(
          (SELECT SUM(v2.monto_pagado) FROM venta v2 WHERE v2.id_pedido = p.id_pedido),
          0
        ) as monto_pagado,
        u.usuario as usuario_registro
      FROM entrega_pendiente ep
      INNER JOIN pedido p ON ep.id_pedido = p.id_pedido
      INNER JOIN persona per ON p.id_cliente = per.id_persona
      INNER JOIN tienda t ON p.id_tienda = t.id_tienda
      LEFT JOIN usuario u ON ep.id_usuario = u.id_usuario
      WHERE t.id_negocio = $1
    `;

    const params = [parseInt(negocioId)];
    let paramIndex = 2;

    let tiendaParaFiltrar = null;

    if (role === "Vendedor" || role === "Medidor") {
      if (tiendaId && tiendaId !== 'todas') {
        tiendaParaFiltrar = tiendaId;
      }
    } else if (role === "Administrador" && tiendaId && tiendaId !== 'todas') {
      tiendaParaFiltrar = tiendaId;
    }

    if (tiendaParaFiltrar) {
      queryText += ` AND p.id_tienda = $${paramIndex}`;
      params.push(parseInt(tiendaParaFiltrar));
      paramIndex++;
    }

    const dateFilterResult = applyDateFilters(queryText, params, dateFilter);
    queryText = dateFilterResult.queryText;

    queryText += ` ORDER BY p.fecha_pedido DESC`;

    console.log("📝 Query getEntregasConSaldo:", queryText);
    console.log("📦 Params:", params);

    const result = await query(queryText, params);

    if (result.rows.length === 0) {
      return { conSaldo: [], completos: [] };
    }

    const conSaldo = [];
    const completos = [];

    for (const row of await agregarDetalles(result.rows)) {
      const entrega = mapEntregaToFrontend(row, row.pagos);

      if (row.estado_pago === "Completo") {
        completos.push(entrega);
      } else {
        conSaldo.push(entrega);
      }
    }

    return { conSaldo, completos };
  } catch (error) {
    console.error("Error en getEntregasConSaldo service:", error);
    throw new Error("Error al obtener las entregas");
  }
};

// ============================================
// GET - OBTENER TODAS LAS ENTREGAS (CON FILTROS DE FECHA)
// ============================================

const getEntregas = async (userInfo, dateFilter = null) => {
  try {
    const { negocioId, tiendaId, role } = userInfo;

    console.log("🔍 getEntregas service - negocioId:", negocioId, "tiendaId:", tiendaId, "role:", role);

    if (!negocioId) {
      console.warn("⚠️ negocioId no proporcionado");
      return { conSaldo: [], completos: [] };
    }

    // ✅ CORREGIDO: LEFT JOIN usuario + usuario_registro
    let queryText = `
      SELECT 
        ep.id_entrega_pendiente,
        ep.estado_entrega,
        ep.fecha_entrega as fecha_entrega_estimada,
        p.id_pedido,
        p.codigo_pedido,
        p.fecha_pedido,
        p.total as total_pedido,
        p.estado_pago,
        p.id_tienda,
        per.id_persona,
        per.nombre,
        per.apellido,
        per.celular,
        t.nombre_tienda,
        t.celular AS tienda_celular,
        COALESCE(
          (SELECT SUM(v2.monto_pagado) FROM venta v2 WHERE v2.id_pedido = p.id_pedido),
          0
        ) as monto_pagado,
        u.usuario as usuario_registro
      FROM entrega_pendiente ep
      INNER JOIN pedido p ON ep.id_pedido = p.id_pedido
      INNER JOIN persona per ON p.id_cliente = per.id_persona
      INNER JOIN tienda t ON p.id_tienda = t.id_tienda
      LEFT JOIN usuario u ON ep.id_usuario = u.id_usuario
      WHERE t.id_negocio = $1
    `;

    const params = [parseInt(negocioId)];
    let paramIndex = 2;

    let tiendaParaFiltrar = null;

    if (role === "Vendedor" || role === "Medidor") {
      if (tiendaId && tiendaId !== 'todas') {
        tiendaParaFiltrar = tiendaId;
      }
    } else if (role === "Administrador" && tiendaId && tiendaId !== 'todas') {
      tiendaParaFiltrar = tiendaId;
    }

    if (tiendaParaFiltrar) {
      queryText += ` AND p.id_tienda = $${paramIndex}`;
      params.push(parseInt(tiendaParaFiltrar));
      paramIndex++;
    }

    const dateFilterResult = applyDateFilters(queryText, params, dateFilter);
    queryText = dateFilterResult.queryText;

    queryText += ` ORDER BY p.fecha_pedido DESC`;

    console.log("📝 Query getEntregas:", queryText);
    console.log("📦 Params:", params);

    const result = await query(queryText, params);

    if (result.rows.length === 0) {
      return { conSaldo: [], completos: [] };
    }

    const conSaldo = [];
    const completos = [];

    for (const row of await agregarDetalles(result.rows)) {
      const entrega = mapEntregaToFrontend(row, row.pagos);

      if (row.estado_pago === "Completo") {
        completos.push(entrega);
      } else {
        conSaldo.push(entrega);
      }
    }

    return { conSaldo, completos };
  } catch (error) {
    console.error("Error en getEntregas service:", error);
    throw new Error("Error al obtener las entregas");
  }
};

// ============================================
// GET - OBTENER ENTREGA POR ID
// ============================================

const getEntregaById = async (id, userInfo) => {
  try {
    const { negocioId } = userInfo;

    console.log("🔍 getEntregaById service - id:", id);

    if (!negocioId) {
      console.warn("⚠️ negocioId no proporcionado");
      return null;
    }

    const idNum = parseInt(id);
    if (isNaN(idNum)) {
      console.warn("⚠️ ID inválido:", id);
      return null;
    }

    // ✅ CORREGIDO: LEFT JOIN usuario + usuario_registro
    const result = await query(
      `
      SELECT 
        ep.id_entrega_pendiente,
        ep.estado_entrega,
        ep.fecha_entrega as fecha_entrega_estimada,
        p.id_pedido,
        p.codigo_pedido,
        p.fecha_pedido,
        p.total as total_pedido,
        p.estado_pago,
        p.id_tienda,
        per.id_persona,
        per.nombre,
        per.apellido,
        per.celular,
        t.nombre_tienda,
        t.celular AS tienda_celular,
        COALESCE(
          (SELECT SUM(v2.monto_pagado) FROM venta v2 WHERE v2.id_pedido = p.id_pedido),
          0
        ) as monto_pagado,
        u.usuario as usuario_registro
      FROM entrega_pendiente ep
      INNER JOIN pedido p ON ep.id_pedido = p.id_pedido
      INNER JOIN persona per ON p.id_cliente = per.id_persona
      INNER JOIN tienda t ON p.id_tienda = t.id_tienda
      LEFT JOIN usuario u ON ep.id_usuario = u.id_usuario
      WHERE ep.id_entrega_pendiente = $1 AND t.id_negocio = $2
      `,
      [idNum, parseInt(negocioId)]
    );

    if (result.rows.length === 0) {
      return null;
    }

    const row = result.rows[0];
    const pagos = await getPagosByEntregaId(row.id_pedido);
    const medidas = await getMedidaMasRecienteByClienteId(row.id_persona);

    const lenteResult = await query(
      `
      SELECT 
        l.tipo_lente,
        o.nombre_organico,
        m.nombre_material as nombre_montura,
        m2.nombre_material as franela_nombre,
        m3.nombre_material as estuche_nombre,
        edl.total as total_lente
      FROM entrega_detalle_lente edl
      INNER JOIN lente l ON edl.id_lente = l.id_lente
      INNER JOIN entrega_pendiente ep ON edl.id_entrega_pendiente = ep.id_entrega_pendiente
      LEFT JOIN organico o ON l.id_organico = o.id_organico
      LEFT JOIN material m ON l.id_montura = m.id_material
      LEFT JOIN material m2 ON l.id_franela = m2.id_material
      LEFT JOIN material m3 ON l.id_estuche = m3.id_material
      WHERE ep.id_pedido = $1
      LIMIT 1
      `,
      [row.id_pedido]
    );

    const lenteInfo = lenteResult.rows[0] || {};
    const entregaData = {
      ...row,
      ...(medidas || {}),
      ...lenteInfo,
      pagos: pagos
    };

    return mapEntregaToFrontend(entregaData, pagos);
  } catch (error) {
    console.error("Error en getEntregaById service:", error);
    return null;
  }
};

// ============================================
// GET - OBTENER ENTREGA POR ID DE VENTA
// ============================================

const getEntregaByVentaId = async (ventaId, userInfo) => {
  try {
    const { negocioId } = userInfo;

    console.log("🔍 getEntregaByVentaId service - ventaId:", ventaId);

    if (!negocioId) {
      console.warn("⚠️ negocioId no proporcionado");
      return null;
    }

    const result = await query(
      `
      SELECT 
        ep.id_entrega_pendiente
      FROM entrega_pendiente ep
      INNER JOIN pedido p ON ep.id_pedido = p.id_pedido
      INNER JOIN tienda t ON p.id_tienda = t.id_tienda
      WHERE p.codigo_pedido = $1 AND t.id_negocio = $2
      `,
      [ventaId, parseInt(negocioId)]
    );

    if (result.rows.length === 0) {
      return null;
    }

    return await getEntregaById(result.rows[0].id_entrega_pendiente, userInfo);
  } catch (error) {
    console.error("Error en getEntregaByVentaId service:", error);
    return null;
  }
};

// ============================================
// GET - HISTORIAL DE PAGOS
// ============================================

const getHistorialPagos = async (id, userInfo) => {
  try {
    const { negocioId } = userInfo;

    console.log("🔍 getHistorialPagos service - id:", id);

    if (!negocioId) {
      console.warn("⚠️ negocioId no proporcionado");
      return [];
    }

    const idNum = parseInt(id);
    if (isNaN(idNum)) {
      console.warn("⚠️ ID inválido:", id);
      return [];
    }

    const entregaResult = await query(
      `
      SELECT p.id_pedido
      FROM entrega_pendiente ep
      INNER JOIN pedido p ON ep.id_pedido = p.id_pedido
      INNER JOIN tienda t ON p.id_tienda = t.id_tienda
      WHERE ep.id_entrega_pendiente = $1 AND t.id_negocio = $2
      `,
      [idNum, parseInt(negocioId)]
    );

    if (entregaResult.rows.length === 0) {
      return [];
    }

    const idPedido = entregaResult.rows[0].id_pedido;
    const pagos = await getPagosByEntregaId(idPedido);

    return pagos;
  } catch (error) {
    console.error("Error en getHistorialPagos service:", error);
    return [];
  }
};

// ============================================
// POST - REGISTRAR PAGO (CON CAJA)
// ============================================

const registrarPago = async (id, pagoData, registradoPor, userInfo) => {
  if (!userInfo.negocioId) {
    throw new Error("ID de negocio requerido");
  }
  await registrarPagoPedido(id, pagoData, registradoPor, userInfo);
  return await getEntregaById(id, userInfo);
};

// ============================================
// GET - ESTADÍSTICAS DE PAGOS
// ============================================

const getEstadisticasPagos = async (userInfo) => {
  try {
    const { negocioId, tiendaId, role } = userInfo;

    console.log("🔍 getEstadisticasPagos service - negocioId:", negocioId, "tiendaId:", tiendaId, "role:", role);

    if (!negocioId) {
      console.warn("⚠️ negocioId no proporcionado");
      return { pendientes: 0, parciales: 0, saldoTotal: 0 };
    }

    let queryText = `
      SELECT 
        p.id_pedido,
        p.estado_pago,
        p.total,
        COALESCE(
          (SELECT SUM(v2.monto_pagado) FROM venta v2 WHERE v2.id_pedido = p.id_pedido),
          0
        ) as monto_pagado
      FROM pedido p
      INNER JOIN tienda t ON p.id_tienda = t.id_tienda
      WHERE t.id_negocio = $1
        AND p.estado_pago != 'Completo'
    `;

    const params = [parseInt(negocioId)];
    let paramIndex = 2;

    let tiendaParaFiltrar = null;

    if (role === "Vendedor" || role === "Medidor") {
      if (tiendaId && tiendaId !== 'todas') {
        tiendaParaFiltrar = tiendaId;
      }
    } else if (role === "Administrador" && tiendaId && tiendaId !== 'todas') {
      tiendaParaFiltrar = tiendaId;
    }

    if (tiendaParaFiltrar) {
      queryText += ` AND p.id_tienda = $${paramIndex}`;
      params.push(parseInt(tiendaParaFiltrar));
      paramIndex++;
    }

    const result = await query(queryText, params);

    let pendientes = 0;
    let parciales = 0;
    let saldoTotal = 0;

    for (const row of result.rows) {
      const total = parseFloat(row.total || 0);
      const montoPagado = parseFloat(row.monto_pagado || 0);
      const saldo = total - montoPagado;

      if (row.estado_pago === 'Pendiente') {
        pendientes++;
      } else if (row.estado_pago === 'Parcial') {
        parciales++;
      }

      saldoTotal += saldo;
    }

    return {
      pendientes,
      parciales,
      saldoTotal
    };
  } catch (error) {
    console.error("Error en getEstadisticasPagos service:", error);
    return { pendientes: 0, parciales: 0, saldoTotal: 0 };
  }
};

module.exports = {
  getEntregasConSaldo,
  getEntregas,
  getEntregaById,
  getEntregaByVentaId,
  getHistorialPagos,
  registrarPago,
  getEstadisticasPagos 
};