const $ = id => document.getElementById(id);
const h = (tag, props = {}, ...filhos) => { const e = Object.assign(document.createElement(tag), props); e.append(...filhos); return e; };
const p2 = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const data = s => new Date(+s.slice(0, 4), s.slice(5, 7) - 1, +s.slice(8, 10));
const mais = (s, n) => { const d = data(s); d.setDate(d.getDate() + n); return iso(d); };
const fmt = o => { const f = new Intl.DateTimeFormat('pt-BR', o); return s => f.format(data(s)); };
const longa = fmt({ weekday: 'long', day: 'numeric', month: 'long' }), curta = fmt({ weekday: 'short', day: 'numeric', month: 'short' });
const maiuscula = s => s[0].toUpperCase() + s.slice(1);

let hoje = iso(new Date()), dia = hoje, mes = hoje.slice(0, 7), eventos = [], agendas = [], pedido = 0, editando = null, hashCodigo = '', perto = [], tarefas = [];

// ícones do pacote Pixelarticons (icones.svg); qualquer nome de lá funciona aqui
function icone(nome) {
  const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), u = document.createElementNS(ns, 'use');
  s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', 'icones.svg#' + nome); s.append(u); return s;
}
const rotular = (b, txt) => { (b.querySelector('span') || b).textContent = txt; };
// ícone pelo assunto, para reconhecer sem ler. Vale o primeiro que bater com o título
const ASSUNTOS = [
  ['cake', 'anivers[aá]rio|parab[eé]ns|\\bniver\\b'], ['test-tube', 'exame|vacina|laborat[oó]rio|sangue'],
  ['heart', 'dentista|m[eé]dic[oa]|consulta|terapia|psic[oó]log|psiquiatr|rem[eé]dio|fisioterapia|cardiolog|hospital|sa[uú]de'],
  ['notebook', '\\bprovas?\\b|\\btrabalhos?\\b|\\btcc\\b|estudar|estudo|exerc[ií]cio|semin[aá]rio|matr[ií]cula'], ['university', '\\baulas?\\b|faculdade|universidade|\\bfurb\\b|curso|professora?|orientador|escola|palestra'],
  ['phone', 'ligar|telefonar|telefone|liga[cç][aã]o'], ['money', 'pagar|boleto|conta de|fatura|cart[aã]o|banco|imposto|aluguel|sal[aá]rio|\\bpix\\b'], ['shopping-cart', 'comprar|mercado|feira|farm[aá]cia|padaria|compras'],
  ['mail', 'e-?mail|responder|carta|correio'], ['video', '\\bmeet\\b|zoom|\\bteams\\b|v[ií]deo|\\bcall\\b|online'],
  ['users', 'reuni[aã]o|encontro|entrevista|daily|alinhamento|fam[ií]lia|amigos'], ['truck', 'entrega\\b|mudan[cç]a|encomenda'],
  ['human-arms-up', 'academia|treino|corrida|futebol|v[oô]lei|nata[cç][aã]o|yoga|pilates|muscula[cç][aã]o|esporte|pedal'], ['dog', 'cachorro|gato|\\bpet\\b|veterin[aá]ri|ra[cç][aã]o|banho e tosa'],
  ['coffee', 'caf[eé]|almo[cç]o|jantar|lanche|restaurante|churrasco|pizza|cozinhar|comida'], ['suitcase', 'viagem|viajar|\\bvoo\\b|aeroporto|hotel|f[eé]rias|passagem'], ['car', 'carro|oficina|\\bdetran\\b|gasolina|dirigir|estacionamento'],
  ['party-popper', 'festa|show|balada|casamento|formatura|reveillon|ano novo|carnaval'], ['gift', 'natal|presente|p[aá]scoa'], ['clapperboard', 'cinema|filme|s[eé]rie|teatro'], ['gamepad', '\\bjogos?\\b|jogar|game'], ['music', 'm[uú]sica|viol[aã]o|ensaio|guitarra'],
  ['scissors', 'cabelo|cabeleireir|barbeir|barba|unha|sal[aã]o'], ['recycle', 'lixo'], ['home', 'casa|limpar|limpeza|lavar|roupa|lou[cç]a|arrumar|faxina'], ['code', 'c[oó]digo|programar|deploy|site|sistema|\\bbug\\b|projeto'], ['book-open', '\\bler\\b|leitura|livro|cap[ií]tulo'], ['briefcase', 'trabalhar|escrit[oó]rio|cliente|relat[oó]rio|plant[aã]o'],
].map(([n, p]) => [n, new RegExp(`(?<!\\p{L})(?:${p})`, 'iu')]);   // só no começo da palavra: "obrigatório" não é gato
const assunto = t => ASSUNTOS.find(([, p]) => p.test(t))?.[0];

async function api(caminho, metodo = 'GET', corpo) {
  let r;
  try {
    r = await fetch('/api/' + caminho, { method: metodo, headers: { 'X-Hub': '1', ...(corpo && { 'Content-Type': 'application/json' }) }, body: corpo && JSON.stringify(corpo) });
  } catch { throw new Error('Sem conexão com o site. Confira sua internet.'); }
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) mostrarPorta(true);
  if (!r.ok) throw new Error(d.erro || 'O site teve um problema. Tente de novo.');
  return d;
}
// trava o botão enquanto envia e mostra o erro no lugar certo
async function enviar(botao, ondeErro, fn) {
  ondeErro.textContent = ''; botao.disabled = true;
  try { await fn(); } catch (e) { ondeErro.textContent = e.message; ondeErro.scrollIntoView({ block: 'nearest' }); } finally { botao.disabled = false; }
}
let tempo;
function avisar(txt, fica, desfazer) {
  clearTimeout(tempo); const [t, b] = $('aviso').children; t.textContent = txt; $('aviso').hidden = !txt; b.hidden = !desfazer;
  b.onclick = async () => { b.hidden = true; try { await desfazer(); avisar('Recuperado.'); } catch (e) { avisar(e.message); } carregar(); };
  if (txt && !fica) tempo = setTimeout(() => avisar(''), desfazer ? 8000 : 4000);
}
// tudo que se apaga vai para a lixeira e dá para desfazer na hora
const apagado = (txt, r) => avisar(txt, false, r.lixeira && (() => api('lixeira/' + r.lixeira, 'POST')));

/* ---- entrar ---- */
function mostrarPorta(configurado) {
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  eventos = perto = tarefas = []; ['grade', 'agora-lista', 'foco-lista', 'guardadas-lista', 'dia-lista', 'depois-lista'].forEach(i => $(i).replaceChildren()); fundo.focos([]);
  hashCodigo = new URLSearchParams(location.hash.slice(1)).get('codigo') || '';
  const criar = !!hashCodigo;
  $('porta-titulo').textContent = criar ? 'Crie sua senha' : 'Entrar';
  $('porta-texto').textContent = criar ? 'Use pelo menos 10 caracteres e deixe o navegador salvar.' : configurado ? '' : 'Falta criar a senha. Abra o link que apareceu no fim da instalação.';
  $('porta-botao').textContent = criar ? 'Criar senha' : 'Entrar';
  $('senha').autocomplete = criar ? 'new-password' : 'current-password'; $('senha').value = '';
  $('hub').hidden = true; $('porta').hidden = false; $('senha').focus();
}
$('f-entrar').onsubmit = e => {
  e.preventDefault();
  enviar($('porta-botao'), $('porta-erro'), async () => {
    await api(hashCodigo ? 'criar-senha' : 'entrar', 'POST', { senha: $('senha').value, codigo: hashCodigo });
    if (hashCodigo) history.replaceState(null, '', '/'); abrirHub();
  });
};
addEventListener('hashchange', () => { if (location.hash.includes('codigo=')) mostrarPorta(true); });
function abrirHub() { $('porta').hidden = true; $('hub').hidden = false; mostrarTela(); desenhar(); carregar(); }

/* ---- telas: início (endereço limpo) e #calendario, para o botão voltar do aparelho funcionar ---- */
function mostrarTela() {
  const cal = location.hash === '#calendario'; $('inicio').hidden = cal; $('tela-cal').hidden = !cal;
  document.title = cal ? 'Calendário' : 'Hub'; dataDeHoje(); cal ? desenhar() : acender();
}
addEventListener('hashchange', () => {
  if ($('hub').hidden || location.hash.includes('codigo=')) return;
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  mostrarTela(); scrollTo(0, 0); (location.hash === '#calendario' ? $('mes') : document.querySelector('a.porta')).focus({ preventScroll: true });
});
$('voltar').onclick = e => { e.preventDefault(); history.pushState(null, '', '/'); dispatchEvent(new HashChangeEvent('hashchange')); };
addEventListener('popstate', () => { if (!$('hub').hidden) mostrarTela(); });
function dataDeHoje() {   // quebra só depois do dia da semana
  $('data-hoje').textContent = maiuscula(longa(iso(new Date()))).replace('-', '\u2011').replace(/(?<!,) /g, '\u00a0');
}

/* ---- calendário ---- */
function limites() {
  const ini = mais(mes + '-01', -data(mes + '-01').getDay());
  const [a, m] = mes.split('-'), ultimo = iso(new Date(+a, +m, 0));
  const semanas = Math.ceil((data(mes + '-01').getDay() + +ultimo.slice(8)) / 7);
  return { ini, semanas, fim: mais(ini, semanas * 7) };
}
async function carregar(agora) {
  carregarPainel();
  const n = ++pedido, { ini, fim } = limites();
  try {
    const d = await api(`eventos?de=${ini}&ate=${mais(fim, 21)}${agora ? '&agora=1' : ''}`);
    if (n !== pedido) return;
    ({ eventos, agendas } = d); if ($('aviso').dataset.rede) { delete $('aviso').dataset.rede; avisar(''); }
    desenhar(); listarAgendas(); if (!$('d-evento').open) listarDestinos();
  } catch (e) { if (n === pedido && !$('hub').hidden) { $('aviso').dataset.rede = 1; avisar(e.message, true); } }
}
const ultimoDia = e => { const f = e.fim.slice(0, 10); return !e.diaInteiro && e.fim.endsWith('T00:00') && f > e.inicio.slice(0, 10) ? mais(f, -1) : f; };
// tarefas com prazo também aparecem no calendário, no dia em que vencem
const noDia = s => [...tarefas.filter(t => !t.feita && t.prazo?.slice(0, 10) === s).map(t => ({ tarefa: t, titulo: t.titulo, inicio: t.prazo, fim: t.prazo, diaInteiro: true, local: '', cor: 'verde' })),
  ...eventos.filter(e => e.inicio.slice(0, 10) <= s && ultimoDia(e) >= s)];

function desenhar() {
  const foco = document.activeElement?.dataset?.dia, { ini, semanas } = limites();
  const [ano] = mes.split('-');
  $('mes').replaceChildren(maiuscula(fmt({ month: 'long' })(mes + '-01')) + ' ', h('span', { textContent: ano }));
  const linhas = [];
  for (let s = 0; s < semanas; s++) {
    const linha = h('div', { className: 'linha' });
    for (let i = 0; i < 7; i++) {
      const q = mais(ini, s * 7 + i), evs = noDia(q);
      const b = h('button', { type: 'button', className: 'd' + (q.slice(0, 7) !== mes ? ' fora' : '') + (q === hoje ? ' hoje' : ''), tabIndex: q === dia ? 0 : -1 }, h('b', { textContent: +q.slice(8) }));
      b.dataset.dia = q; b.setAttribute('aria-pressed', q === dia);
      b.setAttribute('aria-label', `${longa(q)}${q === hoje ? ', hoje' : ''}, ${evs.length ? evs.length + (evs.length > 1 ? ' eventos' : ' evento') : 'livre'}`);
      const pontos = h('span', { className: 'pontos' }), tiras = h('span', { className: 'tiras' });
      evs.slice(0, 4).forEach(e => { const x = h('i'); x.dataset.cor = e.cor; pontos.append(x); });
      const cabem = evs.length > 3 ? 2 : 3;
      evs.slice(0, cabem).forEach(e => { const x = h('span', { className: e.diaInteiro ? 'cheio' : '', textContent: (e.diaInteiro || e.inicio.slice(0, 10) !== q ? '' : e.inicio.slice(11) + ' ') + e.titulo }); x.dataset.cor = e.cor; tiras.append(x); });
      if (evs.length > cabem) tiras.append(h('span', { className: 'mais', textContent: `mais ${evs.length - cabem}` }));
      b.append(pontos, tiras); linha.append(b);
    }
    linhas.push(linha);
  }
  $('grade').replaceChildren(...linhas);
  if (foco) document.querySelector(`[data-dia="${dia}"]`)?.focus({ preventScroll: true });
  desenharDia(); acender();
}
function acender() {
  if ($('hub').hidden) return;
  if (!$('inicio').hidden) return fundo.focos([]);
  fundo.focos([...document.querySelectorAll('.d')].flatMap(b => {
    const n = noDia(b.dataset.dia).length; if (!n) return [];
    const r = b.getBoundingClientRect();
    return [{ x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width * .9, h: r.height * .9, forca: Math.min(.3 + n * .1, .6) }];
  }));
}
function quando(e, q) {
  if (e.tarefa) return e.inicio.length > 10 ? `Até ${e.inicio.slice(11)}` : 'Prazo';
  if (e.diaInteiro) return 'Dia todo';
  const a = e.inicio.slice(0, 10), b = ultimoDia(e);
  if (a === b) return e.inicio === e.fim ? e.inicio.slice(11) : `${e.inicio.slice(11)}\u2013${e.fim.slice(11)}`;
  return q === a ? `Desde ${e.inicio.slice(11)}` : q === b ? `Até ${e.fim.slice(11)}` : 'Dia todo';
}
function item(e, texto) {
  const t = h('strong', {}, h('span', {}, e.titulo)); if (e.local) t.append(h('small', {}, icone('map-pin'), h('span', {}, e.local)));
  const nome = e.tarefa ? 'checkbox-on' : assunto(e.titulo); if (nome) t.prepend(icone(nome)); t.classList.toggle('com-ic', !!nome);
  const b = h('button', { type: 'button', onclick: () => e.tarefa ? abrirTarefa(e.tarefa) : e.editavel ? abrirEvento(e) : verEvento(e) }, h('time', { textContent: texto }), t);
  b.dataset.cor = e.cor; return h('li', {}, b);
}
function desenharDia() {
  $('dia-titulo').textContent = (dia === hoje ? 'Hoje, ' + longa(dia) : maiuscula(longa(dia))).replace('-', '\u2011');
  const evs = noDia(dia);
  $('dia-lista').replaceChildren(...(evs.length ? evs.map(e => item(e, quando(e, dia))) : [h('li', { className: 'vazio', textContent: 'Nada marcado.' })]));
  const prox = eventos.filter(e => e.inicio.slice(0, 10) > dia).slice(0, 5);
  $('depois-bloco').hidden = !prox.length;
  $('depois-lista').replaceChildren(...prox.map(e => item(e, curta(e.inicio).replaceAll('.', '').replaceAll(' de ', ' ') + (e.diaInteiro ? '' : '\n' + e.inicio.slice(11)))));
}
function irPara(q) { const mudou = q.slice(0, 7) !== mes; dia = q; mes = q.slice(0, 7); if (mudou) eventos = []; desenhar(); if (mudou) carregar(); }
function mudarMes(n) { const [a, m] = mes.split('-'), novo = iso(new Date(+a, +m - 1 + n, 1)); irPara(novo.slice(0, 7) === hoje.slice(0, 7) ? hoje : novo); }
$('semana').append(...['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'].map(s => h('span', { textContent: s })));
$('antes').onclick = () => mudarMes(-1); $('depois').onclick = () => mudarMes(1); $('hoje').onclick = () => irPara(hoje);
$('grade').onclick = e => { const b = e.target.closest('.d'); if (b) irPara(b.dataset.dia); };
$('grade').ondblclick = e => { if (e.target.closest('.d')) abrirEvento(); };
$('grade').onkeydown = e => {
  const n = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
  if (n && e.target.dataset.dia) { e.preventDefault(); irPara(mais(e.target.dataset.dia, n)); }
};
let toque = null;
$('calendario').addEventListener('touchstart', e => { toque = e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, { passive: true });
$('calendario').addEventListener('touchend', e => {
  if (!toque) return; const dx = e.changedTouches[0].clientX - toque[0], dy = e.changedTouches[0].clientY - toque[1];
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) mudarMes(dx < 0 ? 1 : -1);
}, { passive: true });

/* ---- agora ---- */
async function carregarPainel() {
  try { const d = await api('painel'); if ($('hub').hidden) return; perto = d.eventos; tarefas = d.tarefas; desenharAgora(); desenharTarefas(); if (!$('tela-cal').hidden) desenhar(); } catch { /* o calendário já mostra o aviso de conexão */ }
}
const instante = s => new Date(s).getTime();
function falta(ms) {
  const m = Math.max(1, Math.ceil(ms / 60000)); if (m < 60) return `${m} min`;
  const horas = Math.floor(m / 60); return m % 60 ? `${horas} h ${m % 60} min` : `${horas} h`;
}
function bloco(rotulo, e, tempo, linha, parte) {
  const b = h('button', { type: 'button', className: 'momento', onclick: () => e.editavel ? abrirEvento(e) : verEvento(e) },
    h('small', {}, icone(assunto(e.titulo) || (rotulo === 'Agora' ? 'clock' : 'calendar')), rotulo), h('b', { textContent: tempo }), h('strong', { textContent: e.titulo }), h('span', { textContent: linha }));
  b.dataset.cor = e.cor;
  if (parte !== undefined) { const i = h('i'); i.style.width = `${Math.round(parte * 100)}%`; b.append(h('span', { className: 'barra' }, i)); }
  return b;
}
function desenharAgora() {
  const t = Date.now(), hora = perto.filter(e => !e.diaInteiro);
  const atual = hora.filter(e => instante(e.inicio) <= t && instante(e.fim) > t).sort((a, b) => instante(a.fim) - instante(b.fim))[0];
  const prox = hora.find(e => instante(e.inicio) > t), partes = [];
  if (atual) partes.push(bloco('Agora', atual, `faltam ${falta(instante(atual.fim) - t)}`.replace('faltam 1 min', 'falta 1 min'), `até ${atual.fim.slice(11)}${atual.local ? ', ' + atual.local : ''}`, (t - instante(atual.inicio)) / (instante(atual.fim) - instante(atual.inicio))));
  if (prox) {
    const d = prox.inicio.slice(0, 10), qd = d === hoje ? 'hoje' : d === mais(hoje, 1) ? 'amanhã' : curta(d).replaceAll('.', '').replaceAll(' de ', ' ');
    const ms = instante(prox.inicio) - t, longe = ms > 12 * 3600e3;
    partes.push(bloco('A seguir', prox, longe ? `${qd}, ${prox.inicio.slice(11)}` : `em ${falta(ms)}`, longe ? prox.local : `às ${prox.inicio.slice(11)}${d === hoje ? '' : ' de ' + qd}${prox.local ? ', ' + prox.local : ''}`));
  }
  if (!atual) partes.unshift(h('p', { className: 'livre' }, h('strong', { textContent: 'Livre agora' }), prox ? '' : 'Nada com hora marcada nos próximos dias.'));
  const nHoje = perto.filter(e => e.inicio.slice(0, 10) <= hoje && ultimoDia(e) >= hoje).length;
  $('porta-cal').textContent = nHoje ? `${nHoje} ${nHoje > 1 ? 'eventos' : 'evento'} hoje` : 'Nada marcado hoje';
  const inteiros = perto.filter(e => e.diaInteiro && e.inicio <= hoje && e.fim >= hoje);
  if (inteiros.length) partes.push(h('p', { className: 'inteiros', textContent: 'Hoje, dia todo: ' + inteiros.map(e => e.titulo).join(', ') }));
  const foco = $('agora-lista').contains(document.activeElement) ? [...$('agora-lista').children].indexOf(document.activeElement) : -1;
  $('agora-lista').replaceChildren(...partes); if (foco >= 0) $('agora-lista').children[foco]?.focus();
}
setInterval(() => { if (!document.hidden && !$('hub').hidden) { dataDeHoje(); desenharAgora(); acender(); } }, 15000);

/* ---- adição rápida ---- */
function lerRapida() {
  const v = $('rapida').value; if (!v.trim()) return $('rapida-leitura').textContent = '';
  const r = entender(v), rep = { DAILY: ', todo dia', WEEKLY: ', toda semana', MONTHLY: ', todo mês', YEARLY: ', todo ano' }[r.repete] || '';
  $('rapida-leitura').textContent = r.tipo === 'tarefa' ? (r.repete ? `Rotina, ${REPETE[r.repete]}. Começa ${dizerPrazo(r.prazo)}.` : r.prazo ? `Tarefa, prazo ${dizerPrazo(r.prazo)}.` : 'Tarefa. Para dar prazo, escreva “até sexta”.')
    : `Evento: ${r.inicio.slice(0, 10) === hoje ? 'hoje' : longa(r.inicio)}, ${r.diaInteiro ? 'dia todo' : `${r.inicio.slice(11)} às ${r.fim.slice(11)}`}${rep}${r.titulo ? '' : '. Falta o nome.'}`;
}
$('rapida').oninput = lerRapida;
$('f-rapida').onsubmit = async e => {
  e.preventDefault();
  const r = entender($('rapida').value), b = e.target.querySelector('button');
  if (!r.titulo) { $('rapida-leitura').textContent = 'Escreva o que é, por exemplo: dentista sexta 14h.'; return $('rapida').focus(); }
  b.disabled = true;
  try {
    if (r.tipo === 'tarefa') {
      const t = await api('tarefas', 'POST', { titulo: r.titulo, prazo: r.prazo, repete: r.repete });
      avisar(r.repete ? `Rotina: ${r.titulo}, ${REPETE[r.repete]}.` : r.prazo ? `Tarefa: ${r.titulo}. Prazo ${dizerPrazo(r.prazo)}.` : t.foco ? `Tarefa de hoje: ${r.titulo}` : `Tarefa guardada: ${r.titulo}. Os 3 destaques de hoje já estão cheios.`); carregarPainel();
    } else {
      const onde = $('ev-onde').value || 'hub'; await criarEm(onde, r); avisar(`Evento criado${nomeDestino(onde)}: ${r.titulo}, ${longa(r.inicio)}`);
      const mesAntes = mes; irPara(r.inicio.slice(0, 10)); if (mes === mesAntes) carregar();
    }
    $('rapida').value = ''; $('rapida-leitura').textContent = '';
  } catch (x) { $('rapida-leitura').textContent = x.message; } finally { b.disabled = false; }
};

/* ---- tarefas ---- */
async function mudarTarefa(id, d) { try { const r = await api('tarefas/' + id, d ? 'PUT' : 'DELETE', d); if (!d) apagado('Tarefa apagada.', r); else if (r.proxima) avisar(`Feito. Volta ${dizerPrazo(r.proxima)}.`); } catch (e) { avisar(e.message); } await carregarPainel(); }
function dizerPrazo(p) {
  const d = p.slice(0, 10), h = p.slice(11), dias = Math.round((data(d) - data(hoje)) / 864e5);
  const q = dias === 0 ? 'hoje' : dias === 1 ? 'amanhã' : dias === -1 ? 'ontem' : dias > 1 && dias < 7 ? fmt({ weekday: 'long' })(d) : curta(d).replaceAll('.', '').replaceAll(' de ', ' ');
  return q + (h ? ` às ${h}` : '');
}
const REPETE = { DAILY: 'todo dia', UTEIS: 'dias úteis', WEEKLY: 'toda semana', MONTHLY: 'todo mês', YEARLY: 'todo ano' };
const atrasada = t => !!t.prazo && !t.feita && (t.prazo.length > 10 ? instante(t.prazo) < Date.now() : t.prazo < hoje);
function linhaTarefa(t) {
  const c = h('input', { type: 'checkbox', checked: t.feita, onchange: () => mudarTarefa(t.id, { feita: c.checked }) });
  const nome = h('span', {}, t.titulo); if (t.prazo && !t.feita) nome.append(h('small', { className: atrasada(t) ? 'erro' : '', textContent: (atrasada(t) ? 'Atrasada, ' : t.repete ? '' : 'Até ') + (t.repete ? maiuscula(dizerPrazo(t.prazo)) + ', ' + REPETE[t.repete] : dizerPrazo(t.prazo)) }));
  const li = h('li', { className: t.feita ? 'feita' : '' }, h('label', {}, c, nome, ...(assunto(t.titulo) ? [icone(assunto(t.titulo))] : [])));
  const botao = (ic, rotulo, dica, fn) => { const b = h('button', { type: 'button', className: 'icone', title: dica, onclick: fn }, icone(ic)); b.setAttribute('aria-label', `${rotulo}: ${t.titulo}`); li.append(b); return b; };
  if (t.feita) { botao('trash', 'Apagar', 'Apagar', () => mudarTarefa(t.id)); return li; }
  // a que vence hoje já está aqui pelo prazo, então não precisa de estrela
  if (!t.vence && !t.repete) botao('star', t.foco ? 'Tirar de hoje' : 'Colocar em hoje', t.foco ? 'Tirar de hoje' : 'Colocar em hoje', () => mudarTarefa(t.id, { foco: !t.foco })).classList.toggle('cheia', t.foco);
  botao('pencil', 'Editar', 'Editar', () => abrirTarefa(t)); return li;
}
let tarefaAberta = null;
function abrirTarefa(t) {
  tarefaAberta = t; $('ta-titulo').value = t.titulo; $('ta-dia').value = t.prazo?.slice(0, 10) || ''; $('ta-hora').value = t.prazo?.slice(11) || ''; $('ta-repete').value = t.repete || '';
  $('ta-erro').textContent = ''; $('d-tarefa').showModal(); $('ta-cab').tabIndex = -1; $('ta-cab').focus();
}
document.querySelectorAll('[data-prazo]').forEach(b => { b.onclick = () => { const n = b.dataset.prazo; $('ta-dia').value = n ? mais(hoje, +n) : ''; if (!n) $('ta-hora').value = $('ta-repete').value = ''; }; });
$('f-tarefa').onsubmit = e => {
  e.preventDefault();
  enviar(e.target.querySelector('.forte'), $('ta-erro'), async () => {
    const d = $('ta-dia').value, hr = $('ta-hora').value; if (hr && !d) throw new Error('Escolha também o dia do prazo.');
    await api('tarefas/' + tarefaAberta.id, 'PUT', { titulo: $('ta-titulo').value, prazo: d ? d + (hr ? 'T' + hr : '') : null, repete: $('ta-repete').value }); $('d-tarefa').close(); await carregarPainel();
  });
};
$('ta-apagar').onclick = e => {
  enviar(e.currentTarget, $('ta-erro'), async () => { const r = await api('tarefas/' + tarefaAberta.id, 'DELETE'); $('d-tarefa').close(); apagado(tarefaAberta.repete ? 'Rotina apagada.' : 'Tarefa apagada.', r); await carregarPainel(); });
};
let tinhaFoco = null;
function desenharTarefas() {
  const ordem = (a, b) => a.feita - b.feita || (a.prazo || '9').localeCompare(b.prazo || '9');   // quem vence antes vem primeiro
  const foco = tarefas.filter(t => t.foco).sort(ordem), resto = tarefas.filter(t => !t.foco && !t.repete).sort(ordem), rot = tarefas.filter(t => !t.foco && t.repete).sort(ordem), abertas = resto.filter(t => !t.feita).length;
  $('foco-lista').replaceChildren(...(foco.length ? foco.map(linhaTarefa) : [h('li', { className: 'vazio', textContent: abertas ? 'Toque na estrela para escolher até 3.' : 'Nenhuma tarefa.' })]));
  $('guardadas').hidden = !resto.length; $('guardadas').firstElementChild.querySelector('span').textContent = abertas ? `Guardadas (${abertas})` : 'Concluídas hoje';
  if (tinhaFoco !== !!foco.length) { tinhaFoco = !!foco.length; $('guardadas').open = !tinhaFoco; }
  $('guardadas-lista').replaceChildren(...resto.map(linhaTarefa));
  $('rotinas').hidden = !rot.length; $('rotinas').querySelector('summary span').textContent = `Próximas rotinas (${rot.length})`; $('rotinas-lista').replaceChildren(...rot.map(linhaTarefa));
}

/* ---- eventos ---- */
document.querySelectorAll('dialog').forEach(d => {
  d.querySelector('.fechar').onclick = () => d.close();
  if (d.id !== 'd-evento') d.addEventListener('click', e => { if (e.target === d) { const r = d.getBoundingClientRect(); if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) d.close(); } });
});
function verEvento(e) {
  $('ver-titulo').textContent = e.titulo;
  const a = e.inicio.slice(0, 10), b = ultimoDia(e);
  $('ver-quando').textContent = a === b ? `${maiuscula(longa(a))}, ${e.diaInteiro ? 'dia todo' : quando(e, a)}` : `De ${longa(a)}${e.diaInteiro ? '' : ' às ' + e.inicio.slice(11)} até ${longa(b)}${e.diaInteiro ? '' : ' às ' + e.fim.slice(11)}`;
  $('ver-local').textContent = e.local; $('ver-local-linha').hidden = !e.local; $('ver-notas').textContent = e.notas;
  $('ver-origem').textContent = `Agenda “${agendas.find(x => x.id === e.agenda)?.nome || ''}”, só leitura.`;
  $('d-ver').showModal();
}
function modoInteiro() { $('f-evento').classList.toggle('inteiro', $('ev-inteiro').checked); }
// onde os eventos novos são guardados: no Google, se ele estiver ligado, ou só no site
let destino = ''; try { destino = localStorage.destino || ''; } catch {}
function listarDestinos() {
  const d = agendas.filter(a => a.edita); $('ev-onde-bloco').hidden = !d.length;
  $('ev-onde').replaceChildren(...d.map(a => h('option', { value: a.id, textContent: d.length > 1 ? `Google: ${a.nome}` : 'Google Agenda' })), h('option', { value: 'hub', textContent: 'Só neste site' }));
  $('ev-onde').value = destino === 'hub' || d.some(a => a.id === destino) ? destino : d[0]?.id || 'hub';
}
$('ev-onde').onchange = e => { destino = e.target.value; try { localStorage.destino = destino; } catch {} };
const criarEm = (onde, d) => api(onde === 'hub' ? 'eventos' : `google/${onde}/eventos`, 'POST', d);
const nomeDestino = o => o === 'hub' ? '' : ' no Google';

const daSerie = () => editando && editando.agenda !== 'hub' && document.querySelector('[name=alcance]:checked')?.value === 'serie';
function preencherDatas(s) {
  $('ev-d1').value = s.inicio.slice(0, 10); $('ev-d2').value = s.fim.slice(0, 10);
  $('ev-h1').value = s.inicio.slice(11) || '09:00'; $('ev-h2').value = s.fim.slice(11) || '10:00'; inicioAntes = lerInicio();
}
function mudarAlcance() {   // repetidos do Google: uma data ou a série toda
  const e = editando, repete = !!e?.repete, escolhe = repete && e.agenda !== 'hub';
  $('ev-alcance').hidden = !escolhe; $('ev-alcance-dica').hidden = !daSerie(); $('ev-repete-bloco').hidden = escolhe && !daSerie(); $('ev-serie').hidden = !repete || escolhe;
  if (e) preencherDatas(repete && (!escolhe || daSerie()) ? e.serie : e);
  rotular($('ev-apagar'), 'Apagar'); delete $('ev-apagar').dataset.certeza;
}
document.querySelectorAll('[name=alcance]').forEach(r => { r.onchange = () => { mudarAlcance(); if (daSerie()) $('ev-mais').open = true; }; });
function abrirEvento(e) {
  editando = e || null;
  const prox = new Date().getHours() + 1, h1 = dia === hoje && prox < 23 ? prox : 9;
  $('ev-cab').textContent = e ? 'Editar evento' : 'Novo evento';
  $('ev-titulo').value = e?.titulo || ''; $('ev-inteiro').checked = !!e?.diaInteiro;
  const fora = $('ev-repete').querySelector('[value=MANTER]'); fora.hidden = fora.disabled = e?.repete !== 'MANTER';
  $('ev-repete').value = e?.repete || '';
  $('ev-local').value = e?.local || ''; $('ev-notas').value = e?.notas || ''; $('ev-erro').textContent = '';
  $('ev-convidados').hidden = !e?.convidados; $('ev-apagar').hidden = !e; listarDestinos(); if (e) $('ev-onde-bloco').hidden = true;
  document.querySelector('[name=alcance][value=dia]').checked = true;
  preencherDatas({ inicio: `${dia}T${p2(h1)}:00`, fim: `${dia}T${p2(h1 + 1)}:00` }); mudarAlcance();
  $('ev-mais').open = !!(e?.repete && e.agenda === 'hub' || e?.local || e?.notas); modoInteiro(); inicioAntes = lerInicio(); $('d-evento').showModal(); $('d-evento').scrollTop = 0; $('ev-titulo').focus();
}
// mudar o início leva o fim junto, mantendo a duração
let inicioAntes = 0;
const ms = (d, t) => Date.parse(`${$(d).value}T${$('ev-inteiro').checked ? '00:00' : $(t).value}Z`);
const lerInicio = () => ms('ev-d1', 'ev-h1');
function arrastarFim() {
  const novo = lerInicio(), fim = ms('ev-d2', 'ev-h2'); if (isNaN(novo)) return;
  if (!isNaN(inicioAntes) && !isNaN(fim)) { const f = new Date(fim + novo - inicioAntes).toISOString(); $('ev-d2').value = f.slice(0, 10); if (!$('ev-inteiro').checked) $('ev-h2').value = f.slice(11, 16); }
  inicioAntes = novo;
}
$('ev-d1').onchange = $('ev-h1').onchange = arrastarFim;
$('ev-inteiro').onchange = () => { modoInteiro(); inicioAntes = lerInicio(); };
const caminhoDe = (e, m = 'PUT') => [e.agenda === 'hub' ? 'eventos/' + e.id : `google/${e.agenda}/eventos/${encodeURIComponent(e.id)}`, m];
$('novo').onclick = () => abrirEvento();
$('f-evento').onsubmit = e => {
  e.preventDefault();
  enviar(e.submitter || e.target.querySelector('.forte'), $('ev-erro'), async () => {
    const int = $('ev-inteiro').checked, j = (d, t) => $(d).value + (int ? '' : 'T' + $(t).value);
    const dados = { titulo: $('ev-titulo').value, diaInteiro: int, inicio: j('ev-d1', 'ev-h1'), fim: j('ev-d2', 'ev-h2'), repete: $('ev-repete').value, local: $('ev-local').value, notas: $('ev-notas').value }, onde = editando ? editando.agenda : $('ev-onde').value;
    await (editando ? api(...caminhoDe(editando), { ...dados, serie: daSerie(), ocorrencia: editando.ocorrencia }) : criarEm(onde, dados));
    $('d-evento').close(); avisar(`Evento salvo${nomeDestino(onde)}.`);
    const q = $('ev-d1').value; if (!editando && q !== dia) irPara(q); carregar();
  });
};
$('ev-apagar').onclick = e => {
  const b = e.currentTarget;
  if (!b.dataset.certeza && (daSerie() || !$('ev-serie').hidden)) { b.dataset.certeza = 1; rotular(b, 'Apagar todas as datas?'); return; }
  enviar(b, $('ev-erro'), async () => { const r = await api(...caminhoDe(editando, 'DELETE'), { serie: daSerie(), ocorrencia: editando.ocorrencia }); $('d-evento').close(); apagado('Evento apagado.', r); carregar(); });
};

/* ---- cor do fundo ---- */
const CORES = { Menta: '#5fd2a7', Azul: '#62a8ff', Roxo: '#a98bff', Rosa: '#ff7eb6', Vermelho: '#ff6b5e', Laranja: '#ff9d4d', Amarelo: '#f2cf4a', Branco: '#e6e8e8' };
let corAtual, tomAtual = 'preto', salvarCor;
const luz = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
// clareia até ter contraste 6:1 com o preto
function clarear(c) {
  const v = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)), m = Math.max(...v);
  if (luz(c) < .25 && m) c = '#' + v.map(x => Math.round(x * 255 / m).toString(16).padStart(2, '0')).join('');   // mais viva antes de clarear
  while (luz(c) < .25) c = '#' + [1, 3, 5].map(i => { const v = parseInt(c.slice(i, i + 2), 16); return Math.min(255, Math.ceil(v + (255 - v) * .06)).toString(16).padStart(2, '0'); }).join('');
  return c;
}
// contorno branco por fora e preto por dentro: aparece sobre qualquer cor
const SETA = ['M5 4v21l5.6-5 4 8.6 4.6-2.1-4-8.4H23z', '5 4', 'default'];
const MAO = ['M12 4c1.6 0 2.8 1.2 2.8 2.8v7.4l7.6 1.7c2.1.5 3.4 2.3 3.1 4.4l-.7 4.6c-.3 2-1.9 3.4-3.9 3.4h-6.2c-1.3 0-2.5-.6-3.3-1.6l-5.7-7.2c-.8-1.1-.6-2.3.2-3 .9-.7 2-.6 2.8.2l.5.5V6.8c0-1.6 1.2-2.8 2.8-2.8z', '12 4', 'pointer'];
function cursor([d, ponta, reserva], cor) {
  const s = `<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'><g stroke-linejoin='round'><path d='${d}' fill='#fff' stroke='#fff' stroke-width='5.5'/><path d='${d}' fill='${cor}' stroke='#000' stroke-width='2.5'/></g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(s).replaceAll("'", '%27')}") ${ponta},${reserva}`;
}
function aplicarCor(escolhida) {
  corAtual = escolhida; const c = clarear(escolhida), r = document.documentElement.style;
  r.setProperty('--destaque', c);
  r.setProperty('--seta', cursor(SETA, c)); r.setProperty('--seta-clique', cursor(SETA, '#fff'));
  r.setProperty('--mao', cursor(MAO, c)); r.setProperty('--mao-clique', cursor(MAO, '#fff'));
  fundo.cor(c); document.documentElement.dataset.tom = tomAtual;
  document.querySelector('meta[name=theme-color]').content = tomAtual === 'tingido' ? '#' + [1, 3, 5].map(i => Math.round(parseInt(c.slice(i, i + 2), 16) * .13).toString(16).padStart(2, '0')).join('') : '#000000';
  document.querySelectorAll('[name=tom]').forEach(x => { x.checked = x.value === tomAtual; });
  $('cor-livre').value = escolhida;
  document.querySelectorAll('#cores button').forEach(b => b.setAttribute('aria-pressed', b.dataset.valor === escolhida));
  try { localStorage.cor = escolhida; localStorage.tom = tomAtual; } catch {}
}
function escolherCor(c) {
  aplicarCor(c); $('cor-erro').textContent = ''; clearTimeout(salvarCor);
  salvarCor = setTimeout(async () => { salvarCor = 0; try { await api('cor', 'PUT', { cor: c, tom: tomAtual }); } catch (e) { $('cor-erro').textContent = 'A cor não foi salva. ' + e.message; } }, 400);
}
$('cores').append(...Object.entries(CORES).map(([nome, c]) => {
  const b = h('button', { type: 'button', textContent: nome, onclick: () => escolherCor(c) }); b.dataset.valor = c; b.style.setProperty('--c', c); return b;
}));
$('cor-livre').oninput = e => escolherCor(e.target.value);
$('tons').onchange = e => { tomAtual = e.target.value; escolherCor(corAtual); };
// ajustes: uma lista curta; cada linha abre a sua página dentro da mesma janela
function irAjuste(pag, foco = true) {
  const antes = document.querySelector('[data-pag]:not([hidden])')?.dataset.pag;
  document.querySelectorAll('[data-pag]').forEach(x => { x.hidden = x.dataset.pag !== pag; });
  $('ag-cab').textContent = document.querySelector(`[data-pag="${pag}"]`).dataset.nome || 'Ajustes'; $('aj-voltar').hidden = !pag; $('d-agendas').scrollTop = 0;
  if (foco) (pag ? $('ag-cab') : document.querySelector(`[data-ir="${antes}"]`) || $('ag-cab')).focus({ preventScroll: true });
}
document.querySelectorAll('[data-ir]').forEach(b => { b.onclick = () => irAjuste(b.dataset.ir); });
$('aj-voltar').onclick = () => irAjuste('');
$('d-agendas').addEventListener('cancel', e => { if (!$('aj-voltar').hidden) { e.preventDefault(); irAjuste(''); } });   // Esc volta um passo
$('aj-cor').onclick = () => { $('d-agendas').close(); $('d-cor').showModal(); };
let guardada; try { guardada = localStorage.cor; if (localStorage.tom === 'tingido') tomAtual = 'tingido'; } catch {}
aplicarCor(/^#[0-9a-f]{6}$/.test(guardada) ? guardada : CORES.Menta);

/* ---- conexões ---- */
function listarAgendas() {
  const ha = s => { const m = Math.round((Date.now() / 1000 - s) / 60); return m < 1 ? 'Em dia' : m < 60 ? `Há ${m} min` : `Há ${Math.round(m / 60)} h`; };
  $('ag-lista').replaceChildren(...agendas.map(a => {
    const bola = h('i'); bola.dataset.cor = a.cor;
    const b = h('button', { type: 'button', textContent: 'Remover' });
    b.onclick = async () => {
      if (!b.dataset.certeza) { b.dataset.certeza = 1; b.textContent = 'Remover mesmo?'; b.classList.add('perigo'); return; }
      try { await api('agendas/' + a.id, 'DELETE'); } catch (e) { avisar(e.message); } carregar();
    };
    return h('li', {}, bola, h('div', {}, a.nome, h('small', { className: a.erro ? 'erro' : '', textContent: a.erro || (a.lido ? ha(a.lido) + (a.edita ? '' : ', só leitura') : 'Lendo…') })), b);
  }));
  $('ag-agora').hidden = !agendas.length;
  const ruim = agendas.some(a => a.erro), st = $('st-agendas'); st.textContent = ruim ? 'Com erro' : agendas.length === 1 ? agendas[0].nome : agendas.length || 'Nenhuma'; st.className = ruim ? 'erro' : '';
}
['azul', 'ambar', 'rosa', 'violeta'].forEach((c, i) => {
  const r = h('input', { type: 'radio', name: 'cor', value: c, checked: !i }); r.dataset.cor = c;
  r.setAttribute('aria-label', { azul: 'Azul', ambar: 'Amarelo', rosa: 'Rosa', violeta: 'Roxo' }[c]); $('ag-cores').append(h('label', {}, r));
});
function ligarFeed({ caminho }) {
  const w = 'webcal://' + location.host + caminho;
  $('feed-apple').href = w; $('feed-google').href = 'https://calendar.google.com/calendar/r?cid=' + encodeURIComponent(w); $('feed-copiar').dataset.link = location.origin + caminho;
}
$('abrir-agendas').onclick = async () => {
  $('ag-trazer').open = !agendas.length; $('aj-google').open = false; document.querySelectorAll('.ajuda').forEach(d => { d.open = false; });
  $('ag-erro').textContent = ''; listarAgendas(); irAjuste('', false); $('d-agendas').showModal(); $('ag-cab').focus();
  rotular($('feed-copiar'), 'Copiar link'); rotular($('feed-trocar'), 'Trocar link'); delete $('feed-trocar').dataset.certeza;
  verGoogle(); verLixeira(); verLembretes(); verBackup(); verVersao();
  try { ligarFeed(await api('feed')); } catch {}
};
$('f-agenda').onsubmit = e => {
  e.preventDefault();
  enviar(e.target.querySelector('.forte'), $('ag-erro'), async () => {
    await api('agendas', 'POST', { url: $('ag-url').value, nome: $('ag-nome').value, cor: document.querySelector('[name=cor]:checked').value });
    e.target.reset(); await carregar(); $('ag-trazer').open = false; $('d-agendas').scrollTop = 0;
  });
};
async function verGoogle() {
  const ligado = agendas.some(a => a.edita);
  $('go-erro').textContent = ''; $('go-gmail').hidden = agendas.length > 0; $('go-titulo').textContent = ligado ? 'Trocar a chave do Google' : 'Editar o Google por aqui'; $('go-robo').hidden = true;
  $('f-google').querySelector('.forte').textContent = ligado ? 'Trocar a chave' : 'Ligar a edição';
  if (ligado) try { const d = await api('google'); $('go-robo').textContent = `E-mail do robô: ${d.robo}`; $('go-robo').hidden = !d.robo; } catch {}
}
$('go-arquivo').onchange = () => { $('go-erro').textContent = ''; };
$('f-google').onsubmit = e => {
  e.preventDefault(); const b = e.target.querySelector('.forte');
  enviar(b, $('go-erro'), async () => {
    const f = $('go-arquivo').files[0]; if (!f) throw new Error('Escolha o arquivo .json da chave.');
    if (f.size > 20000) throw new Error('Esse arquivo não é a chave do robô. Ela é um .json pequeno.');
    b.textContent = 'Conferindo…';
    try { await api('google', 'POST', { chave: await f.text(), agenda: $('go-agenda').value }); } catch (x) { $('go-gmail').hidden = false; throw x; } finally { b.textContent = 'Ligar a edição'; }
    e.target.reset(); await carregar(); await verGoogle(); $('aj-google').open = false; avisar('Google ligado.');
  });
};
$('feed-copiar').onclick = async e => {
  const b = e.currentTarget;
  try { await navigator.clipboard.writeText(b.dataset.link); rotular(b, 'Link copiado'); } catch { prompt('Copie o link:', b.dataset.link); }
};
$('feed-trocar').onclick = async e => {
  const b = e.currentTarget;
  if (!b.dataset.certeza) { b.dataset.certeza = 1; rotular(b, 'Trocar mesmo?'); return; }
  try { ligarFeed(await api('feed', 'POST')); rotular(b, 'Link trocado'); } catch (x) { rotular(b, x.message); } delete b.dataset.certeza;
};
$('ag-agora').onclick = async e => { const b = e.currentTarget; b.disabled = true; rotular(b, 'Atualizando…'); await carregar(true); b.disabled = false; rotular(b, 'Atualizar agora'); };
$('sair').onclick = async () => { try { await api('sair', 'POST'); mostrarPorta(true); } catch (e) { $('d-agendas').close(); avisar(e.message); } };

/* ---- lixeira ---- */
async function verLixeira() {
  $('lx-erro').textContent = '';
  try {
    const { itens } = await api('lixeira'); $('st-lixeira').textContent = itens.length || ''; $('lx-esvaziar').hidden = !itens.length; rotular($('lx-esvaziar'), 'Esvaziar'); delete $('lx-esvaziar').dataset.certeza;
    $('lx-lista').replaceChildren(...(itens.length ? itens.map(i => {
      const b = h('button', { type: 'button', textContent: 'Recuperar', onclick: () => enviar(b, $('lx-erro'), async () => { await api('lixeira/' + i.id, 'POST'); await verLixeira(); carregar(); }) });
      b.setAttribute('aria-label', `Recuperar: ${i.titulo}`);
      return h('li', {}, icone(i.tipo === 'tarefa' ? 'checkbox-on' : 'calendar'), h('div', {}, i.titulo, h('small', { textContent: i.dias > 1 ? `Some em ${i.dias} dias` : 'Some hoje' })), b);
    }) : [h('li', { className: 'vazio', textContent: 'Vazia. O que você apagar fica aqui por 7 dias.' })]));
  } catch (e) { $('lx-erro').textContent = e.message; }
}
$('lx-esvaziar').onclick = e => {
  const b = e.currentTarget; if (!b.dataset.certeza) { b.dataset.certeza = 1; rotular(b, 'Apagar de vez?'); return; }
  enviar(b, $('lx-erro'), async () => { await api('lixeira', 'DELETE'); await verLixeira(); });
};

/* ---- busca ---- */
let pedidoBusca = 0, esperaBusca;
function abrirBusca() { if (document.querySelector('dialog[open]') || $('hub').hidden) return; $('busca').value = ''; $('busca-lista').replaceChildren(); $('d-busca').showModal(); $('busca').focus(); }
async function procurar() {
  const q = $('busca').value.trim(), n = ++pedidoBusca; if (q.length < 2) return $('busca-lista').replaceChildren();
  let r; try { r = await api('busca?q=' + encodeURIComponent(q)); } catch (e) { if (n === pedidoBusca) $('busca-lista').replaceChildren(h('p', { className: 'erro', textContent: e.message })); return; }
  if (n !== pedidoBusca) return;
  const dataDe = s => fmt({ day: 'numeric', month: 'short', ...(s.slice(0, 4) !== hoje.slice(0, 4) && { year: 'numeric' }) })(s).replaceAll('.', '').replaceAll(' de ', ' ');
  const ev = e => item(e, dataDe(e.inicio) + (e.diaInteiro ? '' : '\n' + e.inicio.slice(11)));
  const ta = t => t.feita ? h('li', { className: 'feita' }, h('div', {}, h('time', { textContent: dataDe(t.feita) }), h('strong', {}, h('span', {}, t.titulo), h('small', { textContent: 'Concluída' }))))
    : item({ tarefa: t, titulo: t.titulo, cor: 'verde' }, t.prazo ? dataDe(t.prazo) : 'Aberta');
  const parte = (nome, l, fn) => l.length ? [h('h3', { textContent: nome }), h('ul', {}, ...l.map(fn))] : [];
  const tudo = [...parte('Próximos', r.proximos, ev), ...parte('Tarefas', r.tarefas, ta), ...parte('Passados', r.passados, ev)];
  $('busca-lista').replaceChildren(...(tudo.length ? tudo : [h('p', { className: 'vazio', textContent: 'Nada encontrado.' })]));
}
$('busca').oninput = () => { clearTimeout(esperaBusca); esperaBusca = setTimeout(procurar, 250); };
$('busca').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(esperaBusca); procurar(); e.target.blur(); } };
$('busca-lista').addEventListener('click', e => { if (e.target.closest('button')) $('d-busca').close(); }, true);   // fecha antes de abrir o item
$('abrir-busca').onclick = $('busca-cal').onclick = abrirBusca;
addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); abrirBusca(); } });

/* ---- lembretes ---- */
const temPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const ehApple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let chavePush;
const inscricao = async () => temPush ? (await (await navigator.serviceWorker.register('/sw.js')).pushManager.getSubscription()) : null;
async function verLembretes() {
  $('lem-erro').textContent = '';
  try { const d = await api('lembretes'); chavePush = d.chave; $('lem-minutos').value = d.minutos; $('lem-resumo').value = d.resumo; } catch (e) { $('lem-erro').textContent = e.message; }
  const s = temPush && await inscricao().catch(() => null), negado = temPush && Notification.permission === 'denied';
  $('lem-iphone').hidden = temPush || !ehApple; $('lem-ligar').hidden = !temPush || !!s || negado; $('lem-teste').hidden = $('lem-desligar').hidden = !s;
  $('lem-texto').textContent = s ? '' : negado ? 'Bloqueados. Libere as notificações do Hub nos ajustes do aparelho.' : temPush ? '' : ehApple ? 'No iPhone, só funcionam pelo ícone na Tela de Início:' : 'Este navegador não aceita avisos. Tente Chrome, Edge ou Safari.';
  $('st-lembretes').textContent = s ? 'Ligados' : 'Desligados';
}
$('lem-ligar').onclick = e => enviar(e.currentTarget, $('lem-erro'), async () => {
  if (await Notification.requestPermission() !== 'granted') { await verLembretes(); throw new Error('Sem a sua permissão, o aparelho não mostra os avisos.'); }
  await inscricao(); const r = await navigator.serviceWorker.ready;
  const cru = atob(chavePush.replaceAll('-', '+').replaceAll('_', '/'));
  let s; try { s = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(cru, c => c.charCodeAt(0)) }); } catch { throw new Error('O navegador não conseguiu ligar os avisos. Feche, abra de novo e tente outra vez.'); }
  try { await api('aparelhos', 'POST', s.toJSON()); } catch (x) { await s.unsubscribe(); throw x; }
  await verLembretes();
});
$('lem-teste').onclick = e => { const b = e.currentTarget; enviar(b, $('lem-erro'), async () => { await api('aparelhos/teste', 'POST', { endpoint: (await inscricao())?.endpoint }); rotular(b, 'Teste enviado'); setTimeout(() => { rotular(b, 'Enviar um teste'); }, 4000); }); };
$('lem-desligar').onclick = e => enviar(e.currentTarget, $('lem-erro'), async () => { const s = await inscricao(); if (s) { await api('aparelhos', 'DELETE', { endpoint: s.endpoint }); await s.unsubscribe(); } await verLembretes(); });
const mudarLembrete = async d => { try { await api('lembretes', 'PUT', d); $('lem-erro').textContent = ''; } catch (x) { $('lem-erro').textContent = x.message; } };
$('lem-minutos').onchange = e => mudarLembrete({ minutos: +e.target.value }); $('lem-resumo').onchange = e => mudarLembrete({ resumo: e.target.value });

/* ---- senha e backup ---- */
$('f-senha').onsubmit = e => {
  e.preventDefault(); const b = e.target.querySelector('.forte');
  enviar(b, $('s-erro'), async () => { await api('senha', 'POST', { atual: $('s-atual').value, nova: $('s-nova').value }); e.target.reset(); b.textContent = 'Senha trocada'; setTimeout(() => { b.textContent = 'Trocar senha'; }, 4000); });
};
async function verBackup() {
  const q = s => new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(s * 1000));
  try {
    const d = await api('backup');
    $('bk-local').textContent = d.local ? q(d.local) : 'Saindo agora'; $('st-backup').textContent = d.erro ? 'Com erro' : d.local ? 'Em dia' : '';
    $('bk-fora').textContent = !d.temDestino ? 'Desligada' : d.erro ? `Falhou (${d.erro}). Tenta de novo a cada hora.` : q(d.fora);
    $('bk-fora').className = $('st-backup').className = d.erro ? 'erro' : '';
  } catch (e) { $('bk-local').textContent = e.message; }
}

async function verVersao() {
  try {
    const d = await api('versao'); $('versao').textContent = d.versao ? `Versão ${d.versao}` : '';
    $('aj-falha').hidden = !d.erro; $('aj-falha').textContent = d.erro ? `A atualização falhou e a versão anterior voltou. ${d.erro}` : '';
  } catch { $('versao').textContent = ''; }
}

/* ---- manter em dia ---- */
function conferir() {
  if (document.hidden || $('hub').hidden) return;
  const agora = iso(new Date()); if (agora !== hoje) { if (dia === hoje) { hoje = agora; irPara(agora); } else hoje = agora; }
  carregar();
}
setInterval(conferir, 60000); document.addEventListener('visibilitychange', conferir);
addEventListener('resize', acender); addEventListener('scroll', () => requestAnimationFrame(acender), { passive: true });

(async () => {
  try { const e = await api('estado'); tomAtual = e.tom || 'preto'; aplicarCor(e.cor); e.logado && !location.hash.includes('codigo=') ? abrirHub() : mostrarPorta(e.configurado); }
  catch (e) { mostrarPorta(true); $('porta-erro').textContent = e.message; }
})();
