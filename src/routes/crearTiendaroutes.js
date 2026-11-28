// src/routes/crearTiendaroutes.js
const express = require("express");
const router = express.Router();
const crearTiendaController = require("../controllers/crearTiendaController");
const { authenticate, authorize } = require("../middleware/loginmiddleware");
const { limiteRegistro } = require("../middleware/ratelimit");

const soloSpider = [authenticate, authorize(["Spider Admin"])];

// Públicas: registro de una tienda nueva desde el login

router.post("/crear", limiteRegistro, crearTiendaController.crearTienda);
router.post("/validar-carnet", limiteRegistro, crearTiendaController.validarCarnet);
router.post("/validar-usuario", limiteRegistro, crearTiendaController.validarUsuario);

// Administración
router.get("/stats", soloSpider, crearTiendaController.getStats);
router.get("/tiendas", soloSpider, crearTiendaController.getTiendas);
router.get("/tienda/:id", soloSpider, crearTiendaController.getTiendaById);
router.put("/tienda/:id", soloSpider, crearTiendaController.updateTienda);
router.delete("/tienda/:id", soloSpider, crearTiendaController.deleteTienda);
router.get("/tienda/:id/estado", soloSpider, crearTiendaController.verificarEstadoTienda);

module.exports = router;