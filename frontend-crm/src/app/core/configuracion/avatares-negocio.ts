/**
 * Avatares por instalación: cómo se ve a una persona cuando no hay foto, y fotos del equipo servidas desde `public/`.
 *
 * Se lee de `window.BIZZ_CONFIG.avatares` (`public/config.js`, editable sin recompilar):
 *
 * ```js
 * window.BIZZ_CONFIG = {
 *   avatares: {
 *     estilo: 'iniciales',                                    // 'generado' (por defecto) o 'iniciales'
 *     fotos: { 'carlos@negocio.com': 'equipo/carlos.jpg' },   // por correo (o por nombre completo)
 *   },
 * };
 * ```
 *
 * - `estilo: 'iniciales'` cambia el dibujo generado del nombre por las iniciales sobre el color de acento.
 * - `fotos` pone una foto a quien no subió la suya en «Mi cuenta» y también donde la API no manda la foto (la lista de
 *   usuarios, por ejemplo). La foto que la persona subió (066) manda sobre esta.
 *
 * Sin `avatares` todo queda como siempre: el avatar generado del nombre.
 */
export type EstiloAvatar = 'generado' | 'iniciales';

export interface AvataresNegocio {
  estilo: EstiloAvatar;
  fotos: Readonly<Record<string, string>>;
}

function clave(texto: string): string {
  return texto.trim().toLowerCase();
}

export function avataresNegocio(): AvataresNegocio {
  const avatares = (globalThis as { BIZZ_CONFIG?: { avatares?: Record<string, unknown> } }).BIZZ_CONFIG?.avatares;
  const fotos: Record<string, string> = {};
  const crudas = avatares?.['fotos'];
  if (crudas && typeof crudas === 'object') {
    for (const [quien, ruta] of Object.entries(crudas as Record<string, unknown>)) {
      if (typeof ruta === 'string' && ruta.trim()) fotos[clave(quien)] = ruta.trim();
    }
  }
  return { estilo: avatares?.['estilo'] === 'iniciales' ? 'iniciales' : 'generado', fotos };
}

/** Foto configurada para esa persona, buscada por correo y luego por nombre; `null` si no hay. */
export function fotoDeConfiguracion(correo: string | null | undefined, nombre: string | null | undefined, config = avataresNegocio()): string | null {
  for (const valor of [correo, nombre]) {
    if (!valor) continue;
    const foto = config.fotos[clave(valor)];
    if (foto) return foto;
  }
  return null;
}
