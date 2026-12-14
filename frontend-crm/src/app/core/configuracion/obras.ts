/**
 * Obras en curso que enseña «Avance de obra».
 *
 * Un solo lugar para las direcciones del cronograma (OpenProject) y de la bitácora diaria: al cambiar de servidor o
 * sumar una obra se edita este archivo y nada más.
 */
export interface ObraEnCurso {
  /** Identificador de la obra en la bitácora (`/api/obras/:id/tablero`). */
  idBitacora: number;
  nombre: string;
  cliente: string;
  /** Diagrama de Gantt de la obra en OpenProject. */
  cronogramaUrl: string;
  /** Bitácora diaria y resumen semanal. */
  bitacoraUrl: string;
}

/** Ruta del tablero de la bitácora por el mismo origen del panel (nginx la reenvía a la bitácora). */
export const BITACORA_API = '/obra-api/';

export const OBRAS_EN_CURSO: readonly ObraEnCurso[] = [
  {
    idBitacora: 1,
    nombre: 'Casa Los Pinos – 2 pisos',
    cliente: 'Familia Rivera',
    cronogramaUrl: 'http://localhost:8102/projects/casa-los-pinos-2-pisos/gantt',
    bitacoraUrl: 'http://localhost:3102',
  },
];
