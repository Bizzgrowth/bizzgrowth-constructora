/**
 * Menú por instalación: qué entradas se ocultan y con qué rótulo salen, sin tocar el código del producto.
 *
 * Se lee de `window.BIZZ_CONFIG.menu` (`public/config.js`, editable sin recompilar):
 *
 * ```js
 * window.BIZZ_CONFIG = { menu: { ocultar: ['/panel/inventario'], rotulos: { '/panel/documentos': 'Planos y documentos' } } };
 * ```
 *
 * Ocultar una entrada solo la quita del menú: la ruta, su permiso y su API siguen iguales. Los rótulos de las
 * entradas que usan una clave de i18n se cambian mejor en `es.json` (así el título de la página dice lo mismo).
 */
export interface MenuNegocio {
  ocultar: readonly string[];
  rotulos: Readonly<Record<string, string>>;
}

export function menuNegocio(): MenuNegocio {
  const menu = (globalThis as { BIZZ_CONFIG?: { menu?: Partial<MenuNegocio> } }).BIZZ_CONFIG?.menu;
  return {
    ocultar: Array.isArray(menu?.ocultar) ? menu.ocultar.filter(r => typeof r === 'string') : [],
    rotulos: menu?.rotulos && typeof menu.rotulos === 'object' ? menu.rotulos : {},
  };
}

/** Aplica la configuración a los grupos del menú: quita las entradas ocultas y pone los rótulos propios. */
export function aplicarMenuNegocio<S extends { ruta: string; texto?: string }, G extends { secciones: S[] }>(grupos: G[], config = menuNegocio()): G[] {
  const ocultas = new Set(config.ocultar);
  return grupos.map(grupo => ({
    ...grupo,
    secciones: grupo.secciones
      .filter(seccion => !ocultas.has(seccion.ruta))
      .map(seccion => (config.rotulos[seccion.ruta] ? { ...seccion, texto: config.rotulos[seccion.ruta] } : seccion)),
  }));
}
