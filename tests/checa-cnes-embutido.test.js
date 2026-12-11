// ChecaProfissionais com o CNES embutido (tabela de profissionais da base geral): o operador envia
// só o Tasy. A massa sintética do CNES vira uma base geral e o resultado tem de ser o mesmo do
// envio da planilha (a não ser pelo número da linha de origem, que passa a ser o da tabela).
import { describe, expect, it } from 'vitest';
import { processarChecaProfissionais } from '../src/engine/checa/processar.js';
import { cnesDaBaseGeral } from '../src/engine/checa/leitura.js';
import { lerPlanilha } from '../src/engine/comum/planilha.js';
import unidadesCfg from '../src/engine/checa/config/unidades.json' with { type: 'json' };
import { bytes } from './apoio.mjs';

const C = 'teste ChecaProfissionais';
const arq = (nome, origem) => ({ nome, bytes: bytes(C, nome), origem });
const comum = { tasy: arq('Tasy Profissionais HIJPII (TESTE).xlsx'), adc: arq('Profissionais ADC (TESTE).xlsx', 'LOCAL'), cbo: arq('CBO_assistencial (TESTE).xlsx', 'LOCAL'), unidade: 'HIJPII' };

/** Base geral fictícia com as linhas da planilha sintética do CNES, atribuídas à unidade `sigla`. */
async function baseGeralDoCnesSintetico(sigla) {
  const { abas } = await lerPlanilha(bytes(C, 'CNES Profissionais HIJPII (TESTE).xlsx'), 'cnes.xlsx');
  const linhas = abas[0].linhas;
  const iCab = linhas.findIndex((l) => (l || []).some((v) => String(v ?? '').trim().toUpperCase() === 'CPF'));
  const cab = linhas[iCab].map((v) => String(v ?? '').trim().toUpperCase());
  const col = (nome) => cab.indexOf(nome);
  const dados = linhas.slice(iCab + 1).filter((l) => (l || []).some((v) => String(v ?? '').trim()));
  return {
    tabelas: {
      profissionais: {
        colunas: ['UNIDADE', 'NOME', 'CPF', 'CNS', 'CBO', 'DESCRICAO CBO'],
        linhas: dados.map((l) => [sigla, l[col('NOME')], l[col('CPF')], l[col('CNS')], l[col('CBO')], col('DESCRICAO CBO') >= 0 ? l[col('DESCRICAO CBO')] : '']),
      },
    },
  };
}

const semLinhas = (res) => ({
  alertas: res.alertas.map((a) => [a.codigo, a.nome, a.cpf, a.cns, a.cbo, a.mensagem, a.valor_tasy, a.valor_cnes, a.linhas_tasy, a.linhas_cnes.length]),
  matriz: res.matriz.map(({ 'Linhas CNES': l, ...resto }) => ({ ...resto, qtdLinhasCnes: (l || []).length })),
  indicadores: res.indicadores,
});

describe('ChecaProfissionais com CNES embutido', () => {
  it('dá o mesmo resultado do envio da planilha do CNES', async () => {
    const { res: enviado } = await processarChecaProfissionais({ ...comum, cnes: arq('CNES Profissionais HIJPII (TESTE).xlsx') });
    const cnes = await cnesDaBaseGeral(await baseGeralDoCnesSintetico('HIJPII'), 'HIJPII', unidadesCfg.unidades);
    const { res: embutido } = await processarChecaProfissionais({ ...comum, cnes });
    expect(embutido.cnes.embutida).toBe(true);
    expect(embutido.cnes.linhas.length).toBe(enviado.cnes.linhas.length);
    expect(semLinhas(embutido)).toEqual(semLinhas(enviado));
  });

  it('Tasy de outra unidade interrompe com E002', async () => {
    const cnes = await cnesDaBaseGeral(await baseGeralDoCnesSintetico('HAC'), 'HAC', unidadesCfg.unidades);
    await expect(processarChecaProfissionais({ ...comum, cnes, unidade: 'HAC' }))
      .rejects.toMatchObject({ codigo: 'E002', message: expect.stringContaining('O relatório do Tasy é de HIJPII') });
  });

  it('unidade sem CNES na base geral: erro claro', async () => {
    await expect(cnesDaBaseGeral(await baseGeralDoCnesSintetico('HIJPII'), 'HAC', unidadesCfg.unidades))
      .rejects.toThrow('Ainda não há o CNES de HAC no sistema');
    await expect(processarChecaProfissionais({ ...comum, cnes: null })).rejects.toThrow('Ainda não há o CNES de HIJPII no sistema');
  });
});
