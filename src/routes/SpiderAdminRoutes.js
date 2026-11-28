// src/routes/SpiderAdminRoutes.js
const express = require("express");
const router = express.Router();
const spiderAdminController = require("../controllers/SpiderAdminController");
const { authenticate, authorize } = require("../middleware/loginmiddleware");

const soloSpider = [authenticate, authorize(["Spider Admin"])];

// ============================================
// RUTAS DE ESTADÍSTICAS
// ============================================

router.get("/dashboard/stats", soloSpider, spiderAdminController.getDashboardStats);
router.get("/dashboard/ingresos-mensuales", soloSpider, spiderAdminController.getIngresosMensuales);

// ============================================
// RUTAS DE NEGOCIOS
// ============================================

router.get("/negocios", soloSpider, spiderAdminController.getNegocios);
router.get("/negocio/:id", soloSpider, spiderAdminController.getNegocioById);

// ============================================
// RUTAS DE ADMINISTRADORES (Backward compatible)
// ============================================

router.get("/admins", soloSpider, spiderAdminController.getAdmins);
router.get("/admin/:id", soloSpider, spiderAdminController.getAdminById);

// ============================================
// RUTAS DE TIENDAS
// ============================================

router.get("/tiendas", soloSpider, spiderAdminController.getTiendas);
router.get("/tienda/:id", soloSpider, spiderAdminController.getTiendaById);
router.post("/tiendas", soloSpider, spiderAdminController.createStore);
router.put("/tienda/:id/limite", soloSpider, spiderAdminController.updateUserLimit);
router.put("/tienda/:id/precio", soloSpider, spiderAdminController.updateStorePrice);

// ============================================
// RUTAS DE PAGOS
// ============================================

router.get("/pagos/:tiendaId", soloSpider, spiderAdminController.getPaymentHistory);
router.get("/pagos", soloSpider, spiderAdminController.getAllPayments);
router.post("/pagos", soloSpider, spiderAdminController.registerPayment);

// ============================================
// RUTAS DE SOLICITUDES
// ============================================

router.get("/solicitudes", soloSpider, spiderAdminController.getRequests);
router.put("/solicitudes/:id/aprobar", soloSpider, spiderAdminController.approveRequest);
router.put("/solicitudes/:id/rechazar", soloSpider, spiderAdminController.rejectRequest);

// ============================================
// RUTAS DE LOGOS
// ============================================

router.get("/logos", soloSpider, spiderAdminController.getTiendaLogos);
router.post("/logo/:tiendaId", soloSpider, spiderAdminController.saveTiendaLogo);

module.exports = router;