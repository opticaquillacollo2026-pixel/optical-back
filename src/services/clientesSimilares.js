// Detecta personas parecidas antes de registrar una nueva, para evitar duplicados
// por errores de tipeo (nombre, carnet o celular casi iguales).

const sinAcentos = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "");
const palabras = (s) => sinAcentos(s).toLowerCase().replace(/[^a-z0-9ñ ]/g, " ").split(/\s+/).filter(Boolean);
const alfanum = (s) => sinAcentos(s).toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Celular sin código de país: los últimos 8 dígitos. */
const celularBase = (s) => {
  const d = String(s ?? "").replace(/\D/g, "");
  return d.length > 8 ? d.slice(-8) : d;
};

/** Distancia de edición contando la transposición de dos letras vecinas como un solo error. */
function distancia(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const costo = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + costo);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

const parecido = (a, b) => 1 - distancia(a, b) / Math.max(a.length, b.length, 1);

/**
 * Parecido entre dos nombres completos (0 a 1).
 * Cada palabra del nombre más corto se compara con la más parecida del otro,
 * así "Rodrigo Peralta" coincide con "Rodrigo Peralta Gómez" y con el orden invertido.
 */
function parecidoNombre(a, b) {
  const x = palabras(a);
  const y = palabras(b);
  if (x.length < 2 || y.length < 2) return 0;
  const [corto, largo] = x.length <= y.length ? [x, y] : [y, x];
  const libres = [...largo];
  let suma = 0;
  let letras = 0;
  for (const p of corto) {
    let mejor = -1;
    let valor = 0;
    libres.forEach((q, i) => {
      const v = parecido(p, q);
      if (v > valor) { valor = v; mejor = i; }
    });
    if (mejor >= 0) libres.splice(mejor, 1);
    suma += valor * p.length;
    letras += p.length;
  }
  return letras ? suma / letras : 0;
}

const UMBRAL_NOMBRE = 0.75;

/** Iguales, con un error de tipeo, o uno contiene al otro con hasta 2 caracteres de más (p. ej. extensión). */
function codigoParecido(a, b, minimo) {
  if (!a || !b || a.length < minimo || b.length < minimo) return false;
  if (a === b) return true;
  if (Math.abs(a.length - b.length) <= 2 && (a.includes(b) || b.includes(a))) return true;
  return distancia(a, b) <= 1;
}

/**
 * Compara los datos nuevos con las personas existentes.
 * Devuelve las parecidas, primero las de más coincidencias.
 */
function buscarParecidos(nuevo, personas, limite = 5) {
  const nombre = `${nuevo.nombre ?? ""} ${nuevo.apellidos ?? ""}`;
  const carnet = alfanum(nuevo.carnet);
  const cel = celularBase(nuevo.celular);
  const resultado = [];
  for (const p of personas) {
    const motivos = [];
    const pn = parecidoNombre(nombre, `${p.nombre ?? ""} ${p.apellidos ?? ""}`);
    if (pn >= UMBRAL_NOMBRE) motivos.push("nombre");
    const pc = alfanum(p.carnet);
    if (codigoParecido(carnet, pc, 4)) motivos.push(carnet === pc ? "carnet igual" : "carnet");
    const pcel = celularBase(p.celular);
    if (codigoParecido(cel, pcel, 7)) motivos.push(cel === pcel ? "celular igual" : "celular");
    if (motivos.length) resultado.push({ ...p, motivos, puntaje: motivos.length + pn });
  }
  return resultado.sort((a, b) => b.puntaje - a.puntaje).slice(0, limite).map(({ puntaje, ...p }) => p);
}

module.exports = { buscarParecidos, parecidoNombre, distancia, celularBase };
