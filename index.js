// La BD guarda hora de Bolivia sin zona horaria. Fijarla aquí da el mismo resultado
// en cualquier servidor (Render usa UTC y mostraba las horas 4 h antes).
process.env.TZ = "America/La_Paz";

const express = require("express");
const cors = require("cors");
const { connectDB } = require("./db");
const { createServer } = require('http'); // <-- NUEVO
const { initSocket } = require('./src/socket');
if (!process.env.JWT_SECRET) {
  console.error("Falta la variable de entorno JWT_SECRET. El servidor no puede iniciar.");
  process.exit(1);
}

const app = express();
// Render pone un proxy delante: necesario para conocer la IP real del cliente.
app.set("trust proxy", 1);
const server = createServer(app);
const allowedOrigins = [
  "http://localhost:8080",
  "https://optisystem.spiderlabsystems.com",  
  "https://optical-back.onrender.com",    
  // App de escritorio: su propio origen local (CORS_ORIGINS="http://127.0.0.1:47331").
  ...String(process.env.CORS_ORIGINS || "").split(",").map((o) => o.trim()).filter(Boolean),
];

const corsOptions = {
  origin: function (origin, callback) {
    if (!origin) return callback(null, true);

    // Comparación exacta: con "includes" pasaban dominios como "sitio.com.malo.com".
    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    const msg = `El origen ${origin} no tiene permiso de acceso.`;
    console.warn(msg);
    return callback(null, false);
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
};
const io = initSocket(server, allowedOrigins);
app.use(cors(corsOptions));

app.options("*", cors(corsOptions));

app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ limit: "10mb", extended: true }));

const loginRoutes = require("./src/routes/loginroutes");
// La sesión se guarda unos segundos en memoria: al cambiar usuarios, tiendas o permisos se olvida.
const { olvidarSesion } = require("./src/middleware/loginmiddleware");
app.use(["/api/usuariosRoutes", "/api/formulario-usuario", "/api/spider-admin", "/api/configuracion"], (req, res, next) => {
  if (req.method !== "GET") res.on("finish", () => olvidarSesion());
  next();
});

app.use("/api/login", loginRoutes);
const crearTiendaRoutes = require("./src/routes/crearTiendaroutes");
app.use("/api/crearTienda", crearTiendaRoutes);
const usuariosRoutes = require("./src/routes/usuariosRoutes");
app.use("/api/usuariosRoutes", usuariosRoutes);
const formularioUserRoutes = require("./src/routes/formularioUserRoutes");
app.use("/api/formulario-usuario", formularioUserRoutes);
const materialesRoutes = require("./src/routes/materialesRoutes");
app.use("/api/materiales", materialesRoutes);
const organicoRoutes = require("./src/routes/organicoRoutes");
app.use("/api/organico", organicoRoutes);
const organicoFormularioRoutes = require("./src/routes/organicoFormularioRoutes");
app.use("/api/organico-formulario", organicoFormularioRoutes);
const clientesRoutes = require("./src/routes/clientesRoutes");
app.use("/api/clientes", clientesRoutes);
const HistorialVentasRoutes = require("./src/routes/HistorialVentasRoutes");
app.use("/api/historial-ventas", HistorialVentasRoutes);
const PagosPendientesRoutes = require("./src/routes/PagosPendientesRoutes");
app.use("/api/pagos-pendientes", PagosPendientesRoutes);
const EntregasPendientesRoutes = require("./src/routes/EntregasPendientesRoutes");
app.use("/api/entregas-pendientes", EntregasPendientesRoutes);
const cajaRoutes = require("./src/routes/CajaRoutes");
app.use("/api/caja", cajaRoutes);
const reportesRoutes = require("./src/routes/reportesRoutes");
app.use("/api/reportes", reportesRoutes);
const DashboardRoutes = require("./src/routes/DashboardRoutes");
app.use("/api/dashboard", DashboardRoutes);
const ConfiguracionRoutes = require("./src/routes/ConfiguracionRoutes");
app.use("/api/configuracion", ConfiguracionRoutes);
const SpiderAdminRoutes = require("./src/routes/SpiderAdminRoutes");
app.use("/api/spider-admin", SpiderAdminRoutes);
const RouteMedidasOftalmicasRoutess = require("./src/routes/MedidasOftalmicasRoutes");
app.use("/api/medidas-oftalmicas", RouteMedidasOftalmicasRoutess);
const NuevaVentaRoutes = require("./src/routes/NuevaVentaRoutes");
app.use("/api/nueva-venta", NuevaVentaRoutes);

app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({
    success: false,
    message: "Error interno del servidor",
    error: process.env.NODE_ENV === "development" ? err.message : undefined,
  });
});

// App de escritorio: el mismo servidor entrega la web (STATIC_DIR) y la API.
if (process.env.STATIC_DIR) {
  const path = require("path");
  const carpeta = path.resolve(process.env.STATIC_DIR);
  app.use(express.static(carpeta, { index: false, maxAge: "1h" }));
  // Rutas de la web (F5 en /ventas, etc.): siempre index.html; /api sigue con su 404.
  app.get(/^(?!\/api\/).*/, (req, res) => res.sendFile(path.join(carpeta, "index.html")));
}

app.use("*", (req, res) => {
  res.status(404).json({
    success: false,
    message: `Ruta no encontrada: ${req.originalUrl}`,
  });
});
const startServer = async () => {
  try {
    await connectDB();
    const PORT = process.env.PORT || 5000;
    // HOST: la app de escritorio escucha solo en 127.0.0.1 (no se ve desde la red).
    server.listen(PORT, process.env.HOST || undefined, () => {
      console.log(`Servidor corriendo en el puerto ${PORT}`);
    });
  } catch (error) {
    console.error("Error al iniciar el servidor:", error);
    process.exit(1);
  }
};

startServer();
