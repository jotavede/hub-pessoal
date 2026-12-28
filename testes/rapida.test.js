// node testes/rapida.test.js   ("agora" = segunda, 28/12/2026, 10:00)
require('../app/static/rapida.js');
const agora = new Date(2026, 11, 28, 10, 0);
const casos = [
  ['dentista sexta 14h', 'Dentista|2027-01-01T14:00|2027-01-01T15:00'],
  ['dentista na sexta às 14', 'Dentista|2027-01-01T14:00|2027-01-01T15:00'],
  ['reunião amanhã 9:30 às 11h', 'Reunião|2026-12-29T09:30|2026-12-29T11:00'],
  ['aula das 18h30 às 22h', 'Aula|2026-12-28T18:30|2026-12-28T22:00'],
  ['aula das 9 às 11 quarta', 'Aula|2026-12-30T09:00|2026-12-30T11:00'],
  ['prova de cálculo 15/01 19h', 'Prova de cálculo|2027-01-15T19:00|2027-01-15T20:00'],
  ['prova 31/12/2026', 'Prova|2026-12-31|2026-12-31'],
  ['aniversário da mãe dia 10', 'Aniversário da mãe|2027-01-10|2027-01-10'],
  ['viagem 10 de março', 'Viagem|2027-03-10|2027-03-10'],
  ['academia toda segunda 7h', 'Academia|2027-01-04T07:00|2027-01-04T08:00|WEEKLY'],
  ['academia todas as terças-feiras 7h', 'Academia|2026-12-29T07:00|2026-12-29T08:00|WEEKLY'],
  ['remédio todo dia 8h', 'Remédio|2026-12-29T08:00|2026-12-29T09:00|DAILY'],
  ['tirar o lixo em 20 min', 'Tirar o lixo|2026-12-28T10:20|2026-12-28T11:20'],
  ['ligar para o João daqui a 2 horas', 'Ligar para o João|2026-12-28T12:00|2026-12-28T13:00'],
  ['entrega em 3 dias', 'Entrega|2026-12-31|2026-12-31'],
  ['almoço meio-dia', 'Almoço|2026-12-28T12:00|2026-12-28T13:00'],
  ['café 9h', 'Café|2026-12-29T09:00|2026-12-29T10:00'],
  ['dentista 3h', 'Dentista|2026-12-28T15:00|2026-12-28T16:00'],
  ['voo 03:00 amanhã', 'Voo|2026-12-29T03:00|2026-12-29T04:00'],
  ['jantar às 8 da noite', 'Jantar|2026-12-28T20:00|2026-12-28T21:00'],
  ['reunião segunda 14h', 'Reunião|2026-12-28T14:00|2026-12-28T15:00'],
  ['reunião segunda que vem 14h', 'Reunião|2027-01-04T14:00|2027-01-04T15:00'],
  ['festa sábado 23h às 3h', 'Festa|2027-01-02T23:00|2027-01-03T03:00'],
  ['estudar amanhã 14h por 3h', 'Estudar|2026-12-29T14:00|2026-12-29T17:00'],
  ['cinema depois de amanhã', 'Cinema|2026-12-30|2026-12-30'],
  ['consulta terça 14:00', 'Consulta|2026-12-29T14:00|2026-12-29T15:00'],
  ['virada 31/12 meia-noite', 'Virada|2027-01-01T00:00|2027-01-01T01:00'],
  ['sexta 14h', '|2027-01-01T14:00|2027-01-01T15:00'],
  ['reunião das 2 às 4 da tarde amanhã', 'Reunião|2026-12-29T14:00|2026-12-29T16:00'],
  ['comprar 2 pães', 'tarefa Comprar 2 pães'],
  ['pedir segunda via do boleto', 'tarefa Pedir segunda via do boleto'],
  ['ler capítulo 3 de história', 'tarefa Ler capítulo 3 de história'],
  ['revisar as 3 telas', 'tarefa Revisar as 3 telas'],
  ['ligar para o banco', 'tarefa Ligar para o banco'],
  ['conta 31/02', 'tarefa Conta 31/02'],
  ['pagar conta de R$ 1500', 'tarefa Pagar conta de R$ 1500'],
  ['fazer a sexta parte', 'tarefa Fazer a sexta parte'],
];
let ruins = 0;
for (const [f, certo] of casos) {
  const r = entender(f, agora), veio = r.tipo === 'tarefa' ? 'tarefa ' + r.titulo : [r.titulo, r.inicio, r.fim, r.repete].filter((x, i) => i < 3 || x).join('|');
  if (veio !== certo) { ruins++; console.log(`X "${f}"\n   veio  ${veio}\n   certo ${certo}`); }
}
console.log(`${casos.length - ruins} de ${casos.length} certos`); process.exit(ruins ? 1 : 0);
