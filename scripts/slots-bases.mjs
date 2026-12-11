// Bases que cada ferramenta usa (slot) e como o build as reconhece. Compartilhado por
// scripts/preparar-vm.mjs (build do repositório) e scripts/gerar-bases.mjs (GERAR BASES).

// Ordem importa: o primeiro padrao que casar define o tipo
// ("Carga Horaria Profissionais HRBJA" e carga horaria, nao profissionais).
export const TIPOS = {
  hospitalar: [
    ['servico', /servi/, 'Serviço e Classificação'],
    ['habilitacao', /habilita/, 'Habilitações'],
    ['profissionais', /profissiona/, 'Profissionais'],
  ],
  ambulatorial: [
    ['carga_horaria', /carga/, 'Carga horária'],
    ['servico_classificacao', /servi/, 'Serviço/Classificação'],
    ['habilitacao', /habilita/, 'Habilitações'],
    ['profissionais', /profissiona/, 'Profissionais'],
  ],
  checa: [
    ['adc', /\badc\b/, 'Profissionais ADC'],
    ['cbo', /\bcbo\b/, 'CBO assistencial'],
  ],
};
/**
 * CNES do ChecaProfissionais: um por unidade, tirado da tabela de profissionais da base geral
 * (manifesto.checa.cnes[sigla]). O operador da unidade envia só o Tasy.
 */
export function cnesDoChecaNoManifesto(siglas, fonte, caminho = 'bases/geral/base-geral.json') {
  return Object.fromEntries([...siglas].sort().map((sigla) => [sigla, { nome: `Profissionais ${sigla} · ${fonte}`, caminho, unidade: sigla, tabela: 'profissionais' }]));
}
// Slot de cada ferramenta -> tabela da base geral que o preenche.
export const DA_BASE_GERAL = {
  hospitalar: { servico: 'servico', habilitacao: 'habilitacao', profissionais: 'profissionais' },
  ambulatorial: { servico_classificacao: 'servico', habilitacao: 'habilitacao', profissionais: 'profissionais', carga_horaria: 'profissionais' },
};
