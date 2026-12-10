// Serviços AMBOS: o relatório do SCNES não traz essa marca; a lista dados/vm/servicos-ambos.json a devolve.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { marcarAmbos } from '../scripts/fonte-cnes.mjs';

const lista = (servicos) => {
  const arq = join(mkdtempSync(join(tmpdir(), 'ambos-')), 'servicos-ambos.json');
  writeFileSync(arq, JSON.stringify({ servicos }));
  return arq;
};

describe('marcarAmbos', () => {
  it('marca só a linha de terceiro com a mesma unidade, código e CNES (zeros à esquerda não importam)', () => {
    const linhas = [
      ['HAC', '145 - 001', 'LAB', 'BIOQ', 'SIM', '0026921'],
      ['HAC', '145 - 001', 'LAB', 'BIOQ', 'SIM', '9999999'],
      ['HAC', '145 - 001', 'LAB', 'BIOQ', 'NÃO', 'NAO INFORMADO'],
      ['HJK', '145 - 001', 'LAB', 'BIOQ', 'SIM', '0026921'],
    ];
    const avisos = [];
    expect(marcarAmbos(linhas, avisos, lista([{ unidade: 'HAC', codigo: '145 - 001', cnes: '26921' }]))).toBe(1);
    expect(linhas.map((l) => l[4])).toEqual(['AMBOS', 'SIM', 'NÃO', 'SIM']);
    expect(avisos).toEqual([]);
  });

  it('avisa quando o serviço da lista sumiu do relatório', () => {
    const avisos = [];
    expect(marcarAmbos([['HAC', '121 - 001', 'IMG', 'RX', 'SIM', '123']], avisos, lista([{ unidade: 'HAC', codigo: '145 - 001', cnes: '26921' }]))).toBe(0);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatch(/HAC 145 - 001/);
  });

  it('sem a lista, não muda nada', () => {
    const linhas = [['HAC', '145 - 001', 'LAB', 'BIOQ', 'SIM', '26921']];
    expect(marcarAmbos(linhas, [], join(tmpdir(), 'nao-existe-ambos.json'))).toBe(0);
    expect(linhas[0][4]).toBe('SIM');
  });
});
