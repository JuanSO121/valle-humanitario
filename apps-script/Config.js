/**
 * Config.gs
 * -----------------------------------------------------------------------
 * Única fuente de verdad para nombres de hojas, reglas de clasificación y
 * constantes del dominio. Si alguien renombra una hoja o una regla
 * cambia, este es el único archivo que debería tocarse.
 * -----------------------------------------------------------------------
 */

var CONFIG = {
  SHEETS: {
    // Los despachos (todos, viejos y nuevos, en una sola hoja), los contratos y
    // la plantilla «Qué hace falta».
    DESPACHOS: 'DESPACHOS',
    // Reglas de clasificación, en el mismo libro que DESPACHOS.
    DESTINOS: 'DESTINOS',
    FAMILIAS: 'FAMILIAS',
    CONTRATACION: 'CONTRATACION',
    FALTANTES: 'QUE_HACE_FALTA',
    TOTALES: 'TOTALES',
    ESTIMADO: 'ESTIMADO_ANTERIOR',
    MEZCLA: 'MEZCLA_ANTERIOR',
    // Registro de cada carga hecha desde /admin (hoja oculta; se crea sola).
    CARGAS: 'CARGAS',
    // Cómo estaba cada fila antes de ser reemplazada desde /admin (hoja oculta; se crea sola).
    REEMPLAZOS: 'REEMPLAZOS',
    REEMPLAZOS_CONTRATOS: 'REEMPLAZOS_CONTRATOS',
  },

  // Los días del 11 al 24 de agosto vienen del Excel anterior solo con fecha y
  // destino. Mientras se completan sus pesos reales, el tablero muestra la cifra
  // ESTIMADA por día que ese Excel calculó (hoja ESTIMADO_ANTERIOR), marcada como
  // estimada. A medida que un despacho recibe su peso real, la parte estimada se
  // cambia por el peso real. Poner en false para no mostrar nada estimado.
  MOSTRAR_ESTIMADO_PROVISIONAL: true,

  // Cuántos productos se listan por categoría en «Ayuda distribuida por categorías»;
  // el resto se suma en «otros productos».
  PRODUCTOS_POR_CATEGORIA: 10,

  // Libro de despachos. El id se configura en la propiedad del script
  // LIBRO_OFICIAL_ID (ver Sheetservice.js): es el libro que se sube a
  // Google Drive. No hay id por defecto a propósito: un id escrito acá
  // apuntaría a un libro que ya no es el vigente.

  // Las 7 categorías del tablero, en el orden en que se muestran. La hoja
  // FAMILIAS asigna cada familia a una de estas, o a «Fuera de categoría»
  // (juguetería, kits escolares, otros: cuentan en el total pero no en las
  // 7). Una familia que no esté en FAMILIAS queda «sin categoría» y se avisa.
  CATEGORIAS: [
    'Alimentos',
    'Protección y seguridad',
    'Kit de aseo',
    'Descanso y abrigo',
    'Mascotas',
    'Ropa y calzado',
    'Menaje y utensilios',
  ],
  FUERA_DE_CATEGORIA: 'Fuera de categoría',

  // Desglose informativo de «Otras ayudas». Cada destino de tipo OTRA puede
  // indicar en DESTINOS el grupo y el municipio donde está su receptor.
  // Estos campos no mueven las ayudas al total de entregas municipales.
  GRUPOS_OTRAS: [
    'Fundaciones y organizaciones',
    'Hogares y beneficencia',
    'Gobierno y entidades públicas',
    'Socorro y fuerza pública',
    'Educación',
    'Eventos y medios',
    'Otro departamento',
    'Sin identificar',
  ],
  SIN_GRUPO: 'Sin grupo',
  SIN_UBICACION: 'Sin ubicar',

  CACHE: {
    // CacheService tiene un tope duro de 6h (21600s) por entrada.
    TTL_SECONDS: 21600,
    NAMESPACE: 'tablero_v2',
  },
};
