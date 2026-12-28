// node testes/icones.test.js   confere se todo ícone usado existe no pacote
const fs = require('fs'), p = __dirname + '/../app/static/';
const tem = new Set([...fs.readFileSync(p + 'icones.svg', 'utf8').matchAll(/symbol id="([^"]+)"/g)].map(m => m[1]));
const js = fs.readFileSync(p + 'app.js', 'utf8'), usa = new Set([
  ...[...fs.readFileSync(p + 'index.html', 'utf8').matchAll(/icones\.svg#([\w-]+)/g)].map(m => m[1]),
  ...[...js.matchAll(/icone\('([\w-]+)'\)/g)].map(m => m[1]), 'clock', 'calendar',
  ...[...js.match(/const ASSUNTOS = \[([\s\S]*?)\n\]/)[1].matchAll(/\['([\w-]+)', '/g)].map(m => m[1])]);
const falta = [...usa].filter(n => !tem.has(n));
console.log(`${tem.size} no pacote, ${usa.size} em uso, faltando: ${falta.join(', ') || 'nenhum'}`); 
const bloco = js.slice(js.indexOf('const ASSUNTOS'), js.indexOf('async function api('));
const assunto = new Function(bloco + 'return assunto;')();
const casos = { 'Dentista': 'heart', 'Aula de estrutura de dados': 'university', 'Pagar o boleto do cartão': 'money', 'Comprar ração': 'shopping-cart', 'Ligar para o banco': 'phone', 'Reunião com o orientador': 'university', 'Aniversário da Ana': 'cake', 'Prova de cálculo': 'notebook', 'Declaração obrigatória': undefined, 'Recurso da testemunha': undefined, 'Casamento do Léo': 'party-popper', 'Voo para São Paulo': 'suitcase', 'Dar banho no cachorro': 'dog', 'Entregar relatório': 'briefcase' };
let ruins = 0; for (const [t, c] of Object.entries(casos)) if (assunto(t) !== c) { ruins++; console.log(`X "${t}": veio ${assunto(t)}, certo ${c}`); }
console.log(`${Object.keys(casos).length - ruins} assuntos certos de ${Object.keys(casos).length}`);
process.exit(falta.length || ruins ? 1 : 0);
