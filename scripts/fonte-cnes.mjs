// Base geral a partir dos relatórios do SCNES que o faturamento envia numa pasta
// (ex.: "CNES PARA FATURA FHEMIG_04122026"), colocada em dados/vm/geral/:
//
//   HABILITACOES_UNIDADES_CMPaaaamm_*.pdf        "Relatório de Estabelecimentos por Habilitação" (todas as unidades)
//   SERVICO CLASSIFICACAO_*.xlsx                  extrato de serviço/classificação (todas as unidades)
//   <qualquer subpasta>/<SIGLA>_PROF_*.pdf        "Profissionais por CBO", um PDF por unidade
//
// A unidade sai sempre do CNES impresso no relatório (não do nome do arquivo), comparado
// com o catálogo (src/engine/checa/config/unidades.json). O nome do PDF de profissionais
// só é conferido: se indicar outra sigla, o build para.
//
// Devolve o mesmo formato de lerBaseGeral (scripts/base-geral.mjs): os motores não mudam.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COLUNAS, NOME_TABELA } from './base-geral.mjs';
import { UNIDADES } from '../src/engine/unidades.js';

const AMBOS = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dados', 'vm', 'servicos-ambos.json');
const ignorado = (n) => n.startsWith('~$') || n.startsWith('.');
const chaveNome = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const semZeros = (v) => String(v ?? '').replace(/\D/g, '').replace(/^0+/, '');
const texto = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** Arquivos da pasta, recursivo. */
function arquivos(pasta) {
  const lista = [];
  for (const nome of readdirSync(pasta).sort()) {
    if (ignorado(nome)) continue;
    const p = join(pasta, nome);
    if (statSync(p).isDirectory()) lista.push(...arquivos(p));
    else lista.push(p);
  }
  return lista;
}

/** A pasta tem os relatórios do SCNES (PDF), e não a planilha antiga da base geral? */
export function ehFonteCnes(pasta) {
  return arquivos(pasta).some((p) => /\.pdf$/i.test(p));
}

let pdfjs = null;
/** Linhas de texto de cada página: [{ y, itens: [{ x, s }] }], de cima para baixo. */
async function linhasDoPdf(caminho) {
  pdfjs ??= await import('pdfjs-dist/legacy/build/pdf.mjs');
  const tarefa = pdfjs.getDocument({ data: new Uint8Array(readFileSync(caminho)), isEvalSupported: false, disableFontFace: true, verbosity: 0 });
  let doc;
  try {
    doc = await tarefa.promise;
  } catch (e) {
    throw new Error(`${basename(caminho)}: não é um PDF legível (${e.message}). Baixe o relatório de novo no SCNES.`);
  }
  const paginas = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    const linhas = [];
    for (const it of items) {
      if (!it.str.trim()) continue;
      const y = it.transform[5];
      let linha = linhas.find((l) => Math.abs(l.y - y) <= 2);
      if (!linha) linhas.push((linha = { y, itens: [] }));
      linha.itens.push({ x: it.transform[4], s: it.str.trim() });
    }
    for (const l of linhas) l.itens.sort((a, b) => a.x - b.x);
    paginas.push(linhas.sort((a, b) => b.y - a.y));
  }
  await tarefa.destroy();
  return paginas;
}

/** Texto dos itens com x em [de, ate). */
const coluna = (itens, de, ate) => itens.filter((i) => i.x >= de && i.x < ate).map((i) => i.s).join(' ').trim();
const competenciaDoPdf = (paginas) => {
  for (const l of paginas[0] || []) for (const i of l.itens) {
    const m = /^Compet[êe]ncia:\s*(\d{2}\/\d{4})/i.exec(i.s);
    if (m) return m[1];
  }
  return '';
};

/**
 * O relatório do SCNES não diz quando o serviço é próprio E de terceiro (o antigo AMBOS, que as regras
 * contam como serviço próprio). dados/vm/servicos-ambos.json lista esses casos: a linha com a mesma
 * unidade, código e CNES do terceiro volta a ter TERCEIRO = AMBOS.
 * Linhas de serviço: [UNIDADE, CODIGO, SERVICO, CLASSIFICACAO, TERCEIRO, CNES].
 */
export function marcarAmbos(linhas, avisos, arquivo = AMBOS) {
  if (!existsSync(arquivo)) return 0;
  const { servicos = [] } = JSON.parse(readFileSync(arquivo, 'utf8'));
  let marcadas = 0;
  for (const s of servicos) {
    const alvo = linhas.filter((l) => l[0] === s.unidade && l[1] === s.codigo && l[4] === 'SIM' && semZeros(l[5]) === semZeros(s.cnes));
    if (!alvo.length) {
      avisos.push(`servicos-ambos.json: ${s.unidade} ${s.codigo} (CNES ${s.cnes}) não está mais no relatório de serviço/classificação; confira com o faturamento e tire da lista.`);
      continue;
    }
    for (const l of alvo) l[4] = 'AMBOS';
    marcadas += alvo.length;
  }
  if (servicos.length) console.log(`Serviços AMBOS (servicos-ambos.json): ${servicos.length} na lista, ${marcadas} linha(s) marcada(s).`);
  return marcadas;
}

/**
 * Lê a pasta. siglas: siglas válidas. ambos: caminho do servicos-ambos.json; filtro: quais arquivos considerar. Devolve { tabelas, cbosAssistenciais: null, porUnidade, temCarga, avisos, descricao }.
 */
export async function lerFonteCnes(pasta, siglas, { ambos = AMBOS, filtro = () => true } = {}) {
  const avisos = [];
  const erros = [];
  const validas = new Set(siglas);
  const porCnes = new Map(UNIDADES.filter((u) => u.cnes && validas.has(u.sigla)).map((u) => [semZeros(u.cnes), u.sigla]));
  const siglaDoCnes = (cnes, onde) => {
    const s = porCnes.get(semZeros(cnes));
    if (!s) avisos.push(`${onde}: CNES ${cnes} não está no catálogo de unidades; ignorado.`);
    return s || null;
  };

  const todos = arquivos(pasta).filter(filtro);
  const rel = (p) => relative(pasta, p).replace(/\\/g, '/');
  const habs = todos.filter((p) => /\.pdf$/i.test(p) && /HABILITA/.test(chaveNome(basename(p))));
  const profs = todos.filter((p) => /\.pdf$/i.test(p) && /\bPROF/.test(chaveNome(basename(p))));
  const servs = todos.filter((p) => /\.(xlsx|xlsm)$/i.test(p) && /SERVICO/.test(chaveNome(basename(p))));
  for (const p of todos) if (![...habs, ...profs, ...servs].includes(p)) avisos.push(`${rel(p)}: arquivo não reconhecido (habilitações, serviço/classificação ou profissionais); ignorado.`);
  if (habs.length > 1) erros.push(`há ${habs.length} PDFs de habilitações (${habs.map(rel).join(', ')}). Deixe só o atual.`);
  if (servs.length > 1) erros.push(`há ${servs.length} planilhas de serviço/classificação (${servs.map(rel).join(', ')}). Deixe só a atual.`);

  const tabelas = {};
  const porUnidade = {};
  const fontes = [];
  const guardar = (tabela, linhas) => {
    if (!linhas.length) return;
    tabelas[tabela] = { colunas: COLUNAS[tabela], linhas };
    porUnidade[tabela] = {};
    for (const l of linhas) porUnidade[tabela][l[0]] = (porUnidade[tabela][l[0]] || 0) + 1;
  };

  // ---- Habilitações (PDF do SCNES, todas as unidades).
  if (habs.length === 1) {
    const paginas = await linhasDoPdf(habs[0]);
    const linhas = [];
    let sigla;
    let estranhas = 0;
    for (const pagina of paginas) {
      for (const { itens } of pagina) {
        const primeiro = itens[0];
        const est = /^(\d{7}) - (.+)$/.exec(primeiro.s);
        if (est && primeiro.x < 45 && itens.length === 1) {
          sigla = siglaDoCnes(est[1], rel(habs[0]));
          continue;
        }
        const hab = /^(\d{4}) - (.*)$/.exec(primeiro.s);
        if (hab && primeiro.x >= 45 && primeiro.x < 60) {
          if (!sigla) continue;
          const ini = coluna(itens, 290, 355);
          const fim = coluna(itens, 355, 410);
          if (!/^\d{2}\/\d{4}$/.test(ini) || !/^\d{2}\/\d{4}$/.test(fim)) {
            estranhas += 1;
            continue;
          }
          const desc = texto(coluna(itens, 0, 250).replace(/^\d{4} - /, ''));
          linhas.push([sigla, `${hab[1]} - ${desc}`, desc, coluna(itens, 250, 290), ini, fim, coluna(itens, 410, 525)]);
        }
      }
    }
    if (estranhas) erros.push(`${rel(habs[0])}: ${estranhas} linha(s) de habilitação sem competência inicial/final no lugar esperado. O layout do relatório mudou?`);
    if (!linhas.length) erros.push(`${rel(habs[0])}: nenhuma habilitação lida. O layout do relatório mudou?`);
    guardar('habilitacao', linhas);
    fontes.push(`${basename(habs[0])} (${competenciaDoPdf(paginas) || 'competência não informada'})`);
  } else if (!habs.length) avisos.push('sem o PDF de habilitações: a tabela Habilitações fica fora da base geral.');

  // ---- Serviço/Classificação (planilha; a coluna "Característica" traz PROPRIO ou o CNES do terceiro).
  if (servs.length === 1) {
    const { lerPlanilha } = await import('../src/engine/comum/planilha.js');
    const { abas } = await lerPlanilha(new Uint8Array(readFileSync(servs[0])), basename(servs[0]));
    const aba = abas[0];
    const cab = (aba.linhas[0] || []).map((v) => chaveNome(String(v ?? '')).replace(/ /g, ''));
    const ind = (nomes) => cab.findIndex((c) => nomes.includes(c));
    const iCnes = ind(['CNES']);
    const iServ = ind(['SERVICO']);
    const iClass = ind(['CLASSIFICACAO']);
    const iCarac = ind(['CARACTERISTICA']);
    if ([iCnes, iServ, iClass, iCarac].some((i) => i < 0)) {
      erros.push(`${rel(servs[0])}: faltam colunas (precisa de CNES, SERVIÇO, CLASSIFICAÇÃO e Característica).`);
    } else {
      const linhas = [];
      let descartadas = 0;
      for (const l of aba.linhas.slice(1)) {
        if (l.every((x) => x === null || String(x).trim() === '')) continue;
        const serv = /^(\d{1,3})\s+(.*)$/.exec(texto(l[iServ]));
        const clas = /^(\d{1,3})\s+(.*)$/.exec(texto(l[iClass]));
        if (!serv || !clas) {
          descartadas += 1;
          continue;
        }
        const sigla = siglaDoCnes(l[iCnes], rel(servs[0]));
        if (!sigla) continue;
        const carac = texto(l[iCarac]);
        const terceiro = /^\d+$/.test(carac.replace(/\D/g, '')) && /\d/.test(carac);
        linhas.push([sigla, `${serv[1].padStart(3, '0')} - ${clas[1].padStart(3, '0')}`, serv[2], clas[2],
          terceiro ? 'SIM' : 'NÃO', terceiro ? carac.replace(/\D/g, '') : 'NAO INFORMADO']);
      }
      if (descartadas) avisos.push(`${rel(servs[0])}: ${descartadas} linha(s) sem código de serviço/classificação; descartada(s).`);
      marcarAmbos(linhas, avisos, ambos);
      guardar('servico', linhas);
      fontes.push(basename(servs[0]));
    }
  } else if (!servs.length) avisos.push('sem a planilha de serviço/classificação: a tabela Serviço/Classificação fica fora da base geral.');

  // ---- Profissionais (um PDF "Profissionais por CBO" por unidade).
  const linhasProf = [];
  const vistas = new Map();
  let competenciaProf = '';
  for (const p of profs) {
    const paginas = await linhasDoPdf(p);
    competenciaProf ||= competenciaDoPdf(paginas);
    let sigla = null;
    for (const { itens } of paginas[0] || []) {
      const m = /^(\d{7}) - \d{7} - /.exec(itens[0].s);
      if (m) {
        sigla = siglaDoCnes(m[1], rel(p));
        break;
      }
    }
    if (!sigla) {
      erros.push(`${rel(p)}: CNES da unidade não encontrado no cabeçalho do relatório.`);
      continue;
    }
    const tokens = new Set(chaveNome(basename(p)).split(' '));
    const outra = siglas.find((s) => s !== sigla && tokens.has(s));
    if (outra && !tokens.has(sigla)) {
      erros.push(`${rel(p)}: o nome indica ${outra}, mas o relatório é de ${sigla}.`);
      continue;
    }
    if (vistas.has(sigla)) {
      erros.push(`${sigla}: dois PDFs de profissionais (${vistas.get(sigla)} e ${rel(p)}). Deixe só o atual.`);
      continue;
    }
    vistas.set(sigla, rel(p));
    let cbo = null;
    let desc = '';
    let n = 0;
    let estranhas = 0;
    for (const pagina of paginas) {
      for (const { itens } of pagina) {
        const primeiro = itens[0];
        const mCbo = /^([0-9A-Z]{6})-(.*)$/.exec(primeiro.s);
        if (mCbo && primeiro.x < 37 && itens.length === 1) {
          [, cbo, desc] = mCbo;
          desc = texto(desc);
          continue;
        }
        if (primeiro.x < 37 || primeiro.x > 45) continue; // cabeçalho e rodapé do relatório
        const cpf = coluna(itens, 255, 330).replace(/\D/g, '');
        const cns = coluna(itens, 330, 415).replace(/\D/g, '');
        const horas = [coluna(itens, 415, 450), coluna(itens, 450, 488), coluna(itens, 488, 525), coluna(itens, 525, 600)];
        if (!cbo || cns.length !== 15 || horas.some((h) => !/^\d+$/.test(h))) {
          estranhas += 1;
          continue;
        }
        const [amb, hosp, outros, total] = horas.map(Number);
        if (amb + hosp + outros !== total) estranhas += 1;
        linhasProf.push([sigla, texto(coluna(itens, 0, 255)), cpf.length === 11 ? cpf : '', cns, cbo, desc, '', outros, amb, hosp]);
        n += 1;
      }
    }
    if (estranhas) erros.push(`${rel(p)}: ${estranhas} linha(s) fora do layout esperado (nome, CPF, CNS e as quatro cargas horárias).`);
    if (!n) erros.push(`${rel(p)}: nenhum profissional lido.`);
  }
  guardar('profissionais', linhasProf);
  if (linhasProf.length) fontes.push(`Profissionais por CBO de ${vistas.size} unidades (${competenciaProf || 'competência não informada'})`);

  // Unidades sem uma das três tabelas: avisa para não passar despercebido.
  for (const [tabela, contagem] of Object.entries(porUnidade)) {
    const outras = new Set(Object.values(porUnidade).flatMap((c) => Object.keys(c)));
    const sem = [...outras].filter((s) => !contagem[s]).sort();
    if (sem.length) avisos.push(`${NOME_TABELA[tabela]}: sem linhas de ${sem.join(', ')}.`);
  }
  if (erros.length) throw new Error(erros.join('\n  '));
  return { tabelas, cbosAssistenciais: null, porUnidade, temCarga: Boolean(tabelas.profissionais), avisos, descricao: fontes.join('; ') };
}
