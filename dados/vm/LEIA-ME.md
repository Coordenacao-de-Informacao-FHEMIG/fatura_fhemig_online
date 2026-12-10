# Planilhas reais das unidades (build da VM)

Coloque aqui as planilhas que a coordenação de faturamento enviar. O `npm run build:vm` lê estas pastas, monta `bases/manifest.json` e leva para o pacote `dist-vm/` só o que reconheceu.

```
dados/vm/
├── geral/                               BASE GERAL: todas as unidades (uma fonte só)
│   └── CNES PARA FATURA FHEMIG_ddmmaaaa/   pasta dos relatórios do SCNES enviada pelo faturamento
├── servicos-ambos.json                  serviços AMBOS que o relatório do SCNES não informa
├── bases/
│   ├── hospitalar/<SIGLA>/              planilhas por unidade (só o que a base geral não cobrir)
│   ├── ambulatorial/<SIGLA>/            idem
│   ├── checa/                           Profissionais Tasy ADC.xlsx e CBO_assistencial.xlsx
│   └── geral/                           GERADO pelo build a partir de dados/vm/geral (não edite)
│       └── base-geral.json
└── anteriores/                          versões substituídas (o build não lê)
```

## Base geral (`dados/vm/geral/`)

Desde 10/12/2026 a fonte é a **pasta de relatórios do SCNES** que o faturamento envia (ex.: `CNES PARA FATURA FHEMIG_04122026`). Copie a pasta inteira para `dados/vm/geral/`, sem renomear os arquivos de dentro:

| Arquivo | Conteúdo | Vira, para cada unidade |
| --- | --- | --- |
| `HABILITACOES_UNIDADES_CMPaaaamm_*.pdf` | Relatório de Estabelecimentos por Habilitação (todas as unidades) | Habilitações (Hospitalar e Ambulatorial) |
| `SERVICO CLASSIFICACAO_*.xlsx` | CNES, sigla, serviço, classificação e Característica (`PROPRIO` ou o CNES do terceiro) | Serviço e Classificação (Hospitalar e Ambulatorial) |
| `<subpasta>/<SIGLA>_PROF_*.pdf` | Profissionais por CBO, um PDF por unidade (nome, CPF, CNS, CBO e cargas Amb./Hosp./Outros) | Profissionais (Hospitalar e Ambulatorial) e Carga horária (Ambulatorial) |

Leitura (`scripts/fonte-cnes.mjs`):

- **Unidade:** sai do CNES impresso no relatório, comparado com o catálogo (`src/engine/checa/config/unidades.json`). O nome do PDF de profissionais só é conferido; se indicar outra sigla, o build para.
- **Serviço próprio ou terceiro:** `PROPRIO` vira Terceiro = NÃO; um número vira Terceiro = SIM, com esse CNES. A coluna `TERCEIRO` da planilha não é usada. O relatório não traz o antigo `AMBOS` (próprio e terceiro ao mesmo tempo, que as regras contam como próprio). Esses serviços ficam listados em `dados/vm/servicos-ambos.json` (unidade, código e CNES do terceiro; versionado, sem dados pessoais), e o build devolve a marca AMBOS a eles. Se um serviço da lista sumir do relatório, o build avisa: confira com o faturamento e atualize a lista.
- **Profissionais:** cada linha precisa ter CNS de 15 dígitos e as quatro cargas horárias, com Amb. + Hosp. + Outros = Total. Se alguma linha fugir do layout, o build para e diz quantas. O CPF entra na base porque o Hospitalar também aceita o profissional pelo CPF (como na planilha de Profissionais do 14.3). O relatório não traz o vínculo.
- **Habilitações:** a descrição vem cortada no próprio PDF; o código e as competências inicial e final, que são o que as regras usam, vêm inteiros.
- **CBO assistencial:** não faz parte desses relatórios; vem de `bases/checa/CBO_assistencial.xlsx`.

A planilha única antiga (`DADOS CNES-UNIDADES_ddmmaaaa.xlsx`, com as abas Serviço/Classificação, Habilitações, Profissionais e CBOs assistenciais) continua aceita: se `dados/vm/geral/` não tiver PDF, o build lê a planilha como antes (`scripts/base-geral.mjs`).

Na análise, o site pega só as linhas da unidade selecionada. Quando a base geral cobre uma unidade, ela vale no lugar das planilhas da pasta da unidade (o build avisa quais foram ignoradas).

- **Uma fonte só:** para atualizar, troque a pasta inteira e mova a anterior para `dados/vm/anteriores/`.

## Planilhas por unidade (`dados/vm/bases/`)

Só para o que a base geral não cobrir (uma unidade que não aparece nela, por exemplo).


- **Pasta da unidade:** a sigla do catálogo (`src/engine/checa/config/unidades.json`): HJXXIII, HIJPII, HAC, MOV, IRS, HJK, CHPB, CSSFA, HRJP, CSSI, HCM, HEM, CSPD, HRAD, CSSFE, HRBJA.
- **Tipo da planilha:** sai do nome do arquivo. Ele precisa conter `Serviço`, `Habilitação`, `Profissionais` ou `Carga` (no Checa, `ADC` ou `CBO`). Acento e maiúsculas não importam.
- **Sigla no nome:** recomendada (`Habilitações HJXXIII.xlsx`). Se o nome tiver a sigla de outra unidade, o build para.
- **Uma planilha de cada tipo por pasta.** Para atualizar, substitua o arquivo; não deixe a versão antiga ao lado.
- **Formato:** `.xlsx` ou `.xlsm`, no mesmo formato usado pelos aplicativos antigos (Fatura Hospitalar 14.3, Fatura Ambulatorial 1.0 e ChecaProfissionais 2.0).
- **Unidade incompleta:** o build avisa o que falta e a ferramenta fica bloqueada para aquela unidade até a planilha chegar.

Para conferir sem gerar o pacote: `node scripts/preparar-dados.mjs vm`.

## Dados pessoais

A base geral (PDFs de profissionais), Profissionais, Carga horária e ADC têm nome, CPF e CNS de servidores. O `.gitignore` deixa esses arquivos fora do git (o repositório é público), e também qualquer `.csv`/`.xlsx` solto na raiz do projeto. Só Habilitação e Serviço/Classificação são versionadas. Receba e repasse esses arquivos apenas por canal interno do Estado.
