// src/services/materialesService.js
const { query, withTransaction } = require("../../db");

// ============================================
// UTILIDADES
// ============================================

const getStockTotal = (stockPorTienda) => {
  if (!stockPorTienda) return 0;
  return Object.values(stockPorTienda).reduce((sum, val) => sum + val, 0);
};

const hasLowStock = (stockPorTienda, stockMinimo) => {
  if (!stockPorTienda || !stockMinimo) return false;
  for (const tiendaId of Object.keys(stockPorTienda)) {
    const stock = stockPorTienda[tiendaId] || 0;
    const minimo = stockMinimo[tiendaId] || 0;
    if (stock < minimo) {
      return true;
    }
  }
  return false;
};

/**
 * Determina si una tienda tiene control de stock.
 * - Si el valor es null o undefined → NO controla stock (no debe existir registro en material_tienda)
 * - Si el valor es un número (incluido 0) → SÍ controla stock
 */
const tieneControlStock = (valorStock) => {
  return valorStock !== null && valorStock !== undefined;
};

// ============================================
// MATERIALES
// ============================================

const getMateriales = async (filtros) => {
  try {
    const { negocioId, searchTerm, tipo, showLowStock, tiendaId, sortKey, sortDirection } = filtros;

    console.log("🔍 getMateriales service - negocioId:", negocioId);

    const negocioIdNum = parseInt(negocioId);
    if (isNaN(negocioIdNum)) {
      console.warn("Invalid negocioId:", negocioId);
      return [];
    }

    let queryText = `
      SELECT 
        m.id_material as id,
        m.nombre_material as nombre,
        tm.nombre_tipo_material as tipo,
        m.precio_compra as "precioCompra",
        m.precio_venta as "precioVenta",
        m.codigo_material as codigo,
        COALESCE(
          (SELECT jsonb_object_agg(mt.id_tienda, mt.stock) 
           FROM material_tienda mt 
           WHERE mt.id_material = m.id_material),
          '{}'::jsonb
        ) as "stockPorTienda",
        COALESCE(
          (SELECT jsonb_object_agg(mt.id_tienda, mt.stock_minimo) 
           FROM material_tienda mt 
           WHERE mt.id_material = m.id_material),
          '{}'::jsonb
        ) as "stockMinimo"
      FROM material m
      INNER JOIN tipo_material tm ON m.id_tipo_material = tm.id_tipo_material
      WHERE m.id_negocio = $1
    `;

    const params = [negocioIdNum];
    let paramCount = 1;

    if (searchTerm) {
      paramCount++;
      queryText += ` AND (m.nombre_material ILIKE $${paramCount} OR m.codigo_material ILIKE $${paramCount})`;
      params.push(`%${searchTerm}%`);
    }

    if (tipo) {
      paramCount++;
      queryText += ` AND UPPER(tm.nombre_tipo_material) = UPPER($${paramCount})`;
      params.push(tipo);
    }

    if (tiendaId) {
      paramCount++;
      queryText += ` AND EXISTS (
        SELECT 1 FROM material_tienda mt 
        WHERE mt.id_material = m.id_material AND mt.id_tienda = $${paramCount}
      )`;
      params.push(tiendaId);
    }

    if (sortKey) {
      const sortMapping = {
        'nombre': 'm.nombre_material',
        'tipo': 'tm.nombre_tipo_material',
        'precioCompra': 'm.precio_compra',
        'precioVenta': 'm.precio_venta'
      };
      const sortField = sortMapping[sortKey] || 'm.nombre_material';
      const direction = sortDirection === 'desc' ? 'DESC' : 'ASC';
      queryText += ` ORDER BY ${sortField} ${direction}`;
    } else {
      queryText += ` ORDER BY m.nombre_material ASC`;
    }

    const result = await query(queryText, params);
    let materiales = result.rows || [];

    if (showLowStock) {
      materiales = materiales.filter(m => {
        const stockMinimo = m.stockMinimo || {};
        const stockPorTienda = m.stockPorTienda || {};
        return hasLowStock(stockPorTienda, stockMinimo);
      });
    }

    return materiales;
  } catch (error) {
    console.error("Error en getMateriales service:", error);
    return [];
  }
};

const getMaterialById = async (id, negocioId) => {
  try {
    console.log("🔍 getMaterialById service - id:", id, "negocioId:", negocioId);

    const materialId = parseInt(id);
    if (isNaN(materialId)) {
      console.warn("Invalid material ID:", id);
      return null;
    }

    const negocioIdNum = parseInt(negocioId);
    if (isNaN(negocioIdNum)) {
      console.warn("Invalid negocioId:", negocioId);
      return null;
    }

    const result = await query(
      `
      SELECT 
        m.id_material as id,
        m.nombre_material as nombre,
        tm.nombre_tipo_material as tipo,
        m.precio_compra as "precioCompra",
        m.precio_venta as "precioVenta",
        m.codigo_material as codigo,
        COALESCE(
          (SELECT jsonb_object_agg(mt.id_tienda, mt.stock) 
           FROM material_tienda mt 
           WHERE mt.id_material = m.id_material),
          '{}'::jsonb
        ) as "stockPorTienda",
        COALESCE(
          (SELECT jsonb_object_agg(mt.id_tienda, mt.stock_minimo) 
           FROM material_tienda mt 
           WHERE mt.id_material = m.id_material),
          '{}'::jsonb
        ) as "stockMinimo"
      FROM material m
      INNER JOIN tipo_material tm ON m.id_tipo_material = tm.id_tipo_material
      WHERE m.id_material = $1 AND m.id_negocio = $2
      `,
      [materialId, negocioIdNum]
    );

    return result.rows[0] || null;
  } catch (error) {
    console.error("Error en getMaterialById service:", error);
    return null;
  }
};

const createMaterial = (data, negocioId) => withTransaction(async () => {
  try {
    const { nombre, tipo, codigo, precioCompra, precioVenta, stockPorTienda, stockMinimoPorTienda, tiendasSeleccionadas } = data;

    console.log("🔍 createMaterial service - nombre:", nombre, "tipo:", tipo, "negocioId:", negocioId);

    const negocioIdNum = parseInt(negocioId);
    if (isNaN(negocioIdNum)) {
      throw new Error("ID de negocio inválido");
    }

    // Obtener el tipo de material (debe existir)
    const tipoMaterialResult = await query(
      'SELECT id_tipo_material FROM tipo_material WHERE UPPER(nombre_tipo_material) = UPPER($1) AND (id_negocio IS NULL OR id_negocio = $2)',
      [tipo, negocioIdNum]
    );

    if (tipoMaterialResult.rows.length === 0) {
      throw new Error(`El tipo "${tipo}" no existe o no pertenece a este negocio`);
    }

    const idTipoMaterial = tipoMaterialResult.rows[0].id_tipo_material;

    // Crear el material
    const materialResult = await query(
      `
      INSERT INTO material (
        id_negocio, 
        nombre_material, 
        codigo_material, 
        id_tipo_material, 
        precio_compra, 
        precio_venta
      ) VALUES ($1, $2, $3, $4, $5, $6) 
      RETURNING id_material
      `,
      [negocioIdNum, nombre, codigo || null, idTipoMaterial, precioCompra || 0, precioVenta]
    );

    const idMaterial = materialResult.rows[0].id_material;

    // Asignar stock a las tiendas seleccionadas
    const tiendas = tiendasSeleccionadas || Object.keys(stockPorTienda || {});
    for (const tiendaId of tiendas) {
      const stockValue = stockPorTienda?.[tiendaId];

      // ⚠️ CORRECCIÓN CLAVE: si el valor es null/undefined → "sin control" → NO crear registro
      if (!tieneControlStock(stockValue)) {
        console.log(`ℹ️ Tienda ${tiendaId} sin control de stock (no se crea registro en material_tienda)`);
        continue;
      }

      const stock = Number(stockValue);
      const stockMinimoValue = stockMinimoPorTienda?.[tiendaId];
      const stockMinimo = (stockMinimoValue === null || stockMinimoValue === undefined)
        ? 0
        : Number(stockMinimoValue);

      await query(
        `
        INSERT INTO material_tienda (id_material, id_tienda, stock, stock_minimo)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (id_material, id_tienda) 
        DO UPDATE SET stock = $3, stock_minimo = $4
        `,
        [idMaterial, tiendaId, stock, stockMinimo]
      );
    }

    return await getMaterialById(idMaterial, negocioId);
  } catch (error) {
    console.error("Error en createMaterial service:", error);
    if (error.code === "23505") throw new Error("Ya existe un producto con ese nombre y tipo");
    throw new Error(error.message || "Error al crear el material");
  }
});

const updateMaterial = (id, data, negocioId) => withTransaction(async () => {
  try {
    const { nombre, tipo, codigo, precioCompra, precioVenta, stockPorTienda, stockMinimoPorTienda, tiendasSeleccionadas } = data;

    console.log("🔍 updateMaterial service - id:", id, "negocioId:", negocioId);

    const materialId = parseInt(id);
    if (isNaN(materialId)) {
      throw new Error("ID de material inválido");
    }

    const negocioIdNum = parseInt(negocioId);
    if (isNaN(negocioIdNum)) {
      throw new Error("ID de negocio inválido");
    }

    const existing = await getMaterialById(materialId, negocioId);
    if (!existing) {
      throw new Error("Material no encontrado");
    }

    if (tipo && tipo !== existing.tipo) {
      const tipoMaterialResult = await query(
        'SELECT id_tipo_material FROM tipo_material WHERE UPPER(nombre_tipo_material) = UPPER($1) AND (id_negocio IS NULL OR id_negocio = $2)',
        [tipo, negocioIdNum]
      );

      if (tipoMaterialResult.rows.length === 0) {
        throw new Error(`El tipo "${tipo}" no existe o no pertenece a este negocio`);
      }

      const idTipoMaterial = tipoMaterialResult.rows[0].id_tipo_material;

      await query(
        'UPDATE material SET id_tipo_material = $1 WHERE id_material = $2',
        [idTipoMaterial, materialId]
      );
    }

    const updates = [];
    const params = [];
    let paramCount = 1;

    if (nombre !== undefined) {
      updates.push(`nombre_material = $${paramCount}`);
      params.push(nombre);
      paramCount++;
    }

    if (codigo !== undefined) {
      updates.push(`codigo_material = $${paramCount}`);
      params.push(codigo);
      paramCount++;
    }

    if (precioCompra !== undefined) {
      updates.push(`precio_compra = $${paramCount}`);
      params.push(precioCompra);
      paramCount++;
    }

    if (precioVenta !== undefined) {
      updates.push(`precio_venta = $${paramCount}`);
      params.push(precioVenta);
      paramCount++;
    }

    if (updates.length > 0) {
      params.push(materialId);
      await query(
        `UPDATE material SET ${updates.join(', ')} WHERE id_material = $${paramCount}`,
        params
      );
    }

    if (tiendasSeleccionadas) {
      // Conservar los ID de material_tienda y todos sus movimientos históricos.
      // NULL desactiva el control de stock, pero no elimina la asociación.
      const tiendasSeleccionadasIds = tiendasSeleccionadas.map(String);
      const tiendasExistentes = await query(
        'SELECT id_material_tienda, id_tienda, stock FROM material_tienda WHERE id_material = $1',
        [materialId]
      );
      const existentesPorTienda = new Map(
        tiendasExistentes.rows.map(registro => [String(registro.id_tienda), registro])
      );

      // Cuando se retira una tienda de la selección, se desactiva su control
      // sin borrar la fila que utiliza movimientos_stock.
      for (const registro of tiendasExistentes.rows) {
        if (!tiendasSeleccionadasIds.includes(String(registro.id_tienda))) {
          await query(
            'UPDATE material_tienda SET stock = NULL, stock_minimo = 0 WHERE id_material_tienda = $1',
            [registro.id_material_tienda]
          );
        }
      }

      const usuarioId = data.userId ? Number(data.userId) : null;

      for (const tiendaId of tiendasSeleccionadasIds) {
        const stockValue = stockPorTienda?.[tiendaId];
        const sinControl = stockValue === null || stockValue === undefined;
        const stock = sinControl ? null : Number(stockValue);
        const stockMinimoValue = stockMinimoPorTienda?.[tiendaId];
        const stockMinimo = sinControl ? 0 : (
          stockMinimoValue === null || stockMinimoValue === undefined
            ? 0
            : Number(stockMinimoValue)
        );

        if (!sinControl && (!Number.isInteger(stock) || stock < 0)) {
          throw new Error(`Stock inválido para la tienda ${tiendaId}`);
        }
        if (!Number.isInteger(stockMinimo) || stockMinimo < 0) {
          throw new Error(`Stock mínimo inválido para la tienda ${tiendaId}`);
        }

        const anterior = existentesPorTienda.get(tiendaId);

        if (sinControl) {
          // Mantener la fila, incluido su ID histórico, y marcarla sin control.
          await query(
            `INSERT INTO material_tienda (id_material, id_tienda, stock, stock_minimo)
             VALUES ($1, $2, NULL, 0)
             ON CONFLICT (id_material, id_tienda)
             DO UPDATE SET stock = NULL, stock_minimo = 0`,
            [materialId, tiendaId]
          );
          continue;
        }

        const stockAnterior = anterior && anterior.stock !== null
          ? Number(anterior.stock)
          : 0;
        const cambiaCantidad = !anterior || anterior.stock === null || stockAnterior !== stock;

        if (cambiaCantidad && (!Number.isInteger(usuarioId) || usuarioId <= 0)) {
          throw new Error('ID de usuario requerido para registrar el movimiento de stock');
        }

        if (!anterior) {
          // Crear asociación y movimiento en una sola sentencia atómica.
          await query(
            `WITH nuevo AS (
               INSERT INTO material_tienda (id_material, id_tienda, stock, stock_minimo)
               VALUES ($1, $2, $3, $4)
               RETURNING id_material_tienda
             )
             INSERT INTO movimientos_stock (
               id_material_tienda, id_usuario, cantidad_anterior,
               cantidad_nueva, cantidad_modificada
             )
             SELECT id_material_tienda, $5, 0, $3, $3
             FROM nuevo WHERE $3 <> 0`,
            [materialId, tiendaId, stock, stockMinimo, usuarioId]
          );
        } else if (cambiaCantidad) {
          // La modificación y su registro quedan en la misma sentencia SQL.
          await query(
            `WITH anterior AS (
               SELECT id_material_tienda, stock
               FROM material_tienda
               WHERE id_material = $1 AND id_tienda = $2
               FOR UPDATE
             ), actualizado AS (
               UPDATE material_tienda mt
               SET stock = $3, stock_minimo = $4
               FROM anterior a
               WHERE mt.id_material_tienda = a.id_material_tienda
               RETURNING mt.id_material_tienda
             )
             INSERT INTO movimientos_stock (
               id_material_tienda, id_usuario, cantidad_anterior,
               cantidad_nueva, cantidad_modificada
             )
             SELECT a.id_material_tienda, $5, COALESCE(a.stock, 0),
                    $3, $3 - COALESCE(a.stock, 0)
             FROM anterior a
             INNER JOIN actualizado u ON u.id_material_tienda = a.id_material_tienda`,
            [materialId, tiendaId, stock, stockMinimo, usuarioId]
          );
        } else {
          // Si solo cambia el mínimo, no generar un movimiento de cantidad.
          await query(
            'UPDATE material_tienda SET stock_minimo = $1 WHERE id_material_tienda = $2',
            [stockMinimo, anterior.id_material_tienda]
          );
        }
      }
    }

    return await getMaterialById(materialId, negocioId);
  } catch (error) {
    console.error("Error en updateMaterial service:", error);
    throw new Error(error.message || "Error al actualizar el material");
  }
});

const deleteMaterial = (id, negocioId) => withTransaction(async () => {
  try {
    console.log("🔍 deleteMaterial service - id:", id, "negocioId:", negocioId);

    const materialId = parseInt(id);
    if (isNaN(materialId)) {
      throw new Error("ID de material inválido");
    }

    const negocioIdNum = parseInt(negocioId);
    if (isNaN(negocioIdNum)) {
      throw new Error("ID de negocio inválido");
    }

    const existing = await getMaterialById(materialId, negocioId);
    if (!existing) {
      throw new Error("Material no encontrado");
    }

    // Eliminar registros de material_tienda
    await query(
      'DELETE FROM material_tienda WHERE id_material = $1',
      [materialId]
    );

    // Eliminar el material
    await query(
      'DELETE FROM material WHERE id_material = $1 AND id_negocio = $2',
      [materialId, negocioIdNum]
    );

    return true;
  } catch (error) {
    console.error("Error en deleteMaterial service:", error);
    if (error.code === "23503") {
      throw new Error("No se puede eliminar: el material tiene ventas o movimientos de stock registrados");
    }
    throw new Error(error.message || "Error al eliminar el material");
  }
});

/**
 * Registrar un movimiento de stock en la tabla movimientos_stock
 */
const registrarMovimientoStock = async (idMaterialTienda, idUsuario, cantidadAnterior, cantidadNueva, cantidadModificada, motivo = "AJUSTE") => {
  try {
    await query(
      `
      INSERT INTO movimientos_stock (
        id_material_tienda,
        id_usuario,
        cantidad_anterior,
        cantidad_nueva,
        cantidad_modificada,
        motivo
      ) VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [idMaterialTienda, idUsuario, cantidadAnterior, cantidadNueva, cantidadModificada, motivo]
    );
    console.log("✅ Movimiento de stock registrado correctamente");
  } catch (error) {
    console.error("Error al registrar movimiento de stock:", error);
    // El cambio de stock y su registro se guardan juntos o no se guarda ninguno.
    throw error;
  }
};

/**
 * Agregar stock a un material en una tienda específica
 */
const addStock = (materialId, tiendaId, cantidad, negocioId, userId) => withTransaction(async () => {
  try {
    console.log("🔍 addStock service - materialId:", materialId, "tiendaId:", tiendaId, "cantidad:", cantidad, "negocioId:", negocioId, "userId:", userId);

    const materialIdNum = parseInt(materialId);
    if (isNaN(materialIdNum)) {
      throw new Error("ID de material inválido");
    }

    const negocioIdNum = parseInt(negocioId);
    if (isNaN(negocioIdNum)) {
      throw new Error("ID de negocio inválido");
    }

    const tiendaIdNum = parseInt(tiendaId);
    if (isNaN(tiendaIdNum)) {
      throw new Error("ID de tienda inválido");
    }

    const userIdNum = parseInt(userId);
    if (isNaN(userIdNum)) {
      throw new Error("ID de usuario inválido");
    }

    if (!Number.isInteger(Number(cantidad)) || Number(cantidad) <= 0) {
      throw new Error("La cantidad debe ser un entero mayor a 0");
    }
    cantidad = Number(cantidad);

    const existing = await getMaterialById(materialIdNum, negocioId);
    if (!existing) {
      throw new Error("Material no encontrado");
    }

    const tiendaResult = await query(
      'SELECT id_tienda FROM tienda WHERE id_tienda = $1 AND id_negocio = $2',
      [tiendaIdNum, negocioIdNum]
    );
    if (tiendaResult.rows.length === 0) {
      throw new Error("Tienda no encontrada");
    }

    // Obtener el stock actual antes de la actualización
    const stockActualResult = await query(
      'SELECT id_material_tienda, stock FROM material_tienda WHERE id_material = $1 AND id_tienda = $2 FOR UPDATE',
      [materialIdNum, tiendaIdNum]
    );

    let idMaterialTienda;
    let stockAnterior = 0;

    if (stockActualResult.rows.length > 0) {
      idMaterialTienda = stockActualResult.rows[0].id_material_tienda;
      stockAnterior = parseInt(stockActualResult.rows[0].stock) || 0;
    }

    // Actualizar el stock
    const result = await query(
      `
      INSERT INTO material_tienda (id_material, id_tienda, stock, stock_minimo)
      VALUES ($1, $2, $3, (
        SELECT COALESCE(stock_minimo, 0) FROM material_tienda 
        WHERE id_material = $1 AND id_tienda = $2
      ))
      ON CONFLICT (id_material, id_tienda) 
      DO UPDATE SET stock = material_tienda.stock + $3
      RETURNING id_material_tienda, stock
      `,
      [materialIdNum, tiendaIdNum, cantidad]
    );

    const stockNuevo = parseInt(result.rows[0].stock) || 0;
    idMaterialTienda = result.rows[0].id_material_tienda;

    // Registrar el movimiento en la tabla movimientos_stock
    await registrarMovimientoStock(
      idMaterialTienda,
      userIdNum,
      stockAnterior,
      stockNuevo,
      cantidad,
      "INGRESO"
    );

    return await getMaterialById(materialIdNum, negocioId);
  } catch (error) {
    console.error("Error en addStock service:", error);
    throw new Error(error.message || "Error al agregar stock");
  }
});

/**
 * Transferir stock entre tiendas
 */
const transferStock = (materialId, tiendaOrigen, tiendaDestino, cantidad, negocioId, userId) => withTransaction(async () => {
  try {
    console.log("🔍 transferStock service - materialId:", materialId, "origen:", tiendaOrigen, "destino:", tiendaDestino, "cantidad:", cantidad, "negocioId:", negocioId, "userId:", userId);

    const materialIdNum = parseInt(materialId);
    if (isNaN(materialIdNum)) {
      throw new Error("ID de material inválido");
    }

    const negocioIdNum = parseInt(negocioId);
    if (isNaN(negocioIdNum)) {
      throw new Error("ID de negocio inválido");
    }

    const tiendaOrigenNum = parseInt(tiendaOrigen);
    if (isNaN(tiendaOrigenNum)) {
      throw new Error("ID de tienda origen inválido");
    }

    const tiendaDestinoNum = parseInt(tiendaDestino);
    if (isNaN(tiendaDestinoNum)) {
      throw new Error("ID de tienda destino inválido");
    }

    const userIdNum = parseInt(userId);
    if (isNaN(userIdNum)) {
      throw new Error("ID de usuario inválido");
    }

    if (!Number.isInteger(Number(cantidad)) || Number(cantidad) <= 0) {
      throw new Error("La cantidad debe ser un entero mayor a 0");
    }
    cantidad = Number(cantidad);

    const existing = await getMaterialById(materialIdNum, negocioId);
    if (!existing) {
      throw new Error("Material no encontrado");
    }

    if (tiendaOrigenNum === tiendaDestinoNum) {
      throw new Error("La tienda de origen y destino deben ser distintas");
    }

    // Obtener stock de la tienda origen
    const stockOrigenResult = await query(
      'SELECT id_material_tienda, stock FROM material_tienda WHERE id_material = $1 AND id_tienda = $2 FOR UPDATE',
      [materialIdNum, tiendaOrigenNum]
    );
    
    if (stockOrigenResult.rows.length === 0) {
      throw new Error("No hay stock en la tienda de origen");
    }

    const idMaterialTiendaOrigen = stockOrigenResult.rows[0].id_material_tienda;
    const stockOrigen = parseInt(stockOrigenResult.rows[0].stock) || 0;
    
    if (stockOrigen < cantidad) {
      throw new Error(`Stock insuficiente. Disponible: ${stockOrigen}`);
    }

    // Obtener stock actual de la tienda destino
    const stockDestinoResult = await query(
      'SELECT id_material_tienda, stock FROM material_tienda WHERE id_material = $1 AND id_tienda = $2 FOR UPDATE',
      [materialIdNum, tiendaDestinoNum]
    );

    let idMaterialTiendaDestino;
    let stockDestinoAnterior = 0;

    if (stockDestinoResult.rows.length > 0) {
      idMaterialTiendaDestino = stockDestinoResult.rows[0].id_material_tienda;
      stockDestinoAnterior = parseInt(stockDestinoResult.rows[0].stock) || 0;
    }

    // Actualizar stock en tienda origen (restar)
    await query(
      `
      UPDATE material_tienda 
      SET stock = stock - $1 
      WHERE id_material = $2 AND id_tienda = $3
      `,
      [cantidad, materialIdNum, tiendaOrigenNum]
    );

    // Actualizar stock en tienda destino (sumar)
    const resultDestino = await query(
      `
      INSERT INTO material_tienda (id_material, id_tienda, stock, stock_minimo)
      VALUES ($1, $2, $3, 0)
      ON CONFLICT (id_material, id_tienda) 
      DO UPDATE SET stock = material_tienda.stock + $3
      RETURNING id_material_tienda, stock
      `,
      [materialIdNum, tiendaDestinoNum, cantidad]
    );

    const stockDestinoNuevo = parseInt(resultDestino.rows[0].stock) || 0;
    idMaterialTiendaDestino = resultDestino.rows[0].id_material_tienda;

    // Registrar movimiento de salida (origen)
    await registrarMovimientoStock(
      idMaterialTiendaOrigen,
      userIdNum,
      stockOrigen,
      stockOrigen - cantidad,
      -cantidad,
      "TRANSFERENCIA"
    );

    // Registrar movimiento de entrada (destino)
    await registrarMovimientoStock(
      idMaterialTiendaDestino,
      userIdNum,
      stockDestinoAnterior,
      stockDestinoNuevo,
      cantidad,
      "TRANSFERENCIA"
    );

    return await getMaterialById(materialIdNum, negocioId);
  } catch (error) {
    console.error("Error en transferStock service:", error);
    throw new Error(error.message || "Error al transferir stock");
  }
});

// ============================================
// TIPOS DE MATERIAL
// ============================================

const getMaterialTypes = async (negocioId) => {
  try {
    console.log("🔍 getMaterialTypes service - negocioId:", negocioId);

    const negocioIdNum = parseInt(negocioId);
    if (isNaN(negocioIdNum)) {
      console.warn("Invalid negocioId:", negocioId);
      return [];
    }

    const result = await query(
      `SELECT 
        id_tipo_material,
        nombre_tipo_material,
        id_negocio,
        es_sistema
      FROM tipo_material 
      WHERE id_negocio IS NULL OR id_negocio = $1
      ORDER BY es_sistema DESC, nombre_tipo_material`,
      [negocioIdNum]
    );
    
    return result.rows.map(r => ({
      id_tipo_material: r.id_tipo_material,
      nombre_tipo_material: r.nombre_tipo_material,
      id_negocio: r.id_negocio,
      es_sistema: r.es_sistema
    }));
  } catch (error) {
    console.error("Error en getMaterialTypes service:", error);
    return [];
  }
};

const createMaterialType = async (nombre, negocioId) => {
  try {
    console.log("🔍 createMaterialType service - nombre:", nombre, "negocioId:", negocioId);

    const negocioIdNum = parseInt(negocioId);
    if (isNaN(negocioIdNum)) {
      throw new Error("ID de negocio inválido");
    }

    const existing = await query(
      'SELECT id_tipo_material FROM tipo_material WHERE UPPER(BTRIM(nombre_tipo_material)) = UPPER(BTRIM($1)) AND (id_negocio IS NULL OR id_negocio = $2)',
      [nombre, negocioIdNum]
    );

    if (existing.rows.length > 0) {
      throw new Error("Este tipo ya existe");
    }

    await query(
      'INSERT INTO tipo_material (nombre_tipo_material, id_negocio, es_sistema) VALUES ($1, $2, false)',
      [nombre, negocioIdNum]
    );

    return await getMaterialTypes(negocioId);
  } catch (error) {
    console.error("Error en createMaterialType service:", error);
    throw new Error(error.message || "Error al crear el tipo");
  }
};

const updateMaterialType = async (oldName, newName, negocioId) => {
  try {
    console.log("🔍 updateMaterialType service - oldName:", oldName, "newName:", newName, "negocioId:", negocioId);

    const negocioIdNum = parseInt(negocioId);
    if (isNaN(negocioIdNum)) {
      throw new Error("ID de negocio inválido");
    }

    const existing = await query(
      `SELECT id_tipo_material, es_sistema FROM tipo_material 
       WHERE UPPER(nombre_tipo_material) = UPPER($1) AND (id_negocio IS NULL OR id_negocio = $2)`,
      [oldName, negocioIdNum]
    );

    if (existing.rows.length === 0) {
      throw new Error("Tipo no encontrado");
    }

    const tipo = existing.rows[0];
    if (tipo.es_sistema) {
      throw new Error("No se pueden editar tipos de sistema");
    }

    if (String(oldName).toUpperCase() !== String(newName).toUpperCase()) {
      const duplicate = await query(
        'SELECT id_tipo_material FROM tipo_material WHERE UPPER(BTRIM(nombre_tipo_material)) = UPPER(BTRIM($1)) AND (id_negocio IS NULL OR id_negocio = $2)',
        [newName, negocioIdNum]
      );

      if (duplicate.rows.length > 0) {
        throw new Error("Ya existe un tipo con ese nombre");
      }
    }

    await query(
      'UPDATE tipo_material SET nombre_tipo_material = $1 WHERE id_tipo_material = $2',
      [newName, tipo.id_tipo_material]
    );

    return await getMaterialTypes(negocioId);
  } catch (error) {
    console.error("Error en updateMaterialType service:", error);
    throw new Error(error.message || "Error al actualizar el tipo");
  }
};

const deleteMaterialType = async (nombre, negocioId) => {
  try {
    console.log("🔍 deleteMaterialType service - nombre:", nombre, "negocioId:", negocioId);

    const negocioIdNum = parseInt(negocioId);
    if (isNaN(negocioIdNum)) {
      throw new Error("ID de negocio inválido");
    }

    const existing = await query(
      `SELECT id_tipo_material, es_sistema FROM tipo_material 
       WHERE UPPER(nombre_tipo_material) = UPPER($1) AND (id_negocio IS NULL OR id_negocio = $2)`,
      [nombre, negocioIdNum]
    );

    if (existing.rows.length === 0) {
      throw new Error("Tipo no encontrado");
    }

    const tipo = existing.rows[0];
    if (tipo.es_sistema) {
      throw new Error("No se pueden eliminar tipos de sistema");
    }

    const materialsUsing = await query(
      'SELECT COUNT(*) as count FROM material WHERE id_tipo_material = $1 AND id_negocio = $2',
      [tipo.id_tipo_material, negocioIdNum]
    );

    if (parseInt(materialsUsing.rows[0].count) > 0) {
      throw new Error("No se puede eliminar el tipo porque hay materiales que lo usan");
    }

    await query(
      'DELETE FROM tipo_material WHERE id_tipo_material = $1',
      [tipo.id_tipo_material]
    );

    return await getMaterialTypes(negocioId);
  } catch (error) {
    console.error("Error en deleteMaterialType service:", error);
    throw new Error(error.message || "Error al eliminar el tipo");
  }
};

// ============================================
// ESTADÍSTICAS Y ALERTAS
// ============================================

const getMaterialStats = async (negocioId) => {
  try {
    console.log("🔍 getMaterialStats service - negocioId:", negocioId);

    const negocioIdNum = parseInt(negocioId);
    if (isNaN(negocioIdNum)) {
      console.warn("Invalid negocioId:", negocioId);
      return {
        totalMateriales: 0,
        totalMonturas: 0,
        totalStock: 0,
        lowStockCount: 0,
        tiposCount: {}
      };
    }

    const totalMateriales = await query(
      'SELECT COUNT(*) as total FROM material WHERE id_negocio = $1',
      [negocioIdNum]
    );

    const totalMonturas = await query(
      `
      SELECT COUNT(*) as total 
      FROM material m
      INNER JOIN tipo_material tm ON m.id_tipo_material = tm.id_tipo_material
      WHERE m.id_negocio = $1 AND UPPER(tm.nombre_tipo_material) = 'MONTURA'
      `,
      [negocioIdNum]
    );

    const totalStock = await query(
      'SELECT COALESCE(SUM(stock), 0) as total FROM material_tienda mt INNER JOIN material m ON mt.id_material = m.id_material WHERE m.id_negocio = $1',
      [negocioIdNum]
    );

    const lowStock = await query(
      `
      SELECT COUNT(DISTINCT mt.id_material) as total
      FROM material_tienda mt
      INNER JOIN material m ON mt.id_material = m.id_material
      WHERE m.id_negocio = $1 AND mt.stock < mt.stock_minimo
      `,
      [negocioIdNum]
    );

    const tiposCount = await query(
      `
      SELECT tm.nombre_tipo_material as tipo, COUNT(*) as count
      FROM material m
      INNER JOIN tipo_material tm ON m.id_tipo_material = tm.id_tipo_material
      WHERE m.id_negocio = $1
      GROUP BY tm.nombre_tipo_material
      `,
      [negocioIdNum]
    );

    const tiposCountObj = {};
    tiposCount.rows.forEach(r => {
      tiposCountObj[r.tipo] = parseInt(r.count);
    });

    return {
      totalMateriales: parseInt(totalMateriales.rows[0].total) || 0,
      totalMonturas: parseInt(totalMonturas.rows[0].total) || 0,
      totalStock: parseInt(totalStock.rows[0].total) || 0,
      lowStockCount: parseInt(lowStock.rows[0].total) || 0,
      tiposCount: tiposCountObj
    };
  } catch (error) {
    console.error("Error en getMaterialStats service:", error);
    return {
      totalMateriales: 0,
      totalMonturas: 0,
      totalStock: 0,
      lowStockCount: 0,
      tiposCount: {}
    };
  }
};

const getLowStockAlerts = async (negocioId) => {
  try {
    console.log("🔍 getLowStockAlerts service - negocioId:", negocioId);

    const negocioIdNum = parseInt(negocioId);
    if (isNaN(negocioIdNum)) {
      console.warn("Invalid negocioId:", negocioId);
      return [];
    }

    const result = await query(
      `
      SELECT 
        m.id_material as "materialId",
        m.nombre_material as nombre,
        tm.nombre_tipo_material as tipo,
        mt.id_tienda as "tiendaId",
        t.nombre_tienda as "tiendaNombre",
        mt.stock as "stockActual",
        mt.stock_minimo as "stockMinimo"
      FROM material_tienda mt
      INNER JOIN material m ON mt.id_material = m.id_material
      INNER JOIN tipo_material tm ON m.id_tipo_material = tm.id_tipo_material
      INNER JOIN tienda t ON mt.id_tienda = t.id_tienda
      WHERE m.id_negocio = $1 AND mt.stock < mt.stock_minimo
      ORDER BY m.nombre_material, t.nombre_tienda
      `,
      [negocioIdNum]
    );

    return result.rows || [];
  } catch (error) {
    console.error("Error en getLowStockAlerts service:", error);
    return [];
  }
};

// ============================================
// TIENDAS
// ============================================

const getTiendas = async (negocioId) => {
  try {
    console.log("🔍 getTiendas service - negocioId:", negocioId);

    const negocioIdNum = parseInt(negocioId);
    if (isNaN(negocioIdNum)) {
      console.warn("⚠️ Invalid negocioId:", negocioId);
      return [];
    }
    
    const result = await query(
      'SELECT id_tienda as id, nombre_tienda as nombre FROM tienda WHERE id_negocio = $1 AND estado = $2 ORDER BY nombre_tienda',
      [negocioIdNum, 'activo']
    );
    
    console.log("✅ Tiendas encontradas:", result.rows.length);
    return result.rows || [];
  } catch (error) {
    console.error("Error en getTiendas service:", error);
    return [];
  }
};

module.exports = {
  getMateriales,
  getMaterialById,
  createMaterial,
  updateMaterial,
  deleteMaterial,
  addStock,
  transferStock,
  getMaterialTypes,
  createMaterialType,
  updateMaterialType,
  deleteMaterialType,
  getMaterialStats,
  getLowStockAlerts,
  getTiendas
};