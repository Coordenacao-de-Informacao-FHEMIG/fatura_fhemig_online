// GERAR BASES: monta as bases do site a partir de uma pasta única, sem precisar do repositório.
//
//   node gerar-bases.mjs <pasta raiz>
//
// <pasta raiz>/Bases/            todas as fontes, soltas (sem subpastas):
//     HABILITACOES_*.pdf                 habilitações (relatório do SCNES, todas as unidades)
//     SERVICO CLASSIFICACAO_*.xlsx       serviço/classificação (todas as unidades)
//     <SIGLA>_PROF_*.pdf                 profissionais por CBO, um por unidade
//     servicos-ambos.json                serviços próprios e de terceiro (AMBOS)
//     *ADC*.xlsx, CBO_assistencial.xlsx  bases do ChecaProfissionais
//     TabelaUnificada_AAAAMM*.zip        SIGTAP do DATASUS (opcional)
//     SIGTAP*.xlsx                       planilha SIGTAP (opcional)
// <pasta raiz>/Distribuição/dist-vm/      o site; recebe bases/ e sigtap/ novos
//
// Também grava Distribuição/dist-vm-AAAAMMDD.zip (para a TI) e Distribuição/RELATORIO DAS BASES.txt
// (só contagens e SHA-256, sem dado pessoal). Nada é alterado se alguma fonte tiver erro.
//
// Empacotado em um arquivo só (scripts/empacotar-gerar-bases.mjs) para rodar com qualquer Node 22+.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import * as pdfjsWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { gzipSync, unzipSync, zipSync } from 'fflate';
import { lerFonteCnes } from './fonte-cnes.mjs';
import { DA_BASE_GERAL, TIPOS, cnesDoChecaNoManifesto } from './slots-bases.mjs';
import { NOME_TABELA } from './base-geral.mjs';
import { UNIDADES } from '../src/engine/unidades.js';
import { lerPlanilha } from '../src/engine/comum/planilha.js';
import {
  fonteDatasus, compactar, fonteCompacta, competenciaDaFonte, lerPlanilhaSigtap, competenciaNoNome, serializar,
  montarSigtapHospitalarPlanilha,
} from '../src/engine/sigtap/sigtap.js';
import mapeamento from '../src/engine/ambulatorial/config/mapeamento_colunas.json' with { type: 'json' };

// pdf.js em Node sem arquivo de worker separado (o worker roda na mesma thread).
globalThis.pdfjsWorker = pdfjsWorker;
// O pdf.js avisa que não há canvas para desenhar páginas; aqui só se lê o texto.
for (const metodo of ['log', 'warn']) {
  const original = console[metodo].bind(console);
  console[metodo] = (...args) => (/^Warning: Cannot (load "@napi-rs\/canvas"|polyfill)/.test(String(args[0])) ? undefined : original(...args));
}

const SIGLAS = UNIDADES.map((u) => u.sigla).filter((s) => s !== 'ADC');
const chave = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ehBaseCnes = (nome) => /\.pdf$/i.test(nome) || (/\.(xlsx|xlsm)$/i.test(nome) && /\bservico\b/.test(chave(nome)));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const agora = new Date();
const dataCurta = `${agora.getFullYear()}${String(agora.getMonth() + 1).padStart(2, '0')}${String(agora.getDate()).padStart(2, '0')}`;

class ErroFonte extends Error {}

/** Arquivos de uma pasta, recursivo, com caminho relativo. */
function listar(pasta, rel = '') {
  const lista = [];
  for (const nome of readdirSync(pasta).sort()) {
    const p = join(pasta, nome);
    const r = rel ? `${rel}/${nome}` : nome;
    if (statSync(p).isDirectory()) lista.push(...listar(p, r));
    else lista.push(r);
  }
  return lista;
}

/** Monta bases/ e sigtap/ em `saida` (pasta temporária). Devolve o resumo para o relatório. */
async function montar(pastaBases, saida) {
  const avisos = [];
  const nomes = readdirSync(pastaBases).filter((n) => !n.startsWith('~$') && !n.startsWith('.')).sort();
  const subpastas = nomes.filter((n) => statSync(join(pastaBases, n)).isDirectory());
  if (subpastas.length) avisos.push(`subpastas ignoradas (deixe as bases soltas em Bases): ${subpastas.join(', ')}`);
  const arquivos = nomes.filter((n) => !subpastas.includes(n));
  const usados = new Set();

  // ---- Base geral (relatórios do SCNES).
  const cnes = arquivos.filter(ehBaseCnes);
  if (!cnes.length) throw new ErroFonte('não achei os relatórios do SCNES (PDFs de habilitações e de profissionais e a planilha de serviço/classificação).');
  let geral;
  try {
    geral = await lerFonteCnes(pastaBases, SIGLAS, {
      ambos: join(pastaBases, 'servicos-ambos.json'),
      filtro: (p) => cnes.includes(basename(p)) && resolve(p, '..') === resolve(pastaBases),
    });
  } catch (e) {
    throw new ErroFonte(e.message);
  }
  cnes.forEach((n) => usados.add(n));
  if (arquivos.includes('servicos-ambos.json')) usados.add('servicos-ambos.json');
  else avisos.push('servicos-ambos.json não está em Bases: nenhum serviço fica marcado como AMBOS (próprio e terceiro).');
  avisos.push(...geral.avisos);
  for (const t of ['habilitacao', 'servico', 'profissionais']) if (!geral.tabelas[t]) throw new ErroFonte(`faltou a base de ${NOME_TABELA[t]}.`);

  const fonte = `relatórios do SCNES (${geral.descricao})`;
  mkdirSync(join(saida, 'bases', 'geral'), { recursive: true });
  writeFileSync(join(saida, 'bases', 'geral', 'base-geral.json'), JSON.stringify({ fonte, gerado_em: agora.toISOString(), tabelas: geral.tabelas }));

  const manifest = { modo: 'vm', gerado_em: agora.toISOString(), hospitalar: {}, ambulatorial: {}, checa: {} };
  for (const [ferramenta, slots] of Object.entries(DA_BASE_GERAL)) {
    for (const [slot, tabela] of Object.entries(slots)) {
      for (const sigla of Object.keys(geral.porUnidade[tabela] || {})) {
        manifest[ferramenta][sigla] ??= {};
        manifest[ferramenta][sigla][slot] = {
          nome: `${slot === 'carga_horaria' ? 'Carga horária' : NOME_TABELA[tabela]} ${sigla} · Bases de ${agora.toLocaleDateString('pt-BR')}`,
          caminho: 'bases/geral/base-geral.json', unidade: sigla, tabela,
        };
      }
    }
  }

  // ---- ChecaProfissionais (ADC e CBO assistencial, copiados como estão).
  mkdirSync(join(saida, 'bases', 'checa'), { recursive: true });
  for (const [id, re, descricao] of TIPOS.checa) {
    const achados = arquivos.filter((n) => /\.(xlsx|xlsm)$/i.test(n) && re.test(chave(n.replace(/\.\w+$/, ''))));
    if (achados.length > 1) throw new ErroFonte(`há ${achados.length} planilhas de ${descricao} (${achados.join(', ')}). Deixe só a atual.`);
    if (!achados.length) {
      avisos.push(`sem planilha de ${descricao}: o ChecaProfissionais fica bloqueado.`);
      continue;
    }
    cpSync(join(pastaBases, achados[0]), join(saida, 'bases', 'checa', achados[0]));
    manifest.checa[id] = { nome: achados[0], caminho: `bases/checa/${achados[0]}` };
    usados.add(achados[0]);
  }
  manifest.checa.cnes = cnesDoChecaNoManifesto(Object.keys(geral.porUnidade.profissionais), `Bases de ${agora.toLocaleDateString('pt-BR')}`);
  writeFileSync(join(saida, 'bases', 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  // ---- SIGTAP (opcional: sem fonte em Bases, o site continua com o SIGTAP que já tem).
  const indice = { bases: [] };
  const zips = arquivos.filter((n) => /^tabelaunificada.*\.zip$/i.test(n));
  const planilhas = arquivos.filter((n) => /\.(xlsx|xlsm)$/i.test(n) && /^sigtap/i.test(n));
  for (const nome of zips) {
    let txt;
    try {
      txt = new Map(Object.entries(unzipSync(new Uint8Array(readFileSync(join(pastaBases, nome)))))
        .filter(([n]) => /\.txt$/i.test(n)).map(([n, b]) => [basename(n).toLowerCase(), b]));
    } catch {
      throw new ErroFonte(`${nome}: não é um zip válido da Tabela Unificada do DATASUS.`);
    }
    const compacta = compactar(fonteDatasus(txt));
    const competencia = competenciaDaFonte(fonteCompacta(compacta));
    compacta.competencia = competencia;
    compacta.origem = `Tabela SIGTAP DATASUS (TXT) ${competencia.slice(4)}/${competencia.slice(0, 4)}`;
    const arquivo = `sigtap_${competencia}.dat`;
    if (indice.bases.some((b) => b.arquivo === arquivo)) throw new ErroFonte(`dois zips do DATASUS da competência ${competencia}. Deixe só um.`);
    mkdirSync(join(saida, 'sigtap'), { recursive: true });
    writeFileSync(join(saida, 'sigtap', arquivo), gzipSync(new TextEncoder().encode(JSON.stringify(compacta)), { level: 9 }));
    indice.bases.push({ arquivo, tipo: 'txt', competencia, rotulo: compacta.origem, usos: ['hospitalar', 'ambulatorial'] });
    usados.add(nome);
  }
  for (const nome of planilhas) {
    const planilha = await lerPlanilha(readFileSync(join(pastaBases, nome)), nome);
    const base = lerPlanilhaSigtap(planilha.abas, mapeamento.sigtap, nome);
    base.competencia = competenciaNoNome(nome);
    if (!base.competencia) throw new ErroFonte(`${nome}: o nome precisa ter a competência (ex.: SIGTAP102026.xlsx).`);
    base.caminho = nome;
    const hosp = montarSigtapHospitalarPlanilha(planilha, nome);
    const rotulo = `Planilha ${nome}`;
    const arquivo = `sigtap_${base.competencia}_planilha.dat`;
    if (indice.bases.some((b) => b.arquivo === arquivo)) throw new ErroFonte(`duas planilhas SIGTAP da competência ${base.competencia}. Deixe só uma.`);
    const json = { formato: 'sigtap-planilha-1', competencia: base.competencia, origem: rotulo, amb: serializar(base), hosp: serializar(hosp) };
    mkdirSync(join(saida, 'sigtap'), { recursive: true });
    writeFileSync(join(saida, 'sigtap', arquivo), gzipSync(new TextEncoder().encode(JSON.stringify(json)), { level: 9 }));
    indice.bases.push({ arquivo, tipo: 'xlsx', competencia: base.competencia, rotulo, usos: ['hospitalar', 'ambulatorial'] });
    usados.add(nome);
  }
  if (indice.bases.length) {
    indice.bases.sort((a, b) => (a.competencia < b.competencia ? 1 : -1));
    writeFileSync(join(saida, 'sigtap', 'indice.json'), `${JSON.stringify(indice, null, 2)}\n`);
  } else avisos.push('sem fonte do SIGTAP em Bases (TabelaUnificada_*.zip ou SIGTAP*.xlsx): o site continua com o SIGTAP que já tinha.');

  for (const n of arquivos) if (!usados.has(n)) avisos.push(`${n}: não reconhecido; ignorado.`);
  return { geral, manifest, indice, avisos };
}

async function principal() {
  const raiz = resolve(process.argv[2] || '.');
  const pastaBases = join(raiz, 'Bases');
  const pastaDist = join(raiz, 'Distribuição');
  const dist = join(pastaDist, 'dist-vm');
  if (!existsSync(pastaBases)) throw new ErroFonte(`não achei a pasta Bases em ${raiz}.`);
  if (!existsSync(join(dist, 'index.html')) || !existsSync(join(dist, 'assets'))) {
    throw new ErroFonte(`não achei o site em ${dist} (precisa ter index.html e assets).`);
  }

  console.log('Lendo as bases...');
  const tmp = join(pastaDist, `.gerar-bases-${process.pid}`);
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  let r;
  try {
    r = await montar(pastaBases, tmp);
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    throw e;
  }

  // Troca só depois de tudo pronto: um erro acima não deixa o site pela metade.
  rmSync(join(dist, 'bases'), { recursive: true, force: true });
  renameSync(join(tmp, 'bases'), join(dist, 'bases'));
  if (r.indice.bases.length) {
    rmSync(join(dist, 'sigtap'), { recursive: true, force: true });
    renameSync(join(tmp, 'sigtap'), join(dist, 'sigtap'));
  }
  rmSync(tmp, { recursive: true, force: true });

  // Zip para a TI (só o do dia fica; os anteriores são o mesmo site com bases antigas).
  const arquivosDist = listar(dist);
  const conteudo = {};
  for (const f of arquivosDist) conteudo[f] = [new Uint8Array(readFileSync(join(dist, f))), { level: 6, mtime: agora }];
  const nomeZip = `dist-vm-${dataCurta}.zip`;
  for (const n of readdirSync(pastaDist)) if (/^dist-vm-\d{8}\.zip$/.test(n) && n !== nomeZip) rmSync(join(pastaDist, n));
  const zip = zipSync(conteudo);
  writeFileSync(join(pastaDist, nomeZip), zip);

  // Relatório (sem dado pessoal: só fontes, contagens e SHA-256).
  const linhas = [
    'GERAR BASES - Fatura Fhemig Online',
    `Gerado em: ${agora.toLocaleString('pt-BR')}`,
    '',
    'FONTES',
    `  ${r.geral.descricao}`,
    ...r.indice.bases.map((b) => `  SIGTAP ${b.competencia.slice(4)}/${b.competencia.slice(0, 4)}: ${b.rotulo}`),
    ...TIPOS.checa.filter(([id]) => r.manifest.checa[id]).map(([id]) => `  ChecaProfissionais: ${r.manifest.checa[id].nome}`),
    `  ChecaProfissionais: CNES embutido de ${Object.keys(r.manifest.checa.cnes).length} unidades (tabela de profissionais)`,
    '',
    'LINHAS POR UNIDADE',
  ];
  for (const [tabela, t] of Object.entries(r.geral.tabelas)) {
    const porUnidade = Object.entries(r.geral.porUnidade[tabela]).sort().map(([s, n]) => `${s} ${n}`).join(', ');
    linhas.push(`  ${NOME_TABELA[tabela]}: ${t.linhas.length} (${porUnidade})`);
  }
  linhas.push(`  Serviços AMBOS: ${r.geral.tabelas.servico.linhas.filter((l) => l[4] === 'AMBOS').length}`);
  const bloqueadas = SIGLAS.filter((s) => ['hospitalar', 'ambulatorial'].some((f) => TIPOS[f].some(([id]) => !r.manifest[f][s]?.[id])));
  linhas.push('', `UNIDADES SEM BASE COMPLETA (ferramenta indisponível): ${bloqueadas.join(', ') || 'nenhuma'}`);
  if (r.avisos.length) linhas.push('', 'AVISOS', ...r.avisos.map((a) => `  - ${a}`));
  linhas.push('', `PARA A TI: ${nomeZip} (substituir todo o conteúdo publicado, não copiar por cima)`, `  SHA-256 ${sha(zip)}`, '', 'SHA-256 DOS ARQUIVOS DE dist-vm');
  for (const f of arquivosDist) linhas.push(`  ${sha(readFileSync(join(dist, f)))}  ${f}`);
  writeFileSync(join(pastaDist, 'RELATORIO DAS BASES.txt'), `${linhas.join('\r\n')}\r\n`);

  console.log('');
  for (const l of linhas.slice(3, linhas.indexOf('PARA A TI: ' + nomeZip + ' (substituir todo o conteúdo publicado, não copiar por cima)') - 1)) console.log(l);
  console.log('');
  console.log(`Pronto. Bases gravadas em Distribuição\\dist-vm e pacote para a TI em Distribuição\\${nomeZip}.`);
  console.log('Detalhes em Distribuição\\RELATORIO DAS BASES.txt.');
}

principal().then(() => process.exit(0), (e) => {
  console.error('');
  console.error(`ERRO: ${e instanceof ErroFonte ? e.message : e.stack || e.message}`);
  console.error('Nada foi alterado no site. Corrija a pasta Bases e rode de novo.');
  process.exit(1);
});
