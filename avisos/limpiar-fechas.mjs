// Borra las fechas señaladas que ya han pasado y no son de todos los años (una misa, el
// día del banco, el reparto de gas): son muchas, no tienen ficha y solo estorban en el
// CMS y en los meses pasados del calendario. Lo lanza cada noche limpiar-fechas.yml.
//
//   node avisos/limpiar-fechas.mjs            dice cuáles borraría
//   node avisos/limpiar-fechas.mjs --borrar   borra los ficheros (no commitea)
//
// Se borra al día siguiente de «Hasta» o, si no tiene, de «Fecha», en hora de Madrid.
// Las de «Todos los años» no se tocan nunca. Ante la duda (sin fecha, o un JSON que no se
// entiende) tampoco. Lo borrado sigue en el historial de git.
//
// Sin dependencias.

import { readdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { hoyMadrid, RAIZ } from "./guardar-ficha.mjs";

const CARPETA = join(RAIZ, "web-static", "content", "fechas");
const DIA = /^\d{4}-\d{2}-\d{2}/;

const diaDe = (valor) => String(valor ?? "").match(DIA)?.[0] ?? null;

export const haPasado = (f, hoy) => {
  if (f.anual) return false;
  const inicio = diaDe(f.fecha);
  if (!inicio) return false;
  // Como en build-content.mjs: un «Hasta» anterior a la fecha no cuenta
  const fin = diaDe(f.fecha_fin);
  return (fin && fin > inicio ? fin : inicio) < hoy;
};

if (process.argv[1] === import.meta.filename) {
  const borrar = process.argv.includes("--borrar");
  const hoy = hoyMadrid();
  let cuantas = 0;
  for (const fichero of (await readdir(CARPETA)).filter((f) => f.endsWith(".json")).sort()) {
    const ruta = join(CARPETA, fichero);
    let ficha;
    try {
      ficha = JSON.parse(await readFile(ruta, "utf8"));
    } catch {
      console.warn(`⚠ ${fichero}: no se entiende, se deja`);
      continue;
    }
    if (!haPasado(ficha, hoy)) continue;
    if (borrar) await unlink(ruta);
    cuantas += 1;
    console.log(`${borrar ? "Borrada" : "Se borraría"}: ${ficha.nombre} (${diaDe(ficha.fecha)}) · ${fichero}`);
  }
  if (!cuantas) console.log("No hay fechas pasadas que borrar");
}
