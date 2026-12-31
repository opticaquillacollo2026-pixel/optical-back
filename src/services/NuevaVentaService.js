// src/services/NuevaVentaService.js
const { query, withTransaction } = require("../../db");
const { centavos, ingresarEfectivo } = require("./PagoPedidoService");
const { moverStock, materialDeTipo } = require("./stockService");

// ============================================
// BUSCAR ORGÁNICOS (FILTRADO POR TIPO Y GRADO)
// ============================================

const searchOrganicos = async (term, tipo, grado, userInfo) => {
  try {
    const { negocioId } = userInfo;

    let searchQuery = `
      SELECT 
        o.id_organico,
        o.nombre_organico,
        o.tipo,
        ro.id_rango_organico,
        ro.precio_compra,
        ro.precio_venta,
        ro.inicio,
        ro.fin
      FROM organico o
      INNER JOIN rango_organico ro ON o.id_organico = ro.id_organico
      WHERE o.id_negocio = $1 AND o.estado = 'activo'
        AND o.tipo = $2
        AND $3 >= ro.inicio AND $3 <= ro.fin
    `;

    const params = [parseInt(negocioId), tipo, grado];

    if (term && term.trim()) {
      searchQuery += ` AND o.nombre_organico ILIKE $4`;
      params.push(`%${term.trim()}%`);
    }

    searchQuery += ` ORDER BY o.nombre_organico, ro.inicio`;

    const result = await query(searchQuery, params);

    const organicMap = {};
    for (const row of result.rows) {
      if (!organicMap[row.id_organico]) {
        organicMap[row.id_organico] = {
          id_organico: row.id_organico,
          nombre_organico: row.nombre_organico,
          tipo: row.tipo,
          rangos: [],
        };
      }
      organicMap[row.id_organico].rangos.push({
        id_rango_organico: row.id_rango_organico,
        precio_compra: parseFloat(row.precio_compra),
        precio_venta: parseFloat(row.precio_venta),
        inicio: parseFloat(row.inicio),
        fin: parseFloat(row.fin),
      });
    }

    return Object.values(organicMap);
  } catch (error) {
    console.error("Error en searchOrganicos service:", error);
    return [];
  }
};

// ============================================
// OBTENER PRECIO DE ORGÁNICO POR GRADO
// ============================================

const getOrganicPrice = async (organicoId, grado, userInfo) => {
  try {
    const { negocioId } = userInfo;

    const result = await query(
      `
      SELECT 
        ro.id_rango_organico,
        ro.precio_compra,
        ro.precio_venta,
        ro.inicio,
        ro.fin
      FROM rango_organico ro
      INNER JOIN organico o ON ro.id_organico = o.id_organico
      WHERE ro.id_organico = $1 
        AND o.id_negocio = $2 
        AND $3 >= ro.inicio 
        AND $3 <= ro.fin
      LIMIT 1
      `,
      [parseInt(organicoId), parseInt(negocioId), grado]
    );

    if (result.rows.length === 0) {
      return null;
    }

    return {
      id_rango_organico: result.rows[0].id_rango_organico,
      precio_compra: parseFloat(result.rows[0].precio_compra),
      precio_venta: parseFloat(result.rows[0].precio_venta),
      inicio: parseFloat(result.rows[0].inicio),
      fin: parseFloat(result.rows[0].fin),
    };
  } catch (error) {
    console.error("Error en getOrganicPrice service:", error);
    return null;
  }
};

// ============================================
// BUSCAR MATERIALES POR TIPO (CON FILTRO POR TIENDA)
// ============================================

const searchMateriales = async (tipo, term, userInfo) => {
  try {
    const { negocioId, tiendaId } = userInfo;

    let queryText = `
      SELECT 
        m.id_material as id,
        m.nombre_material as nombre,
        m.codigo_material as codigo,
        m.precio_compra as "precioCompra",
        m.precio_venta as "precioVenta",
        tm.nombre_tipo_material as categoria,
        mt.stock as stock,
        (mt.id_material_tienda IS NOT NULL AND mt.stock IS NOT NULL) as "tieneRegistroStock"
      FROM material m
      INNER JOIN tipo_material tm ON m.id_tipo_material = tm.id_tipo_material
      LEFT JOIN material_tienda mt 
        ON m.id_material = mt.id_material 
       AND mt.id_tienda = $3
      WHERE m.id_negocio = $1
        AND tm.nombre_tipo_material ILIKE $2
    `;

    const params = [parseInt(negocioId), tipo, parseInt(tiendaId)];

    if (term && term.trim()) {
      queryText += ` AND (m.nombre_material ILIKE $4 OR m.codigo_material ILIKE $4)`;
      params.push(`%${term.trim()}%`);
    }

    queryText += ` ORDER BY m.nombre_material LIMIT 100`;

    const result = await query(queryText, params);

    return result.rows.map((row) => {
      const tieneRegistro = row.tieneRegistroStock === true;
      // Si tiene registro, el stock es el número. Si no, es null.
      const stockNum = tieneRegistro ? parseInt(row.stock) : null;

      return {
        id: row.id,
        nombre: row.nombre,
        codigo: row.codigo || "",
        categoria: row.categoria,
        precioCompra: parseFloat(row.precioCompra || 0),
        precioVenta: parseFloat(row.precioVenta || 0),
        stock: stockNum,
        controlaStock: tieneRegistro,
      };
    });
  } catch (error) {
    console.error("Error en searchMateriales service:", error);
    return [];
  }
};

// ============================================
// BUSCAR PRODUCTOS ADICIONALES (CON FILTRO POR TIENDA)
// ============================================

const searchProductos = async (term, userInfo) => {
  try {
    const { negocioId, tiendaId } = userInfo;

    let queryText = `
      SELECT 
        m.id_material as id,
        m.nombre_material as nombre,
        m.precio_venta as precio,
        tm.nombre_tipo_material as tipo,
        mt.stock as stock,
        (mt.id_material_tienda IS NOT NULL AND mt.stock IS NOT NULL) as "tieneRegistroStock"
      FROM material m
      INNER JOIN tipo_material tm ON m.id_tipo_material = tm.id_tipo_material
      LEFT JOIN material_tienda mt 
        ON m.id_material = mt.id_material 
       AND mt.id_tienda = $2
      WHERE m.id_negocio = $1
    `;

    const params = [parseInt(negocioId), parseInt(tiendaId)];

    if (term && term.trim()) {
      queryText += ` AND m.nombre_material ILIKE $3`;
      params.push(`%${term.trim()}%`);
    }

    queryText += ` ORDER BY m.nombre_material LIMIT 100`;

    const result = await query(queryText, params);

    return result.rows.map((row) => {
      const tieneRegistro = row.tieneRegistroStock === true;
      const stockNum = tieneRegistro ? parseInt(row.stock) : null;

      return {
        id: row.id,
        nombre: row.nombre,
        precio: parseFloat(row.precio || 0),
        tipo: row.tipo || "Producto",
        stock: stockNum,
        controlaStock: tieneRegistro,
      };
    });
  } catch (error) {
    console.error("Error en searchProductos service:", error);
    return [];
  }
};

// ============================================
// GENERAR CÓDIGO DE VENTA POR TIENDA Y DÍA (FORMATO DDMMYY)
// ============================================

const generarCodigoVenta = async (tiendaId) => {
  // El número sigue al mayor código ya usado con el prefijo del día. No depende de la
  // zona horaria de la base: con CURRENT_DATE (UTC) se repetían códigos desde las 20:00.
  const { rows } = await query(
    `SELECT d.prefijo,
            COALESCE(MAX(SUBSTRING(p.codigo_pedido FROM '-([0-9]{1,9})$')::int), 0) + 1 AS numero
     FROM (SELECT 'VTA' || TO_CHAR(NOW() AT TIME ZONE 'America/La_Paz', 'DDMMYY') AS prefijo) d
     LEFT JOIN pedido p ON p.id_tienda = $1 AND p.codigo_pedido LIKE d.prefijo || '-%'
     GROUP BY d.prefijo`,
    [parseInt(tiendaId)]
  );
  return `${rows[0].prefijo}-${rows[0].numero}`;
};

// ============================================
// REGISTRAR MOVIMIENTO EN CAJA
// ============================================

const registrarMovimientoCaja = (tiendaId, userId, montoEfectivo, idVenta) =>
  ingresarEfectivo(
    parseInt(tiendaId), parseInt(userId), centavos(montoEfectivo), idVenta,
    "Pago en efectivo registrado en venta"
  );

// ============================================
// GUARDAR MEDIDA DEL CLIENTE (HISTORIAL 1:N)
// ============================================

const guardarMedidaCliente = async (clientId, medidas) => {
  try {
    const clienteId = parseInt(clientId);
    if (isNaN(clienteId)) {
      throw new Error("ID de cliente inválido");
    }

    const clienteResult = await query(
      `SELECT id_persona FROM persona WHERE id_persona = $1 AND estado = 'activo'`,
      [clienteId]
    );

    if (clienteResult.rows.length === 0) {
      throw new Error("Cliente no encontrado");
    }

    const medidaId = medidas?.medidaId ? parseInt(medidas.medidaId) : null;
    const nota = medidas?.nota || null;

    if (medidaId) {
      const check = await query(
        `SELECT id_medida FROM medida WHERE id_medida = $1 AND id_persona = $2`,
        [medidaId, clienteId]
      );

      if (check.rows.length === 0) {
        throw new Error("La medida no existe o no pertenece al cliente");
      }

      await query(
        `
        UPDATE medida SET
          lejos_od_esfera = $1, lejos_od_cilindro = $2, lejos_od_eje = $3,
          lejos_oi_esfera = $4, lejos_oi_cilindro = $5, lejos_oi_eje = $6,
          cerca_od_esfera = $7, cerca_od_cilindro = $8, cerca_od_eje = $9,
          cerca_oi_esfera = $10, cerca_oi_cilindro = $11, cerca_oi_eje = $12,
          dip = $13, add_medida = $14, nota = $15,
          fecha_medida = TIMEZONE('America/La_Paz', NOW())
        WHERE id_medida = $16
        `,
        [
          medidas.lejosDerecho.esfera || "",
          medidas.lejosDerecho.cilindro || "",
          medidas.lejosDerecho.eje || "",
          medidas.lejosIzquierdo.esfera || "",
          medidas.lejosIzquierdo.cilindro || "",
          medidas.lejosIzquierdo.eje || "",
          medidas.cercaDerecho.esfera || "",
          medidas.cercaDerecho.cilindro || "",
          medidas.cercaDerecho.eje || "",
          medidas.cercaIzquierdo.esfera || "",
          medidas.cercaIzquierdo.cilindro || "",
          medidas.cercaIzquierdo.eje || "",
          medidas.dip || "",
          medidas.add || "",
          nota,
          medidaId,
        ]
      );

      console.log(`📝 Medida ${medidaId} actualizada (fecha → hoy) para cliente ${clienteId}`);
      return medidaId;
    } else {
      const medidaResult = await query(
        `
        INSERT INTO medida (
          id_persona,
          lejos_od_esfera, lejos_od_cilindro, lejos_od_eje,
          lejos_oi_esfera, lejos_oi_cilindro, lejos_oi_eje,
          cerca_od_esfera, cerca_od_cilindro, cerca_od_eje,
          cerca_oi_esfera, cerca_oi_cilindro, cerca_oi_eje,
          dip, add_medida, nota, fecha_medida
        ) VALUES (
          $1,
          $2, $3, $4,
          $5, $6, $7,
          $8, $9, $10,
          $11, $12, $13,
          $14, $15, $16, TIMEZONE('America/La_Paz', NOW())
        )
        RETURNING id_medida
        `,
        [
          clienteId,
          medidas.lejosDerecho.esfera || "",
          medidas.lejosDerecho.cilindro || "",
          medidas.lejosDerecho.eje || "",
          medidas.lejosIzquierdo.esfera || "",
          medidas.lejosIzquierdo.cilindro || "",
          medidas.lejosIzquierdo.eje || "",
          medidas.cercaDerecho.esfera || "",
          medidas.cercaDerecho.cilindro || "",
          medidas.cercaDerecho.eje || "",
          medidas.cercaIzquierdo.esfera || "",
          medidas.cercaIzquierdo.cilindro || "",
          medidas.cercaIzquierdo.eje || "",
          medidas.dip || "",
          medidas.add || "",
          nota,
        ]
      );

      const nuevaMedidaId = medidaResult.rows[0].id_medida;
      console.log(`📝 Nueva medida ${nuevaMedidaId} creada para cliente ${clienteId}`);
      return nuevaMedidaId;
    }
  } catch (error) {
    console.error("Error en guardarMedidaCliente:", error);
    throw new Error(error.message || "Error al guardar la medida del cliente");
  }
};

// ============================================
// REGISTRAR VENTA CON DESCUENTO DE STOCK
// ============================================

const registrarVenta = async (ventaData, userInfo) => {
  const { negocioId, userId, username } = userInfo;
  const {
    clientId,
    tiendaId,
    sistemaLente,
    subtotal,
    descuento,
    motivoDescuento,
    metodoPago,
    pagoEfectivo,
    pagoQR,
    medidas,
    lentes,
    productos,
    observacion,
  } = ventaData;
  // Se imprime con intermedio si hay un lente Intermedio o Multifocal (o si se pidió) y hay ADD.
  const conIntermedio = !!ventaData.intermedio ||
    (ventaData.lentes || []).some((l) => l.tipo === "Intermedio" || l.tipo === "Multifocal");
  const intermedio = conIntermedio && !!medidas && parseFloat(medidas.add) > 0;

  const total = Number(ventaData.total);
  const montoPagado = Number(ventaData.montoPagado || 0);
  if (!Number.isFinite(total) || total < 0) throw new Error("Total de venta inválido");
  if (!Number.isFinite(montoPagado) || montoPagado < 0) throw new Error("Monto pagado inválido");
  if (centavos(montoPagado) > centavos(total)) {
    throw new Error("El monto pagado no puede ser mayor al total de la venta");
  }
  if (montoPagado > 0 && metodoPago === "Mixto") {
    const ef = centavos(pagoEfectivo || 0);
    const qr = centavos(pagoQR || 0);
    if (!(ef >= 0) || !(qr >= 0) || ef + qr !== centavos(montoPagado)) {
      throw new Error("La suma de QR y Efectivo no coincide con el monto pagado");
    }
  }
  for (const lente of lentes || []) {
    // Solo montura: el cliente ya tiene sus orgánicos, se vende el marco.
    if (lente.soloMontura && !lente.frameId) throw new Error("El lente de solo montura necesita una montura");
    if (!lente.soloMontura && !lente.materialId) throw new Error("El lente no tiene orgánico seleccionado");
  }
  // Venta directa (sin lentes): se entrega en el momento y se paga completa,
  // salvo que se registre a cuenta (el saldo queda en Pagos pendientes).
  const soloVentaDirecta = !(lentes && lentes.length > 0);
  if (soloVentaDirecta && !ventaData.pagoACuenta && centavos(montoPagado) !== centavos(total)) {
    throw new Error("La venta directa se paga completa");
  }
  if (soloVentaDirecta && ventaData.pagoACuenta && !(montoPagado > 0)) {
    throw new Error("Ingrese el monto que deja a cuenta");
  }
  for (const producto of productos || []) {
    const cantidad = Number(producto.cantidad ?? 1);
    if (!Number.isInteger(cantidad) || cantidad <= 0) throw new Error("Cantidad de producto inválida");
  }

  // Efectivo y QR según el método.
  const montoEfectivo = montoPagado <= 0 ? 0 : metodoPago === "Efectivo" ? montoPagado : metodoPago === "Mixto" ? Number(pagoEfectivo || 0) : 0;
  const montoQR = montoPagado <= 0 ? 0 : metodoPago === "QR" ? montoPagado : metodoPago === "Mixto" ? Number(pagoQR || 0) : 0;

  try {
    // Toda la venta en una sola llamada: la base hace pedido, lentes, stock, pago y caja
    // en una transacción (antes eran ~20 consultas seguidas).
    const { rows } = await query("SELECT fn_registrar_venta($1::jsonb) AS r", [JSON.stringify({
      tiendaId: parseInt(tiendaId), negocioId: parseInt(negocioId), userId: parseInt(userId), username,
      clientId: clientId ? parseInt(clientId) : null,
      subtotal: Number(subtotal || 0), descuento: Number(descuento || 0), total, montoPagado,
      metodoPago, efectivo: montoEfectivo, qr: montoQR, motivoDescuento: motivoDescuento || null,
      medidas: medidas || null, guardarMedida: !!(medidas && clientId), intermedio,
      observacion: observacion ? String(observacion) : null,
      lentes: (lentes || []).map((l) => ({ tipo: l.tipo || "Lejos", materialId: l.soloMontura ? null : l.materialId, frameId: l.frameId, precioTotal: Number(l.precioTotal || 0) })),
      productos: (productos || []).map((p) => ({ id: p.id, nombre: p.nombre || "", cantidad: Number(p.cantidad ?? 1), precio: Number(p.precio || 0) })),
    })]);
    const r = rows[0].r;
    return {
      idPedido: r.idPedido,
      codigoVenta: r.codigoVenta,
      estadoPago: r.estadoPago,
      total,
      tiendaCelular: r.tiendaCelular,
      tiendaTelefonoFijo: r.tiendaTelefonoFijo,
      intermedio,
    };
  } catch (error) {
    console.error("Error en registrarVenta service:", error.message);
    throw new Error(error.message || "Error al registrar la venta");
  }
};

// ============================================
// OBTENER VENTAS POR CLIENTE
// ============================================

const getVentasByClient = async (clientId, userInfo) => {
  try {
    const { negocioId } = userInfo;

    const result = await query(
      `
      SELECT 
        p.id_pedido,
        p.codigo_pedido,
        p.fecha_pedido,
        p.total,
        p.sub_total,
        p.descuento,
        p.estado_pago,
        p.motivo_descripcion,
        COALESCE(
          (SELECT SUM(v.monto_pagado) FROM venta v WHERE v.id_pedido = p.id_pedido),
          0
        ) as monto_pagado
      FROM pedido p
      INNER JOIN tienda t ON p.id_tienda = t.id_tienda
      WHERE p.id_cliente = $1 AND t.id_negocio = $2
      ORDER BY p.fecha_pedido DESC
      `,
      [parseInt(clientId), parseInt(negocioId)]
    );

    return result.rows.map((row) => ({
      id: row.id_pedido,
      codigo: row.codigo_pedido,
      fecha: row.fecha_pedido,
      total: parseFloat(row.total || 0),
      subtotal: parseFloat(row.sub_total || 0),
      descuento: parseFloat(row.descuento || 0),
      motivoDescuento: row.motivo_descripcion || "",
      estadoPago: row.estado_pago,
      montoPagado: parseFloat(row.monto_pagado || 0),
    }));
  } catch (error) {
    console.error("Error en getVentasByClient service:", error);
    return [];
  }
};

/** Cuántos orgánicos y materiales básicos hay, para guiar antes de la primera venta. */
const getCatalogoVenta = async (negocioId) => {
  const { rows } = await query(
    `
    SELECT
      (SELECT COUNT(*) FROM organico o
        WHERE o.id_negocio = $1 AND o.estado = 'activo'
          AND EXISTS (SELECT 1 FROM rango_organico ro WHERE ro.id_organico = o.id_organico))::int AS organicos,
      COUNT(*) FILTER (WHERE UPPER(tm.nombre_tipo_material) = 'MONTURA')::int AS montura,
      COUNT(*) FILTER (WHERE UPPER(tm.nombre_tipo_material) = 'FRANELA')::int AS franela,
      COUNT(*) FILTER (WHERE UPPER(tm.nombre_tipo_material) = 'ESTUCHE')::int AS estuche
    FROM material m
    INNER JOIN tipo_material tm ON m.id_tipo_material = tm.id_tipo_material
    WHERE m.id_negocio = $1
    `,
    [negocioId]
  );
  return rows[0];
};

module.exports = {
  getCatalogoVenta,
  searchOrganicos,
  getOrganicPrice,
  searchMateriales,
  searchProductos,
  registrarVenta,
  getVentasByClient,
};