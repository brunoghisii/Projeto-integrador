/* ============================================================
   alertas-horario.js — Avisos de consulta perto do horário ou atrasada
   Mesmo arquivo em Profissional/assets e Paciente/assets (mantenha iguais).
   - Faixa no topo da página (âmbar = está chegando a hora, vermelho claro = atrasada)
   - Destaca na agenda os itens com atributo data-alerta-id="<id_agendamento>"
   - Notificação do navegador/PC, só se o usuário permitir (botão "Ativar")
   Só funciona com o site aberto em alguma aba (não há push no servidor).
   ============================================================ */
(function () {
  'use strict';

  const ANTES_MIN = 15;        // aviso "está chegando a hora"
  const TOLERANCIA_MIN = 10;   // depois do início, ainda "no horário"
  const TICK_MS = 30 * 1000;   // recalcula a situação
  const BUSCA_MS = 5 * 60 * 1000; // busca as consultas de novo

  const ehPaciente = typeof listarAgendamentosPaciente === 'function' && typeof getPacienteToken === 'function';
  const ehProfissional = !ehPaciente && typeof listarAgendamentos === 'function' && typeof getToken === 'function';
  if (!ehPaciente && !ehProfissional) return;

  const PERFIL = ehPaciente ? 'paciente' : 'profissional';
  const LINK_AGENDA = ehPaciente ? '../minhas-consultas/index.html' : '../agendados/index.html';
  const PAGINA_AGENDA = ehPaciente ? 'minhas-consultas' : 'agendados';
  const CHAVE_RECUSA = `alertaHorario:${PERFIL}:recusou`;
  const CHAVE_FECHADOS = `alertaHorario:${PERFIL}:fechados`;
  const CHAVE_NOTIFICADOS = `alertaHorario:${PERFIL}:notificados`;

  let consultasHoje = [];
  let ultimaBusca = 0;
  let buscando = false;

  // ─── utilitários ─────────────────────────────────────────
  function temSessao() {
    try { return ehPaciente ? !!getPacienteToken() : !!getToken(); } catch { return false; }
  }

  function naPaginaDaAgenda() {
    try { return decodeURIComponent(location.pathname).toLowerCase().includes(`/${PAGINA_AGENDA}/`); } catch { return false; }
  }

  function hojeLocal() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function lerJSON(chave, padrao) {
    try { return JSON.parse(localStorage.getItem(chave) || 'null') ?? padrao; } catch { return padrao; }
  }
  function gravarJSON(chave, valor) {
    try { localStorage.setItem(chave, JSON.stringify(valor)); } catch { /* armazenamento bloqueado */ }
  }

  // Guarda só as marcas de hoje, para não crescer sem limite.
  function marcasDeHoje(chave) {
    const dados = lerJSON(chave, {});
    return dados && dados.dia === hojeLocal() && Array.isArray(dados.itens) ? dados.itens : [];
  }
  function adicionarMarca(chave, marca) {
    const itens = marcasDeHoje(chave);
    if (!itens.includes(marca)) itens.push(marca);
    gravarJSON(chave, { dia: hojeLocal(), itens });
  }

  function inicioDaConsulta(c) {
    const h = String(c.horario || '').slice(0, 5);
    if (!/^\d{2}:\d{2}$/.test(h)) return null;
    const [ano, mes, dia] = hojeLocal().split('-').map(Number);
    const [hh, mm] = h.split(':').map(Number);
    return new Date(ano, mes - 1, dia, hh, mm, 0, 0);
  }

  // 'proxima' | 'agora' | 'atrasada' | null
  function situacao(c, agora) {
    const inicio = inicioDaConsulta(c);
    if (!inicio) return null;
    const difMin = (agora - inicio) / 60000;
    if (difMin < -ANTES_MIN) return null;
    if (difMin < 0) return 'proxima';
    if (difMin < TOLERANCIA_MIN) return 'agora';
    return 'atrasada';
  }

  function minutosTexto(min) {
    const m = Math.max(1, Math.round(Math.abs(min)));
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60), r = m % 60;
    return r ? `${h}h${String(r).padStart(2, '0')}` : `${h}h`;
  }

  // Texto na página (pode ter o nome do paciente: só quem está logado vê).
  function textoPagina(c, sit, agora) {
    const hora = String(c.horario).slice(0, 5);
    const dif = (agora - inicioDaConsulta(c)) / 60000;
    if (ehPaciente) {
      if (sit === 'proxima') return `Sua consulta das ${hora} começa em ${minutosTexto(dif)}.`;
      if (sit === 'agora') return `Sua consulta das ${hora} está no horário. A Luana está te aguardando.`;
      return `Sua consulta das ${hora} está atrasada (${minutosTexto(dif)}). Se não conseguir ir, fale com a Luana.`;
    }
    const nome = c.nome_paciente || 'paciente';
    if (sit === 'proxima') return `Consulta de ${nome} às ${hora} começa em ${minutosTexto(dif)}.`;
    if (sit === 'agora') return `Consulta de ${nome} às ${hora} está no horário.`;
    return `Consulta de ${nome} às ${hora} está atrasada (${minutosTexto(dif)}) e ainda não foi finalizada.`;
  }

  // Texto da notificação do PC: aparece fora do site (tela de bloqueio, central de
  // notificações), então não leva nome do paciente nem dado de saúde.
  function textoNotificacao(c, sit) {
    const hora = String(c.horario).slice(0, 5);
    if (sit === 'proxima') return { titulo: 'Consulta chegando', corpo: `Consulta das ${hora} começa em breve.` };
    if (sit === 'agora') return { titulo: 'Hora da consulta', corpo: `A consulta das ${hora} está no horário.` };
    return {
      titulo: 'Consulta atrasada',
      corpo: ehPaciente ? `Sua consulta das ${hora} já passou do horário.` : `A consulta das ${hora} passou do horário e não foi finalizada.`,
    };
  }

  // ─── busca ───────────────────────────────────────────────
  async function buscarConsultas(forcar) {
    if (buscando || !temSessao()) return;
    if (!forcar && Date.now() - ultimaBusca < BUSCA_MS) return;
    buscando = true;
    try {
      const hoje = hojeLocal();
      const lista = ehPaciente
        ? (await listarAgendamentosPaciente()) || []
        : (await listarAgendamentos({ data: hoje, status: 'Confirmado' })) || [];
      // O servidor do profissional já filtra pelo dia; o do paciente devolve tudo.
      consultasHoje = lista
        .filter(c => c && c.status === 'Confirmado' && (!ehPaciente || String(c.data_consulta || '').slice(0, 10) === hoje))
        .map(c => ({ ...c, _dia: hoje }));
      ultimaBusca = Date.now();
    } catch { /* sem conexão: tenta de novo no próximo ciclo */ } finally {
      buscando = false;
    }
  }

  // ─── interface ───────────────────────────────────────────
  function injetarEstilo() {
    if (document.getElementById('alerta-horario-css')) return;
    const css = document.createElement('style');
    css.id = 'alerta-horario-css';
    css.textContent = `
      .alerta-horario-area{display:flex;flex-direction:column;gap:8px;margin:0 0 16px}
      .alerta-horario{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 14px;border-radius:10px;
        font-family:'Poppins',sans-serif;font-size:.85rem;line-height:1.35;border:1px solid}
      .alerta-horario .material-symbols-outlined{font-size:20px}
      .alerta-horario-texto{flex:1;min-width:180px}
      .alerta-horario.atrasada{background:#FEF2F2;border-color:#FECACA;color:#991B1B}
      .alerta-horario.proxima,.alerta-horario.agora{background:#FFFBEB;border-color:#FDE68A;color:#92400E}
      .alerta-horario.permissao{background:#F0FDF4;border-color:#BBF7D0;color:#065F46}
      .alerta-horario a{color:inherit;font-weight:600}
      .alerta-horario button{font:inherit;font-size:.8rem;border-radius:8px;padding:5px 10px;cursor:pointer;border:1px solid currentColor;background:transparent;color:inherit}
      .alerta-horario button.primario{background:#046C4E;border-color:#046C4E;color:#fff}
      .alerta-horario button.fechar{border:none;font-size:1.1rem;padding:0 4px;line-height:1}
      [data-alerta-id].alerta-atrasada,[data-alerta-id].alerta-atrasada>td{background:#FEF2F2 !important}
      [data-alerta-id].alerta-atrasada{box-shadow:inset 4px 0 0 #F87171}
      [data-alerta-id].alerta-proxima,[data-alerta-id].alerta-proxima>td{background:#FFFBEB !important}
      [data-alerta-id].alerta-proxima{box-shadow:inset 4px 0 0 #FBBF24}
      .alerta-tag{display:inline-block;margin-left:6px;padding:1px 8px;border-radius:999px;font-size:.7rem;font-weight:600;vertical-align:middle}
      .alerta-tag.atrasada{background:#FEE2E2;color:#B91C1C}
      .alerta-tag.proxima{background:#FEF3C7;color:#92400E}
      @media print{.alerta-horario-area,.alerta-tag{display:none !important}}
    `;
    document.head.appendChild(css);
  }

  function obterArea() {
    let area = document.getElementById('alerta-horario-area');
    if (area) return area;
    area = document.createElement('div');
    area.id = 'alerta-horario-area';
    area.className = 'alerta-horario-area';
    area.setAttribute('role', 'status');
    area.setAttribute('aria-live', 'polite');
    const main = document.querySelector('.main-content') || document.querySelector('main');
    if (main) {
      const primeiro = main.firstElementChild;
      const ehCabecalho = primeiro && (primeiro.tagName === 'HEADER' || /header|topo|top-bar/i.test(primeiro.className || ''));
      if (ehCabecalho) primeiro.insertAdjacentElement('afterend', area);
      else main.prepend(area);
    } else {
      area.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:9999;width:min(560px,calc(100% - 32px))';
      document.body.appendChild(area);
    }
    return area;
  }

  function criarAlerta(classe, icone, texto) {
    const div = document.createElement('div');
    div.className = `alerta-horario ${classe}`;
    const ic = document.createElement('span');
    ic.className = 'material-symbols-outlined';
    ic.setAttribute('aria-hidden', 'true');
    ic.textContent = icone;
    const t = document.createElement('span');
    t.className = 'alerta-horario-texto';
    t.textContent = texto;
    div.append(ic, t);
    return div;
  }

  function podeNotificar() {
    return 'Notification' in window && window.isSecureContext;
  }

  function convitePermissao() {
    if (!podeNotificar() || Notification.permission !== 'default') return null;
    if (localStorage.getItem(CHAVE_RECUSA) === '1') return null;
    const div = criarAlerta('permissao', 'notifications', 'Quer receber um aviso no computador quando a consulta estiver chegando ou atrasada?');
    const ativar = document.createElement('button');
    ativar.type = 'button';
    ativar.className = 'primario';
    ativar.textContent = 'Ativar notificações';
    ativar.addEventListener('click', async () => {
      ativar.disabled = true;
      try {
        const r = await Notification.requestPermission();
        if (r === 'granted') { if (typeof showNotification === 'function') showNotification('Notificações ativadas.'); }
        else if (typeof showNotification === 'function') showNotification('Notificações não ativadas. Você ainda verá os avisos no site.', 'warning');
      } catch { /* navegador antigo */ }
      atualizar();
    });
    const agoraNao = document.createElement('button');
    agoraNao.type = 'button';
    agoraNao.textContent = 'Agora não';
    agoraNao.addEventListener('click', () => {
      try { localStorage.setItem(CHAVE_RECUSA, '1'); } catch { /* ignora */ }
      atualizar();
    });
    div.append(ativar, agoraNao);
    return div;
  }

  function notificar(c, sit) {
    if (!podeNotificar() || Notification.permission !== 'granted') return;
    const marca = `${c.id_agendamento}:${sit}`;
    if (marcasDeHoje(CHAVE_NOTIFICADOS).includes(marca)) return; // já avisou (vale para todas as abas)
    adicionarMarca(CHAVE_NOTIFICADOS, marca);
    const { titulo, corpo } = textoNotificacao(c, sit);
    try {
      const n = new Notification(titulo, { body: corpo, tag: `alerta-horario-${PERFIL}-${marca}`, requireInteraction: sit === 'atrasada' });
      n.onclick = () => {
        window.focus();
        if (!naPaginaDaAgenda()) {
          location.href = LINK_AGENDA;
        }
        n.close();
      };
    } catch { /* alguns celulares só aceitam notificação via service worker */ }
  }

  function marcarAgenda(estados) {
    document.querySelectorAll('[data-alerta-id]').forEach(el => {
      const sit = estados.get(String(el.getAttribute('data-alerta-id')));
      const classe = sit === 'atrasada' ? 'atrasada' : (sit === 'proxima' || sit === 'agora') ? 'proxima' : null;
      el.classList.toggle('alerta-atrasada', classe === 'atrasada');
      el.classList.toggle('alerta-proxima', classe === 'proxima');
      // Etiqueta curta no lugar indicado (ou no próprio item).
      const alvo = el.querySelector('[data-alerta-tag]') || el.querySelector('td') || el;
      let tag = alvo.querySelector(':scope > .alerta-tag');
      if (!classe) { if (tag) tag.remove(); return; }
      if (!tag) { tag = document.createElement('span'); alvo.appendChild(tag); }
      tag.className = `alerta-tag ${classe}`;
      tag.textContent = sit === 'atrasada' ? 'Atrasada' : sit === 'agora' ? 'No horário' : 'Em breve';
    });
  }

  function atualizar() {
    if (!temSessao()) return;
    injetarEstilo();
    const agora = new Date();
    const fechados = marcasDeHoje(CHAVE_FECHADOS);
    const estados = new Map();
    const alertas = [];

    // Virou o dia com a página aberta: descarta as de ontem até a próxima busca.
    if (consultasHoje.some(c => c._dia !== hojeLocal())) { consultasHoje = []; ultimaBusca = 0; }

    consultasHoje
      .slice()
      .sort((a, b) => String(a.horario).localeCompare(String(b.horario)))
      .forEach(c => {
        const sit = situacao(c, agora);
        if (!sit) return;
        estados.set(String(c.id_agendamento), sit);
        notificar(c, sit);
        const marca = `${c.id_agendamento}:${sit}`;
        if (fechados.includes(marca)) return;
        const div = criarAlerta(sit, sit === 'atrasada' ? 'schedule' : 'alarm', textoPagina(c, sit, agora));
        if (!naPaginaDaAgenda()) {
          const link = document.createElement('a');
          link.href = LINK_AGENDA;
          link.textContent = ehPaciente ? 'Ver minhas consultas' : 'Ver agenda';
          div.appendChild(link);
        }
        const fechar = document.createElement('button');
        fechar.type = 'button';
        fechar.className = 'fechar';
        fechar.setAttribute('aria-label', 'Fechar aviso');
        fechar.textContent = '×';
        fechar.addEventListener('click', () => { adicionarMarca(CHAVE_FECHADOS, marca); atualizar(); });
        div.appendChild(fechar);
        alertas.push(div);
      });

    const area = obterArea();
    area.replaceChildren();
    if (alertas.length) {
      const convite = convitePermissao();
      if (convite) area.appendChild(convite);
      alertas.forEach(a => area.appendChild(a));
    } else if (consultasHoje.length) {
      // Tem consulta hoje: oferece ativar antes da hora chegar.
      const convite = convitePermissao();
      if (convite) area.appendChild(convite);
    }
    area.hidden = area.childElementCount === 0;
    marcarAgenda(estados);
  }

  async function ciclo(forcar) {
    await buscarConsultas(forcar);
    atualizar();
  }

  // Páginas da agenda chamam isto depois de redesenhar a lista (ex.: após finalizar).
  window.AlertasHorario = {
    atualizar: () => ciclo(true),
    reaplicar: () => atualizar(),
  };

  function iniciar() {
    if (!temSessao()) return;
    ciclo(true);
    setInterval(() => ciclo(false), TICK_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) ciclo(false); });
    // Redesenhos da agenda: reaplica o destaque sem buscar de novo.
    new MutationObserver(muts => {
      if (muts.some(m => [...m.addedNodes].some(n => n.nodeType === 1 && (n.matches?.('[data-alerta-id]') || n.querySelector?.('[data-alerta-id]'))))) {
        atualizar();
      }
    }).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
