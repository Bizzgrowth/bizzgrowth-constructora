/**
 * Marca por instalación: el logo y el nombre del negocio arriba en la barra lateral y en la pestaña.
 *
 * Se lee de `window.BIZZ_CONFIG.marca` (`public/config.js`, editable sin recompilar):
 *
 * ```js
 * window.BIZZ_CONFIG = { marca: { nombre: 'Mi negocio', subtitulo: 'Lo que hacemos', logo: 'marca/logo.svg' } };
 * ```
 *
 * Sin `marca` (o sin `nombre`) se ve la de siempre: el logotipo de Bizzgrowth CRM. El logo es una imagen
 * cuadrada (isotipo) servida desde `public/`; si falta, va el isotipo del producto junto al nombre.
 */
export interface MarcaNegocio {
  nombre: string;
  subtitulo: string | null;
  logo: string | null;
}

function textoONulo(valor: unknown): string | null {
  return typeof valor === 'string' && valor.trim() ? valor.trim() : null;
}

export function marcaNegocio(): MarcaNegocio | null {
  const marca = (globalThis as { BIZZ_CONFIG?: { marca?: Record<string, unknown> } }).BIZZ_CONFIG?.marca;
  const nombre = textoONulo(marca?.['nombre']);
  if (!nombre) return null;
  return { nombre, subtitulo: textoONulo(marca?.['subtitulo']), logo: textoONulo(marca?.['logo']) };
}
