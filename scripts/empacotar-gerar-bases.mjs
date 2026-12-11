// Empacota scripts/gerar-bases.mjs (com pdf.js, fflate e o motor) em um arquivo só, que roda com
// qualquer Node 22+ sem o repositório nem node_modules.
//   node scripts/empacotar-gerar-bases.mjs [destino.mjs]     (padrão: dist-ferramentas/gerar-bases.mjs)
import { build } from 'rolldown';
import { resolve } from 'node:path';

const destino = resolve(process.argv[2] || 'dist-ferramentas/gerar-bases.mjs');
await build({
  input: 'scripts/gerar-bases.mjs',
  platform: 'node',
  logLevel: 'warn',
  output: {
    file: destino,
    format: 'esm',
    codeSplitting: false,
    minify: true,
    banner: '// GERAR BASES - Fatura Fhemig Online. Gerado por scripts/empacotar-gerar-bases.mjs; não edite.',
  },
});
console.log(`Empacotado em ${destino}`);
