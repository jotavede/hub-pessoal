// Entende frases como "dentista sexta 14h". Com data ou hora vira evento; sem nada disso, tarefa.
(function (raiz) {
  const DIAS = ['domingo', 'segunda', 'ter[cç]a', 'quarta', 'quinta', 'sexta', 's[aá]bado'];
  const MESES = ['janeiro', 'fevereiro', 'mar[cç]o', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const p2 = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const re = s => new RegExp(`(?<![\\p{L}\\d/:])(?:${s})(?![\\p{L}\\d])`, 'iu');
  const somar = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const DIA = `(${DIAS.join('|')})(?:-feira| feira)?`, NAO_DIA = '(?!\\s+(?:via|parte|vez|fase|chance|op[cç][aã]o))';
  const HORA = '(\\d{1,2})(?:\\s?h(?:oras?)?|:)?(\\d{2})?', PERIODO = '(?:\\s+(?:da|de)\\s+(manh[aã]|tarde|noite|madrugada))?';

  // "até sexta", "prazo 10/01", "vence dia 10": tarefa com prazo. "18h até 22h" continua sendo a duração de um evento
  const QUANDO = `(?:(?:[aà]s?|o|n[ao]|em|dia|pr[oó]xim[ao]) )*(?:hoje|amanh[aã]|depois de amanh[aã]|(?:${DIAS.join('|')})(?!\\p{L})|\\d{1,2}(?:/\\d|\\s?h|:\\d|[ºo]? de (?:${MESES.join('|')}))|meio[- ]dia|meia[- ]noite)|(?:o |no )?dia \\d`;
  const PRAZO = new RegExp(`^(.*?)(?<![\\p{L}\\d])(?:com prazo|prazo|vence|at[eé])(?: at[eé]| para| em)?:? (?=${QUANDO})(.*)$`, 'iu');
  function entender(frase, agora = new Date()) {
    const m = PRAZO.exec(frase.trim()), faixa = m && /\d{1,2}$/.test(m[1].trim()) && /^(?:[aà]s? )?\d{1,2}(?:\s?h|:)/i.test(m[2]);
    if (m && !faixa && ler(m[1], agora).tipo === 'tarefa') {
      const r = ler(`${m[1]} ${m[2]}`, agora);
      if (r.inicio || r.prazo) {
        let p = r.inicio || r.prazo; if (p.endsWith('T00:00')) p = iso(new Date(new Date(p) - 1)) + 'T23:59';   // até meia-noite é o fim do dia
        return { tipo: 'tarefa', titulo: r.titulo, prazo: p, ...(r.repete && { repete: r.repete }) };
      }
    }
    return ler(frase, agora);
  }
  function ler(frase, agora) {
    let t = ` ${frase.trim()} `, dia = null, hora = null, fim = null, duracao = 60, repete = '', semana = false;
    const hoje = somar(agora, 0);
    const tirar = (padrao, fn) => { const m = re(padrao).exec(t); if (!m || fn(m) === false) return false; t = t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length); return true; };
    const qualDia = nome => DIAS.findIndex(d => new RegExp(`^${d}$`, 'i').test(nome));
    const proximo = n => { semana = true; return somar(hoje, (n - hoje.getDay() + 7) % 7); };
    const data = (d, m, a) => {                              // recusa 31/02 e passa datas vencidas para a frente
      const ano = a ? (+a < 100 ? 2000 + +a : +a) : hoje.getFullYear();
      let r = new Date(ano, m, d); if (r.getDate() !== +d || r.getMonth() !== m) return null;
      if (!a && r < hoje) r = new Date(ano + 1, m, d); return r;
    };
    const doMes = d => { for (let i = 0; i < 12; i++) { const r = new Date(hoje.getFullYear(), hoje.getMonth() + i, d); if (r.getDate() === d && r >= hoje) return r; } };
    // hora solta de 1 a 5 é da tarde ("dentista 3h"); "03:00" ou "3h da manhã" fica como está
    const lerHora = (h, m, periodo, cru) => {
      h = +h; m = +(m || 0); if (h > 23 || m > 59) return null;
      if (/tarde|noite/i.test(periodo || '')) { if (h < 12) h += 12; }
      else if (!periodo && h >= 1 && h <= 5 && !/^0/.test(cru)) h += 12;
      return h * 60 + m;
    };

    // repetição
    tirar('(?:todos? (?:os )?)?dias? [uú]t(?:il|eis)|(?:de )?segunda (?:a|[aà]|at[eé]) sexta', () => { repete = 'UTEIS'; }) ||
    tirar('tod[ao]s?(?: os?)?(?: m[eê]s(?:es)?,?)?(?: no)? dia (\\d{1,2})(?!\\s?h|:|/|\\d|\\s+d[ae]\\s)', m => { const d = +m[1]; if (!d || d > 31) return false; repete = 'MONTHLY'; dia = doMes(d); }) ||
    tirar('todos? os dias|todo dia|diariamente', () => { repete = 'DAILY'; }) ||
    tirar(`tod[ao]s?(?: [ao]s)? (${DIAS.join('|')})s?(?:[- ]feiras?)?`, m => { repete = 'WEEKLY'; dia = proximo(qualDia(m[1])); }) ||
    tirar('toda semana', () => { repete = 'WEEKLY'; }) || tirar('todos os meses|todo m[eê]s', () => { repete = 'MONTHLY'; }) ||
    tirar('todos os anos|todo ano', () => { repete = 'YEARLY'; });

    // "daqui a 20 min", "em 2 horas", "em 3 dias"
    tirar('(?:em|daqui a|daqui) (\\d{1,3}|uma?|meia) ?(minutos?|mins?|horas?|h|dias?|semanas?)', m => {
      const n = /^uma?$/i.test(m[1]) ? 1 : /meia/i.test(m[1]) ? .5 : +m[1];
      if (/^(d|s)/i.test(m[2])) { if (n < 1) return false; dia = somar(hoje, n * (/^s/i.test(m[2]) ? 7 : 1)); return; }
      const q = new Date(agora.getTime() + n * (/^m/i.test(m[2]) ? 1 : 60) * 60000); dia = somar(q, 0); hora = q.getHours() * 60 + q.getMinutes();
    });
    // "por 2h", "por 30 min"
    tirar('(?:por|durante) (\\d{1,3}) ?(minutos?|mins?|horas?|h)(\\d{2})?', m => { duracao = /^m/i.test(m[2]) ? +m[1] : +m[1] * 60 + +(m[3] || 0); if (!duracao) duracao = 60; });

    // data
    if (!dia) {
      tirar('depois de amanh[aã]', () => { dia = somar(hoje, 2); }) || tirar('amanh[aã]', () => { dia = somar(hoje, 1); }) || tirar('hoje', () => { dia = hoje; }) ||
      tirar('(?:(?:no )?dia |em )?(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?', m => (dia = data(m[1], m[2] - 1, m[3])) ? undefined : false) ||
      tirar(`(?:(?:no )?dia |em )?(\\d{1,2})[ºo]? de (${MESES.join('|')})(?: de (\\d{4}))?`, m => (dia = data(m[1], MESES.findIndex(x => new RegExp(`^${x}$`, 'i').test(m[2])), m[3])) ? undefined : false) ||
      tirar('(?:no )?dia (\\d{1,2})', m => {
        for (let i = 0; i < 3; i++) { const r = new Date(hoje.getFullYear(), hoje.getMonth() + i, m[1]); if (r.getDate() === +m[1] && r >= hoje) { dia = r; return; } }
        return false;
      }) ||
      tirar(`(?:n?[ao] |pr[oó]xim[ao] )*${DIA}(\\s+que vem)?${NAO_DIA}`, m => { dia = proximo(qualDia(m[1])); if (m[2] && +dia === +hoje) dia = somar(dia, 7); });
    }
    // hora
    if (hora === null) {
      const faixa = m => {
        let b = lerHora(m[3], m[4], m[5], '0'); let a = lerHora(m[1], m[2], '', m[1]);
        if (a === null || b === null) return false;
        if (m[5] && a + 720 < b && /tarde|noite/i.test(m[5]) && +m[1] <= +m[3]) a += 720;
        if (b <= a && b < 720 && b + 720 > a) b += 720;         // "das 2 às 4", "9h às 3h"
        hora = a; fim = b <= a ? b + 1440 : b;
      };
      const H = '(\\d{1,2})(?:\\s?h(?:oras?)?(\\d{2})?|:(\\d{2}))';
      tirar(`(?:das |de )${HORA} (?:[aà]s|at[eé](?: [aà]s)?|a) ${HORA}${PERIODO}`, faixa) ||
      tirar(`(?:[aà]s )?${H} ?(?:-|–|[aà]s|at[eé](?: [aà]s)?|a) ?${H}${PERIODO}`, m => faixa([0, m[1], m[2] || m[3], m[4], m[5] || m[6], m[7]])) ||
      tirar('(?:ao? )?meio[- ]dia(?: e meia)?', m => { hora = /meia$/i.test(m[0]) ? 750 : 720; }) ||
      tirar('(?:[aà] )?meia[- ]noite', () => { hora = 1440; }) ||
      tirar(`(?:[aà]s? |pelas )?${H}${PERIODO}`, m => { const x = lerHora(m[1], m[2] || m[3], m[4], m[1]); if (x === null) return false; hora = x; }) ||
      tirar(`às (\\d{1,2})${PERIODO}`, m => { const x = lerHora(m[1], 0, m[2], m[1]); if (x === null) return false; hora = x; });
    }

    let titulo = t.replace(/\s+/g, ' ').trim();
    for (let antes; antes !== titulo;) { antes = titulo; titulo = titulo.replace(/^[\s,;:–-]+|[\s,;:–-]+$/g, '').replace(/\s(?:[aà]s?|em|n[ao]|de|d[ao]|dia|para|pra|at[eé])$/iu, ''); }
    if (titulo) titulo = titulo[0].toUpperCase() + titulo.slice(1);
    if (!dia && hora === null && !repete) return { tipo: 'tarefa', titulo };
    const minAgora = agora.getHours() * 60 + agora.getMinutes();
    if (!dia) dia = hora !== null && hora < minAgora ? somar(hoje, 1) : hoje;
    else if (semana && +dia === +hoje && hora !== null && hora < minAgora) dia = somar(dia, 7);
    // repetição sem hora é rotina ("lixo toda terça"); aniversários continuam no calendário
    if (repete === 'UTEIS') while (dia.getDay() % 6 === 0) dia = somar(dia, 1);
    if (repete && (hora === null && repete !== 'YEARLY' || repete === 'UTEIS')) return { tipo: 'tarefa', titulo, prazo: iso(dia) + (hora === null ? '' : `T${p2(Math.floor(hora / 60) % 24)}:${p2(hora % 60)}`), repete };
    if (hora === null) return { tipo: 'evento', titulo, diaInteiro: true, inicio: iso(dia), fim: iso(dia), repete };
    if (fim === null) fim = hora + duracao;
    const em = m => `${iso(somar(dia, Math.floor(m / 1440)))}T${p2(Math.floor(m / 60) % 24)}:${p2(m % 60)}`;
    return { tipo: 'evento', titulo, diaInteiro: false, inicio: em(hora), fim: em(fim), repete };
  }
  raiz.entender = entender;
})(typeof window === 'undefined' ? globalThis : window);
