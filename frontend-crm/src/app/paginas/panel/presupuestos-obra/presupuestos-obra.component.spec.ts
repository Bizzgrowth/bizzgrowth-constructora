import { dolares } from '../../../core/shared/utilidades/formato';
import { agruparPorCapitulo } from './presupuestos-obra.component';

const partida = (capitulo: string, subtotal: number) => ({
  codigo: 'X',
  descripcion: 'Partida',
  unidad: 'm2',
  capitulo,
  cantidad: 1,
  precioUnitario: subtotal,
  subtotal,
  servicioId: null,
});

describe('Presupuestos de obra', () => {
  it('agrupa las partidas por capítulo en el orden en que aparecen y suma cada uno', () => {
    const grupos = agruparPorCapitulo([partida('Demolición', 100), partida('Revestimientos', 250.5), partida('Demolición', 40)]);
    expect(grupos.map(g => g.nombre)).toEqual(['Demolición', 'Revestimientos']);
    expect(grupos[0].subtotal).toBe(140);
    expect(grupos[0].partidas.length).toBe(2);
  });

  it('pone en «Otros trabajos» las partidas sin capítulo', () => {
    expect(agruparPorCapitulo([partida('', 10)])[0].nombre).toBe('Otros trabajos');
  });

  it('muestra dólares con dos decimales', () => {
    const texto = dolares(1234.5);
    expect(texto).toContain('1.234,50');
    expect(texto).toMatch(/US\$|\$/);
  });
});
