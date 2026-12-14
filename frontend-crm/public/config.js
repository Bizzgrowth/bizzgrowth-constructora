// Configuración de ejecución del panel: se puede editar sin recompilar (en Docker, montar este archivo).
// zonaHoraria: nombre IANA de la zona en la que el negocio muestra fechas y horas. Debe coincidir con ZONA_HORARIA de la API.
// menu: entradas del menú que esta instalación oculta (la ruta y su API siguen) y rótulos propios por ruta
// (core/configuracion/menu-negocio.ts). Constructora Horizonte: sin promociones, inventario ni seguimiento clínico.
window.BIZZ_CONFIG = {
  // marca: logo y nombre arriba en la barra lateral y en la pestaña (core/configuracion/marca-negocio.ts).
  // Sin ella se ve la de Bizzgrowth CRM.
  marca: {
    nombre: 'Constructora Horizonte',
    subtitulo: 'Baños y cocinas',
    logo: 'marca/horizonte-logo.svg',
  },
  zonaHoraria: 'America/Guayaquil',
  // moneda: la de los importes del panel (sin ella, pesos colombianos sin decimales).
  moneda: { codigo: 'USD', decimales: 2, locale: 'es-EC' },
  menu: {
    ocultar: ['/panel/promociones', '/panel/inventario', '/panel/seguimiento', '/panel/pagos', '/panel/campanas', '/panel/documentos', '/panel/ejecutivo', '/panel/auditoria', '/panel/exportar', '/panel/etiquetas', '/panel/cuentas'],
    rotulos: {},
  },
  // avatares (core/configuracion/avatares-negocio.ts): iniciales en vez del dibujo generado y fotos del equipo
  // (retratos de Pexels, licencia libre) por correo. La foto que cada persona sube en «Mi cuenta» manda sobre esta.
  avatares: {
    estilo: 'iniciales',
    fotos: {
      'carlos@horizonte-obras.com': 'equipo/carlos.jpg',
      'admin@horizonte-obras.com': 'equipo/andrea.jpg',
      'ventas@horizonte-obras.com': 'equipo/lucia.jpg',
      'obra@horizonte-obras.com': 'equipo/julio.jpg',
    },
  },
};
