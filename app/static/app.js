const $ = id => document.getElementById(id);
const h = (tag, props = {}, ...filhos) => { const e = Object.assign(document.createElement(tag), props); e.append(...filhos); return e; };
const p2 = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const data = s => new Date(+s.slice(0, 4), s.slice(5, 7) - 1, +s.slice(8, 10));
const mais = (s, n) => { const d = data(s); d.setDate(d.getDate() + n); return iso(d); };
const fmt = o => { const f = new Intl.DateTimeFormat('pt-BR', o); return s => f.format(data(s)); };
const longa = fmt({ weekday: 'long', day: 'numeric', month: 'long' }), curta = fmt({ weekday: 'short', day: 'numeric', month: 'short' });
const maiuscula = s => s[0].toUpperCase() + s.slice(1);

let hoje = iso(new Date()), dia = hoje, mes = hoje.slice(0, 7), eventos = [], agendas = [], pedido = 0, editando = null, hashCodigo = '';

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
function avisar(txt, fica) {
  clearTimeout(tempo); $('aviso').textContent = txt; $('aviso').hidden = !txt;
  if (txt && !fica) tempo = setTimeout(() => avisar(''), 4000);
}

/* ---- entrar ---- */
function mostrarPorta(configurado) {
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  eventos = []; $('grade').replaceChildren(); fundo.focos([]);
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
    history.replaceState(null, '', '/'); abrirHub();
  });
};
addEventListener('hashchange', () => { if (location.hash.includes('codigo=')) mostrarPorta(true); });
function abrirHub() { $('porta').hidden = true; $('hub').hidden = false; desenhar(); carregar(); }

/* ---- calendário ---- */
function limites() {
  const ini = mais(mes + '-01', -data(mes + '-01').getDay());
  const [a, m] = mes.split('-'), ultimo = iso(new Date(+a, +m, 0));
  const semanas = Math.ceil((data(mes + '-01').getDay() + +ultimo.slice(8)) / 7);
  return { ini, semanas, fim: mais(ini, semanas * 7) };
}
async function carregar(agora) {
  const n = ++pedido, { ini, fim } = limites();
  try {
    const d = await api(`eventos?de=${ini}&ate=${mais(fim, 21)}${agora ? '&agora=1' : ''}`);
    if (n !== pedido) return;
    ({ eventos, agendas } = d); if ($('aviso').dataset.rede) { delete $('aviso').dataset.rede; avisar(''); }
    desenhar(); listarAgendas();
  } catch (e) { if (n === pedido && !$('hub').hidden) { $('aviso').dataset.rede = 1; avisar(e.message, true); } }
}
const ultimoDia = e => { const f = e.fim.slice(0, 10); return !e.diaInteiro && e.fim.endsWith('T00:00') && f > e.inicio.slice(0, 10) ? mais(f, -1) : f; };
const noDia = s => eventos.filter(e => e.inicio.slice(0, 10) <= s && ultimoDia(e) >= s);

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
  fundo.focos([...document.querySelectorAll('.d')].flatMap(b => {
    const n = noDia(b.dataset.dia).length; if (!n) return [];
    const r = b.getBoundingClientRect();
    return [{ x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width * .9, h: r.height * .9, forca: Math.min(.3 + n * .1, .6) }];
  }));
}
function quando(e, q) {
  if (e.diaInteiro) return 'Dia todo';
  const a = e.inicio.slice(0, 10), b = ultimoDia(e);
  if (a === b) return e.inicio === e.fim ? e.inicio.slice(11) : `${e.inicio.slice(11)}\u2013${e.fim.slice(11)}`;
  return q === a ? `Desde ${e.inicio.slice(11)}` : q === b ? `Até ${e.fim.slice(11)}` : 'Dia todo';
}
function item(e, texto) {
  const t = h('strong', { textContent: e.titulo }); if (e.local) t.append(h('small', { textContent: e.local }));
  const b = h('button', { type: 'button', onclick: () => e.agenda === 'hub' ? abrirEvento(e) : verEvento(e) }, h('time', { textContent: texto }), t);
  b.dataset.cor = e.cor; return h('li', {}, b);
}
function desenharDia() {
  $('dia-titulo').textContent = (dia === hoje ? 'Hoje, ' : '') + (dia === hoje ? longa(dia) : maiuscula(longa(dia)));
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

/* ---- eventos ---- */
document.querySelectorAll('dialog').forEach(d => {
  d.querySelector('.fechar').onclick = () => d.close();
  if (d.id !== 'd-evento') d.addEventListener('click', e => { if (e.target === d) { const r = d.getBoundingClientRect(); if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) d.close(); } });
});
function verEvento(e) {
  $('ver-titulo').textContent = e.titulo;
  const a = e.inicio.slice(0, 10), b = ultimoDia(e);
  $('ver-quando').textContent = a === b ? `${maiuscula(longa(a))}, ${e.diaInteiro ? 'dia todo' : quando(e, a)}` : `De ${longa(a)}${e.diaInteiro ? '' : ' às ' + e.inicio.slice(11)} até ${longa(b)}${e.diaInteiro ? '' : ' às ' + e.fim.slice(11)}`;
  $('ver-local').textContent = e.local; $('ver-notas').textContent = e.notas;
  $('ver-origem').textContent = `Vem da agenda “${agendas.find(x => x.id === e.agenda)?.nome || ''}”. Para mudar, edite no app dela.`;
  $('d-ver').showModal();
}
function modoInteiro() { $('f-evento').classList.toggle('inteiro', $('ev-inteiro').checked); }
function abrirEvento(e) {
  editando = e?.id || null;
  const prox = new Date().getHours() + 1, h1 = dia === hoje && prox < 23 ? prox : 9;
  const s = e?.serie || { inicio: `${dia}T${p2(h1)}:00`, fim: `${dia}T${p2(h1 + 1)}:00` };
  $('ev-cab').textContent = e ? 'Editar evento' : 'Novo evento';
  $('ev-titulo').value = e?.titulo || ''; $('ev-inteiro').checked = !!e?.diaInteiro;
  $('ev-d1').value = s.inicio.slice(0, 10); $('ev-d2').value = s.fim.slice(0, 10);
  $('ev-h1').value = s.inicio.slice(11) || '09:00'; $('ev-h2').value = s.fim.slice(11) || '10:00';
  $('ev-repete').value = e?.repete || ''; $('ev-serie').hidden = !e?.repete;
  $('ev-local').value = e?.local || ''; $('ev-notas').value = e?.notas || ''; $('ev-erro').textContent = '';
  $('ev-apagar').hidden = !e; $('ev-apagar').textContent = 'Apagar'; delete $('ev-apagar').dataset.certeza;
  modoInteiro(); inicioAntes = lerInicio(); $('d-evento').showModal(); $('d-evento').scrollTop = 0; $('ev-titulo').focus();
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
$('novo').onclick = () => abrirEvento();
$('f-evento').onsubmit = e => {
  e.preventDefault();
  enviar(e.submitter || e.target.querySelector('.forte'), $('ev-erro'), async () => {
    const int = $('ev-inteiro').checked, j = (d, t) => $(d).value + (int ? '' : 'T' + $(t).value);
    await api('eventos' + (editando ? '/' + editando : ''), editando ? 'PUT' : 'POST', { titulo: $('ev-titulo').value, diaInteiro: int, inicio: j('ev-d1', 'ev-h1'), fim: j('ev-d2', 'ev-h2'), repete: $('ev-repete').value, local: $('ev-local').value, notas: $('ev-notas').value });
    $('d-evento').close(); avisar('Evento salvo.');
    const q = $('ev-d1').value; if (!editando && q !== dia) irPara(q); carregar();
  });
};
$('ev-apagar').onclick = e => {
  const b = e.currentTarget;
  if (!b.dataset.certeza) { b.dataset.certeza = 1; b.textContent = $('ev-serie').hidden ? 'Apagar mesmo?' : 'Apagar todas as datas?'; return; }
  enviar(b, $('ev-erro'), async () => { await api('eventos/' + editando, 'DELETE'); $('d-evento').close(); avisar('Evento apagado.'); carregar(); });
};

/* ---- cor do fundo ---- */
const CORES = { Menta: '#5fd2a7', Azul: '#62a8ff', Roxo: '#a98bff', Rosa: '#ff7eb6', Vermelho: '#ff6b5e', Laranja: '#ff9d4d', Amarelo: '#f2cf4a', Branco: '#e6e8e8' };
let corAtual, salvarCor;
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
  fundo.cor(c); $('cor-livre').value = escolhida;
  document.querySelectorAll('#cores button').forEach(b => b.setAttribute('aria-pressed', b.dataset.valor === escolhida));
  try { localStorage.cor = escolhida; } catch {}
}
function escolherCor(c) {
  aplicarCor(c); $('cor-erro').textContent = ''; clearTimeout(salvarCor);
  salvarCor = setTimeout(async () => { salvarCor = 0; try { await api('cor', 'PUT', { cor: c }); } catch (e) { $('cor-erro').textContent = 'A cor não foi salva. ' + e.message; } }, 400);
}
$('cores').append(...Object.entries(CORES).map(([nome, c]) => {
  const b = h('button', { type: 'button', textContent: nome, onclick: () => escolherCor(c) }); b.dataset.valor = c; b.style.setProperty('--c', c); return b;
}));
$('cor-livre').oninput = e => escolherCor(e.target.value);
$('abrir-cor').onclick = () => $('d-cor').showModal();
let guardada; try { guardada = localStorage.cor; } catch {}
aplicarCor(/^#[0-9a-f]{6}$/.test(guardada) ? guardada : CORES.Menta);

/* ---- conexões ---- */
function listarAgendas() {
  const ha = s => { const m = Math.round((Date.now() / 1000 - s) / 60); return m < 1 ? 'Lida agora' : m < 60 ? `Lida há ${m} min` : `Lida há ${Math.round(m / 60)} h`; };
  $('ag-lista').replaceChildren(...agendas.map(a => {
    const bola = h('i'); bola.dataset.cor = a.cor;
    const b = h('button', { type: 'button', textContent: 'Remover' });
    b.onclick = async () => {
      if (!b.dataset.certeza) { b.dataset.certeza = 1; b.textContent = 'Remover mesmo?'; b.classList.add('perigo'); return; }
      try { await api('agendas/' + a.id, 'DELETE'); } catch (e) { avisar(e.message); } carregar();
    };
    return h('li', {}, bola, h('div', {}, a.nome, h('small', { className: a.erro ? 'erro' : '', textContent: a.erro || ha(a.lido) })), b);
  }));
  $('ag-agora').hidden = !agendas.length;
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
  $('ag-trazer').open = !agendas.length; $('ag-erro').textContent = ''; listarAgendas(); $('d-agendas').showModal(); $('d-agendas').scrollTop = 0;
  $('feed-copiar').textContent = 'Copiar o link'; $('feed-trocar').textContent = 'Trocar o link'; delete $('feed-trocar').dataset.certeza;
  try { ligarFeed(await api('feed')); } catch {}
};
$('f-agenda').onsubmit = e => {
  e.preventDefault();
  enviar(e.target.querySelector('.forte'), $('ag-erro'), async () => {
    await api('agendas', 'POST', { url: $('ag-url').value, nome: $('ag-nome').value, cor: document.querySelector('[name=cor]:checked').value });
    e.target.reset(); await carregar(); $('ag-trazer').open = false; $('d-agendas').scrollTop = 0;
  });
};
$('feed-copiar').onclick = async e => {
  const b = e.currentTarget;
  try { await navigator.clipboard.writeText(b.dataset.link); b.textContent = 'Link copiado'; } catch { prompt('Copie o link:', b.dataset.link); }
};
$('feed-trocar').onclick = async e => {
  const b = e.currentTarget;
  if (!b.dataset.certeza) { b.dataset.certeza = 1; b.textContent = 'Trocar mesmo? Será preciso assinar de novo'; return; }
  try { ligarFeed(await api('feed', 'POST')); b.textContent = 'Link trocado'; } catch (x) { b.textContent = x.message; } delete b.dataset.certeza;
};
$('ag-agora').onclick = async e => { const b = e.currentTarget; b.disabled = true; b.textContent = 'Atualizando…'; await carregar(true); b.disabled = false; b.textContent = 'Atualizar agora'; };
$('sair').onclick = async () => { try { await api('sair', 'POST'); mostrarPorta(true); } catch (e) { $('d-agendas').close(); avisar(e.message); } };

/* ---- manter em dia ---- */
function conferir() {
  if (document.hidden || $('hub').hidden) return;
  const agora = iso(new Date()); if (agora !== hoje) { if (dia === hoje) { hoje = agora; irPara(agora); } else hoje = agora; }
  carregar();
}
setInterval(conferir, 60000); document.addEventListener('visibilitychange', conferir);
addEventListener('resize', acender); addEventListener('scroll', () => requestAnimationFrame(acender), { passive: true });

(async () => {
  try { const e = await api('estado'); aplicarCor(e.cor); e.logado && !location.hash.includes('codigo=') ? abrirHub() : mostrarPorta(e.configurado); }
  catch (e) { mostrarPorta(true); $('porta-erro').textContent = e.message; }
})();
