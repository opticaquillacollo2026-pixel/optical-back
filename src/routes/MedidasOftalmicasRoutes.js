// src/routes/MedidasOftalmicasRoutes.js
const express = require("express");
const router = express.Router();
const medidasOftalmicasController = require("../controllers/MedidasOftalmicasController");
const { authenticate } = require("../middleware/loginmiddleware");
const { query } = require("../../db");
const { personaDe } = require("../middleware/tenantmiddleware");

router.use(authenticate);

const clienteParam = personaDe((req) => req.params.clientId);
const clienteBody = personaDe((req) => req.body.clientId);
const clienteDeMedida = personaDe(async (req) => {
  const id = parseInt(req.params.medidaId);
  const { rows } = await query("SELECT id_persona FROM medida WHERE id_medida = $1", [Number.isNaN(id) ? 0 : id]);
  return rows[0]?.id_persona ?? 0;
});

// ============================================
// RUTAS DE MEDIDAS OFTÁLMICAS
// ============================================

// Obtener la medida más reciente de un cliente
router.get("/:clientId", clienteParam, medidasOftalmicasController.getMedidas);

// Obtener el historial completo de medidas de un cliente
router.get("/:clientId/historial", clienteParam, medidasOftalmicasController.getHistorialMedidas);

// Obtener una medida por su ID
router.get("/medida/:medidaId", clienteDeMedida, medidasOftalmicasController.getMedidaById);

// Guardar o actualizar medidas de un cliente
router.post("/", clienteBody, medidasOftalmicasController.saveMedidas);

// Eliminar una medida específica (?medidaId=123) o todas las de un cliente
router.delete("/:clientId", clienteParam, medidasOftalmicasController.deleteMedidas);

module.exports = router;