// src/routes/usuariosRoutes.js
const express = require("express");
const router = express.Router();
const usuariosController = require("../controllers/usuariosController");
const { authenticate } = require("../middleware/loginmiddleware");
const { usuarioParam, tiendaParam, negocioParam, requierePermiso } = require("../middleware/tenantmiddleware");

router.use(authenticate);

const gestion = requierePermiso("usuarios");
const usuario = usuarioParam("id");

// Rutas de usuarios
router.get("/", gestion, usuariosController.getUsers);
router.get("/stats", gestion, usuariosController.getUserStats);
router.get("/:id", gestion, usuario, usuariosController.getUserById);
router.put("/:id", gestion, usuario, usuariosController.updateUser);
router.delete("/:id", gestion, usuario, usuariosController.deleteUser);
router.patch("/:id/status", gestion, usuario, usuariosController.toggleUserStatus);
router.patch("/:id/permissions", gestion, usuario, usuariosController.updateUserPermissions);

// NUEVA RUTA: Cambiar contraseña
router.post("/:id/change-password", usuariosController.changePassword);

// Rutas de tiendas
router.get("/tiendas/:tiendaId/limite", tiendaParam("tiendaId"), usuariosController.getMaxUsersForStore);

// Ruta para obtener responsable del negocio
router.get("/negocio/:negocioId/responsable", negocioParam("negocioId"), usuariosController.getNegocioResponsable);

// Ruta para eliminar un usuario de una tienda específica (para medidores)
router.delete("/:userId/tienda/:tiendaId", gestion, usuarioParam("userId"), tiendaParam("tiendaId"), usuariosController.deleteUserFromStore);

module.exports = router;