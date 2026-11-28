// src/middleware/ratelimit.js
// Límite de intentos en memoria (una instancia). Sin dependencias externas.

const crearLimite = ({ max, ventanaMs, clave, soloFallos = false, mensaje }) => {
  const registros = new Map();

  setInterval(() => {
    const ahora = Date.now();
    for (const [k, r] of registros) if (r.hasta <= ahora) registros.delete(k);
  }, ventanaMs).unref();

  return (req, res, next) => {
    const k = clave(req);
    const ahora = Date.now();
    let r = registros.get(k);
    if (!r || r.hasta <= ahora) {
      r = { n: 0, hasta: ahora + ventanaMs };
      registros.set(k, r);
    }

    if (r.n >= max) {
      res.set("Retry-After", String(Math.ceil((r.hasta - ahora) / 1000)));
      return res.status(429).json({ success: false, message: mensaje });
    }

    r.n++;
    if (soloFallos) {
      res.on("finish", () => {
        if (res.statusCode < 400) registros.delete(k);
        else if (res.statusCode >= 500) r.n--;
      });
    }
    next();
  };
};

const limiteLogin = crearLimite({
  max: 10,
  ventanaMs: 10 * 60 * 1000,
  soloFallos: true,
  clave: (req) => `${req.ip}|${String(req.body?.username || "").toLowerCase()}`,
  mensaje: "Demasiados intentos fallidos. Espera 10 minutos e inténtalo de nuevo.",
});

const limiteRegistro = crearLimite({
  max: 60,
  ventanaMs: 10 * 60 * 1000,
  clave: (req) => req.ip,
  mensaje: "Demasiadas solicitudes. Espera unos minutos e inténtalo de nuevo.",
});

module.exports = { limiteLogin, limiteRegistro };
