// src/routes/formularioUserRoutes.js
const express = require("express");
const router = express.Router();
const formularioUserController = require("../controllers/formularioUserController");
const { authenticate } = require("../middleware/loginmiddleware");
const { usuarioParam, tiendaParam, requierePermiso } = require("../middleware/tenantmiddleware");

router.use(authenticate, requierePermiso("usuarios"));

// Rutas para el formulario de usuarios
router.post("/buscar-carnet", formularioUserController.findUserByCarnet);
router.post("/verificar-usuario", formularioUserController.isUsernameTaken);
router.get("/tiendas/:tiendaId/limite", tiendaParam("tiendaId"), formularioUserController.getMaxUsersForStore);
router.get("/tiendas/:tiendaId/can-add", tiendaParam("tiendaId"), formularioUserController.canAddUserToStore);
router.post("/", formularioUserController.createUser);
router.put("/:id", usuarioParam("id"), formularioUserController.updateUser);

module.exports = router;