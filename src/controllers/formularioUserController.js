// src/controllers/formularioUserController.js
const formularioUserService = require("../services/formularioUserService");
const { esSpider, negociosDe, verificarTiendas } = require("../middleware/tenantmiddleware");

const ROLES_ASIGNABLES = ["Administrador", "Vendedor", "Medidor"];

// Nadie crea ni asciende a Spider Admin desde el formulario, ni asigna tiendas ajenas.
const validarAlta = async (req) => {
  const { role, tiendaId, tiendaIds } = req.body;
  if (role && !ROLES_ASIGNABLES.includes(role)) throw new Error("Rol inválido");
  if (role === "Administrador" && !["Spider Admin", "Administrador"].includes(req.user.rol_nombre)) {
    throw new Error("Solo un administrador puede asignar el rol Administrador");
  }
  await verificarTiendas(req.user, [tiendaId, tiendaIds || []]);
};

// ============================================
// FORMULARIO DE USUARIOS
// ============================================

const findUserByCarnet = async (req, res) => {
  try {
    const { carnet } = req.body;
    if (!carnet) {
      return res.status(400).json({ success: false, message: "Carnet es requerido" });
    }
    const user = await formularioUserService.findUserByCarnet(carnet);
    // Persona de otro negocio: solo se informa que existe, sin exponer sus datos.
    const propia = !user || esSpider(req.user) ||
      (user.tiendaIds || []).some((id) => req.user.stores.some((s) => s.id_tienda === id));
    res.json({ success: true, user: propia ? user : { id: user.id, role: user.role } });
  } catch (error) {
    console.error("Error en findUserByCarnet:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const isUsernameTaken = async (req, res) => {
  try {
    const { username, excludeUserId } = req.body;
    if (!username) {
      return res.status(400).json({ success: false, message: "Usuario es requerido" });
    }
    const taken = await formularioUserService.isUsernameTaken(username, excludeUserId);
    res.json({ success: true, taken });
  } catch (error) {
    console.error("Error en isUsernameTaken:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const getMaxUsersForStore = async (req, res) => {
  try {
    const { tiendaId } = req.params;
    const maxUsers = await formularioUserService.getMaxUsersForStore(tiendaId);
    res.json({ success: true, maxUsers });
  } catch (error) {
    console.error("Error en getMaxUsersForStore:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const canAddUserToStore = async (req, res) => {
  try {
    const { tiendaId } = req.params;
    const canAdd = await formularioUserService.canAddUserToStore(tiendaId);
    res.json({ success: true, canAdd });
  } catch (error) {
    console.error("Error en canAddUserToStore:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const createUser = async (req, res) => {
  try {
    const userData = req.body;
    await validarAlta(req);
    const newUser = await formularioUserService.createUser(userData);
    res.status(201).json({ success: true, user: newUser });
  } catch (error) {
    console.error("Error en createUser:", error);
    res.status(400).json({ success: false, message: error.message });
  }
};

const updateUser = async (req, res) => {
  try {
    const { id } = req.params;
    await validarAlta(req);
    const userData = { ...req.body, negocios: esSpider(req.user) ? null : negociosDe(req.user) };
    const updatedUser = await formularioUserService.updateUser(id, userData);
    res.json({ success: true, user: updatedUser });
  } catch (error) {
    console.error("Error en updateUser:", error);
    res.status(400).json({ success: false, message: error.message });
  }
};

module.exports = {
  findUserByCarnet,
  isUsernameTaken,
  getMaxUsersForStore,
  canAddUserToStore,
  createUser,
  updateUser,
};