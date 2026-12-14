import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { GuardaPrecios } from '../src/motor/motor';

// En dólares hay partidas de $10, $14 o $15: un día o una hora con esa cifra no es una fuga; el precio con moneda, sí.
describe('GuardaPrecios con precios chicos (USD)', () => {
  const g = new GuardaPrecios();
  const P = [10, 14, 15, 1762, 150_000];
  it('no confunde fechas, horas ni medidas con precios', () => {
    for (const t of ['El martes 15 a las 10:00 a. m. queda apartada.', 'mide 10 m2', 'el 14 de diciembre']) assert.equal(g.filtrar(t, P, 0).filtrado, false, t);
  });
  it('sigue bloqueando el precio con moneda o grande', () => {
    for (const t of ['El porcelanato cuesta $15 por m².', 'Son 15 dólares el m².', 'Cuesta 1.762 en total', 'Cuesta 150.000']) assert.equal(g.filtrar(t, P, 0).filtrado, true, t);
  });
});
