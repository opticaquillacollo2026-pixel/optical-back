// Contraseñas: bcrypt nativo si está disponible; si no (por ejemplo dentro de la
// app de escritorio), bcryptjs, que es JavaScript puro y genera el mismo formato.
let bcrypt;
try {
  bcrypt = require("bcrypt");
} catch {
  bcrypt = require("bcryptjs");
}
module.exports = bcrypt;
