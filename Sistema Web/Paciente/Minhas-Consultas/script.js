// Minhas Consultas (paciente): mesmo modelo do Histórico da profissional.
// Lista de consultas à esquerda; ao clicar, abre à direita o atendimento
// (trâmites trocados entre paciente e profissional) e o campo de resposta.

let consultasPaciente = [];
let sessoesPaciente = [];
let tramitesPaciente = [];
let consultaPendenteSelecionada = null;
let consultaSelecionada = null;
let filtroMesAno = '';
let filtroStatus = 'todas';

function gerenciarMenuMobile() {
  const openBtn = document.getElementById('open-menu-btn');
  const closeBtn = document.getElementById('close-menu-btn');
  const sidebar = document.getElementById('mobile-sidebar');
  const backdrop = document.getElementById('menu-backdrop');
  if (!openBtn || !sidebar || !backdrop) return;
  openBtn.addEventListener('click', () => { sidebar.classList.add('open'); backdrop.classList.add('active'); });
  const fechar = () => { sidebar.classList.remove('open'); backdrop.classList.remove('active'); };
  if (closeBtn) closeBtn.addEventListener('click', fechar);
  backdrop.addEventListener('click', fechar);
}

// ─── Formatação ───────────────────────────────────────────────────

function formatarDataBR(dataISO) {
  if (!dataISO) return '';
  const p = String(dataISO).substring(0, 10).split('-');
  return `${p[2]}/${p[1]}/${p[0]}`;
}

function formatarHorario(h) {
  return h ? String(h).substring(0, 5) : '';
}

function formatarDataHoraBR(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function escaparHtml(texto) {
  return String(texto ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const DIAS_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

function diaDaSemana(dataISO) {
  const d = new Date(`${String(dataISO).substring(0, 10)}T12:00:00`);
  return isNaN(d) ? '' : DIAS_SEMANA[d.getDay()];
}

// "[Atendimento: Fisioterapia] texto" -> { tipo, texto }
function separarObservacao(obs) {
  const m = String(obs || '').match(/^\[Atendimento:\s*([^\]]*)\]\s*(.*)$/s);
  return m ? { tipo: m[1].trim(), texto: m[2].trim() } : { tipo: '', texto: String(obs || '').trim() };
}

// ─── Status ───────────────────────────────────────────────────────

// Negada pela profissional: no banco é 'Cancelado' com negado = true.
function ehNegada(c) {
  return c && c.status === 'Cancelado' && (c.negado === true || c.negado === 't');
}

function statusInfo(c) {
  if (ehNegada(c)) return { label: 'Negada', cls: 'badge-cancelada' };
  const map = {
    Agendado:   { label: 'Aguardando aprovação', cls: 'badge-aguardando' },
    Pendente:   { label: 'Aguardando ajuste',    cls: 'badge-pendente' },
    Confirmado: { label: 'Confirmada',           cls: 'badge-andamento' },
    Finalizado: { label: 'Finalizada',           cls: 'badge-finalizada' },
    Cancelado:  { label: 'Cancelada',            cls: 'badge-cancelada' },
  };
  return map[c.status] || { label: c.status, cls: 'badge-aguardando' };
}

// ─── Atendimento (trâmites visíveis ao paciente) ──────────────────

const TIPOS_ATENDIMENTO = {
  em_analise:        { label: 'Em análise',                     icon: 'hourglass_top', cls: 'tramite-analise' },
  mais_informacoes:  { label: 'Precisamos de mais informações', icon: 'help',          cls: 'tramite-info' },
  concluido:         { label: 'Atendimento concluído',          icon: 'task_alt',      cls: 'tramite-concluido' },
  resposta_paciente: { label: 'Sua mensagem',                   icon: 'person',        cls: 'tramite-paciente' },
  negado:            { label: 'Solicitação negada',             icon: 'block',         cls: 'tramite-negado' },
};

// Só tipos liberados ao paciente (segunda barreira, além do servidor), em ordem cronológica.
function tramitesDaConsulta(idAgendamento) {
  return tramitesPaciente
    .filter(t => String(t.id_agendamento) === String(idAgendamento) && TIPOS_ATENDIMENTO[t.tipo])
    .sort((a, b) => new Date(a.criado_em) - new Date(b.criado_em) || a.numero_tramite - b.numero_tramite);
}

function aguardandoResposta(c) {
  const lista = tramitesDaConsulta(c.id_agendamento);
  const ultimo = lista[lista.length - 1];
  return !!ultimo && ultimo.tipo === 'mais_informacoes' && ['Agendado', 'Pendente', 'Confirmado'].includes(c.status);
}

function precisaDeVoce(c) {
  return c.status === 'Pendente' || ehNegada(c) || aguardandoResposta(c);
}

function getSessaoDaConsulta(agendamentoId) {
  return sessoesPaciente.find(s => s.id_agendamento == agendamentoId) || null;
}

// ─── Lista (painel esquerdo) ──────────────────────────────────────

function consultasFiltradas() {
  // Canceladas comuns ficam fora; as negadas aparecem (o paciente decide o que fazer).
  let lista = consultasPaciente.filter(c => c.status !== 'Cancelado' || ehNegada(c));
  if (filtroMesAno) lista = lista.filter(c => String(c.data_consulta).substring(0, 7) === filtroMesAno);
  if (filtroStatus === 'acao') lista = lista.filter(precisaDeVoce);
  if (filtroStatus === 'abertas') lista = lista.filter(c => ['Agendado', 'Pendente', 'Confirmado'].includes(c.status));
  if (filtroStatus === 'finalizadas') lista = lista.filter(c => c.status === 'Finalizado');
  // Mais recentes primeiro; as que precisam do paciente no topo.
  return lista.sort((a, b) =>
    (precisaDeVoce(b) - precisaDeVoce(a)) ||
    String(b.data_consulta).localeCompare(String(a.data_consulta)) ||
    String(b.horario).localeCompare(String(a.horario)));
}

function renderizarLista() {
  const container = document.getElementById('lista-items');
  if (!container) return;
  const lista = consultasFiltradas();

  const resultadoEl = document.getElementById('filtro-resultado');
  if (resultadoEl) {
    resultadoEl.textContent = filtroMesAno || filtroStatus !== 'todas'
      ? `${lista.length} consulta${lista.length !== 1 ? 's' : ''}`
      : '';
  }

  container.replaceChildren();
  if (!lista.length) {
    const vazio = document.createElement('div');
    vazio.className = 'lista-state';
    vazio.innerHTML = consultasPaciente.length
      ? '<span class="material-symbols-outlined" style="font-size:2.5rem;opacity:0.3;">search_off</span><p>Nenhuma consulta para este filtro.</p>'
      : '<span class="material-symbols-outlined" style="font-size:2.5rem;opacity:0.3;">event_note</span><p>Você ainda não tem consultas.</p><a href="../agendamento/index.html" class="btn-empty">Agendar agora</a>';
    container.appendChild(vazio);
    return;
  }

  lista.forEach(c => {
    const st = statusInfo(c);
    const { tipo } = separarObservacao(c.observacoes);
    const qtd = tramitesDaConsulta(c.id_agendamento).length;
    const item = document.createElement('div');
    item.className = 'lista-item';
    item.dataset.id = c.id_agendamento;
    item.dataset.alertaId = c.id_agendamento; // destaque de atraso (assets/alertas-horario.js)
    if (consultaSelecionada?.id_agendamento === c.id_agendamento) item.classList.add('lista-item-ativo');
    item.tabIndex = 0;
    item.setAttribute('role', 'button');
    item.innerHTML = `
      <div class="item-header">
        <span class="item-codigo">${escaparHtml(diaDaSemana(c.data_consulta))}</span>
        <span class="status-badge ${st.cls}">${st.label}</span>
        ${precisaDeVoce(c) ? '<span class="item-acao-tag">Precisa de você</span>' : ''}
      </div>
      <div class="item-paciente">${formatarDataBR(c.data_consulta)} às ${formatarHorario(c.horario)}</div>
      <div class="item-meta" data-alerta-tag>
        <span class="material-symbols-outlined" style="font-size:13px;color:#9CA3AF;">medical_services</span>
        ${escaparHtml(tipo || 'Consulta')}
      </div>
      <div class="item-footer">
        <span class="item-tramites-badge">
          <span class="material-symbols-outlined" style="font-size:12px;">forum</span>
          ${qtd} mensage${qtd !== 1 ? 'ns' : 'm'}
        </span>
      </div>`;
    const abrir = () => selecionarConsulta(c);
    item.addEventListener('click', abrir);
    item.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(); } });
    container.appendChild(item);
  });
}

// ─── Detalhe (painel direito) ─────────────────────────────────────

function buildSessaoDetails(sessao) {
  const frag = document.createDocumentFragment();
  const bloco = (rotulo, texto) => {
    if (!texto) return;
    const div = document.createElement('div');
    div.className = 'sessao-bloco';
    const l = document.createElement('span');
    l.className = 'sessao-rotulo';
    l.textContent = rotulo;
    const p = document.createElement('p');
    p.className = 'sessao-texto';
    p.textContent = texto; // white-space: pre-line no CSS mantém as quebras
    div.append(l, p);
    frag.appendChild(div);
  };
  bloco('Orientações para você', sessao?.orientacoes_paciente);
  bloco('Prescrição', sessao?.prescricao_texto);
  bloco('Medicamentos / Suplementos', sessao?.medicamentos);
  if (sessao?.proxima_sessao_data) {
    const p = document.createElement('p');
    p.className = 'sessao-proxima';
    p.textContent = `📅 Próxima sessão: ${formatarDataBR(sessao.proxima_sessao_data)}${sessao.proxima_sessao_hora ? ` às ${formatarHorario(sessao.proxima_sessao_hora)}` : ''}`;
    frag.appendChild(p);
  }
  return frag;
}

function renderizarAcao(c) {
  const box = document.getElementById('d-acao');
  box.replaceChildren();
  box.className = 'detalhe-acao';
  if (c.status === 'Pendente') {
    box.classList.add('acao-pendente');
    box.innerHTML = `
      <div class="acao-texto">
        <strong><span class="material-symbols-outlined">warning</span> A profissional pediu um ajuste</strong>
        <span class="acao-motivo"></span>
      </div>
      <div class="acao-botoes">
        <button type="button" class="btn-acao-principal" data-acao="responder">
          <span class="material-symbols-outlined">edit_note</span> Responder
        </button>
      </div>`;
    box.querySelector('.acao-motivo').textContent = c.motivo_pendencia || 'A profissional solicitou informações adicionais.';
    box.querySelector('[data-acao="responder"]').addEventListener('click', () => abrirModalPendente(c));
    box.hidden = false;
    return;
  }
  if (ehNegada(c)) {
    box.classList.add('acao-negada');
    box.innerHTML = `
      <div class="acao-texto">
        <strong><span class="material-symbols-outlined">block</span> A profissional negou esta solicitação</strong>
        <span class="acao-motivo"></span>
      </div>
      <div class="acao-botoes">
        <button type="button" class="btn-acao-principal" data-acao="ajustar">
          <span class="material-symbols-outlined">edit_note</span> Ajustar e reenviar
        </button>
        <button type="button" class="btn-acao-secundaria" data-acao="cancelar">
          <span class="material-symbols-outlined">close</span> Cancelar solicitação
        </button>
      </div>`;
    box.querySelector('.acao-motivo').textContent = `Motivo: ${c.motivo_negativa || 'não informado'}`;
    box.querySelector('[data-acao="ajustar"]').addEventListener('click', () => abrirModalPendente(c));
    box.querySelector('[data-acao="cancelar"]').addEventListener('click', () => confirmarCancelarNegada(box, c));
    box.hidden = false;
    return;
  }
  box.hidden = true;
}

function renderizarTramites(c) {
  const lista = document.getElementById('tramites-lista');
  const count = document.getElementById('tramites-count');
  const tramites = tramitesDaConsulta(c.id_agendamento);
  count.textContent = tramites.length;
  lista.replaceChildren();

  if (!tramites.length) {
    const p = document.createElement('p');
    p.className = 'tramites-vazio';
    p.textContent = 'Ainda não há atualizações neste atendimento. Se tiver alguma dúvida, escreva abaixo.';
    lista.appendChild(p);
    return;
  }

  tramites.forEach((t, i) => {
    const info = TIPOS_ATENDIMENTO[t.tipo];
    const deVoce = t.tipo === 'resposta_paciente';
    const item = document.createElement('div');
    item.className = `tramite-item ${info.cls}${deVoce ? ' tramite-de-voce' : ''}`;
    item.innerHTML = `
      <div class="tramite-num-col">
        <div class="tramite-num">Nº ${String(i + 1).padStart(2, '0')}</div>
        <div class="tramite-linha-vert"></div>
      </div>
      <div class="tramite-body">
        <div class="tramite-header">
          <span class="tramite-tipo-badge">
            <span class="material-symbols-outlined" style="font-size:13px;">${info.icon}</span>
            ${info.label}
          </span>
          <span class="tramite-meta"></span>
        </div>
        <div class="tramite-descricao"></div>
      </div>`;
    item.querySelector('.tramite-meta').textContent =
      `${deVoce ? 'Você' : (t.usuario_nome || 'Profissional')} · ${formatarDataHoraBR(t.criado_em)}`;
    item.querySelector('.tramite-descricao').textContent = t.descricao;
    lista.appendChild(item);
  });

  const rolavel = lista.closest('.tramites-section') || lista;
  requestAnimationFrame(() => { rolavel.scrollTop = rolavel.scrollHeight; });
}

function renderizarResposta(c) {
  const sec = document.getElementById('resposta-section');
  const fechada = document.getElementById('resposta-fechada');
  const titulo = document.getElementById('resposta-titulo');
  const podeEscrever = c.status !== 'Cancelado';
  sec.hidden = !podeEscrever;
  fechada.hidden = podeEscrever;
  if (!podeEscrever) {
    fechada.textContent = ehNegada(c)
      ? 'Para responder à negativa, use "Ajustar e reenviar" acima.'
      : 'Esta consulta foi cancelada.';
    return;
  }
  const temProfissional = tramitesDaConsulta(c.id_agendamento).some(t => t.tipo !== 'resposta_paciente');
  titulo.textContent = aguardandoResposta(c)
    ? 'A profissional aguarda sua resposta'
    : (temProfissional ? 'Responder ou tirar uma dúvida' : 'Enviar uma dúvida para a profissional');
  const txt = document.getElementById('resposta-texto');
  txt.value = '';
  txt.disabled = false;
  document.getElementById('resposta-contador').textContent = '0/2000';
  document.getElementById('btn-enviar-resposta').disabled = false;
}

function selecionarConsulta(c) {
  consultaSelecionada = c;
  document.querySelectorAll('.lista-item').forEach(el =>
    el.classList.toggle('lista-item-ativo', el.dataset.id === String(c.id_agendamento)));

  document.getElementById('detalhe-vazio').hidden = true;
  document.getElementById('detalhe-conteudo').hidden = false;
  document.getElementById('painel-detalhe')?.classList.add('aberto');
  if (window.innerWidth <= 768) document.getElementById('detalhe-overlay')?.classList.add('ativo');

  const st = statusInfo(c);
  const { tipo, texto } = separarObservacao(c.observacoes);
  document.getElementById('d-tipo').textContent = tipo || 'Consulta';
  const badge = document.getElementById('d-status-badge');
  badge.textContent = st.label;
  badge.className = `detalhe-status-badge ${st.cls}`;
  document.getElementById('d-data-hora').textContent =
    `${diaDaSemana(c.data_consulta)}, ${formatarDataBR(c.data_consulta)} às ${formatarHorario(c.horario)}`;
  document.getElementById('d-obs').textContent = texto ? `Sua observação: ${texto}` : '';
  // O destaque de atraso usa o mesmo id no cabeçalho do detalhe.
  document.querySelector('#detalhe-conteudo .detalhe-header').dataset.alertaId = c.id_agendamento;

  renderizarAcao(c);

  const sessaoEl = document.getElementById('d-sessao');
  const sessao = c.status === 'Finalizado' ? getSessaoDaConsulta(c.id_agendamento) : null;
  const corpo = document.getElementById('d-sessao-corpo');
  corpo.replaceChildren();
  if (sessao) corpo.appendChild(buildSessaoDetails(sessao));
  sessaoEl.hidden = !corpo.childElementCount;

  renderizarTramites(c);
  renderizarResposta(c);
}

function fecharDetalhe() {
  if (window.innerWidth > 768) return;
  document.getElementById('painel-detalhe')?.classList.remove('aberto');
  document.getElementById('detalhe-overlay')?.classList.remove('ativo');
}

// Atualiza lista e detalhe depois de alguma ação, mantendo a consulta aberta.
function atualizarTela() {
  renderizarLista();
  carregarNotificacoes();
  if (consultaSelecionada) {
    const atual = consultasPaciente.find(x => x.id_agendamento === consultaSelecionada.id_agendamento);
    if (atual) selecionarConsulta(atual);
  }
}

// ─── Modal de ajuste (pendente ou negada) ─────────────────────────

function abrirModalPendente(consulta) {
  consultaPendenteSelecionada = consulta;
  const modal = document.getElementById('modal-pendente');
  const motivoEl = document.getElementById('pendente-motivo-texto');
  const dataEl = document.getElementById('pendente-data-info');
  const obsInput = document.getElementById('pendente-obs-input');
  const fileInput = document.getElementById('pendente-file-input');
  const fileText = document.getElementById('pendente-file-text');
  const fileErro = document.getElementById('pendente-file-erro');

  const negada = ehNegada(consulta);
  const titulo = document.querySelector('#modal-pendente .modal-pendente-header h2');
  const intro = document.querySelector('#modal-pendente .modal-pendente-intro');
  if (titulo) titulo.textContent = negada ? 'Solicitação Negada' : 'Informações Pendentes';
  if (intro) intro.textContent = negada
    ? 'A profissional negou sua solicitação pelo motivo abaixo. Ajuste o que for preciso e reenvie para uma nova análise:'
    : 'A profissional solicitou as seguintes informações antes de confirmar seu agendamento:';
  if (motivoEl) motivoEl.textContent = negada
    ? (consulta.motivo_negativa || 'A profissional não informou o motivo.')
    : (consulta.motivo_pendencia || 'A profissional solicitou informações adicionais.');
  if (dataEl) dataEl.textContent = `Agendamento: ${formatarDataBR(consulta.data_consulta)} às ${formatarHorario(consulta.horario)}`;
  if (obsInput) obsInput.value = '';
  if (fileInput) fileInput.value = '';
  if (fileText) fileText.textContent = 'Clique para selecionar um arquivo';
  if (fileErro) fileErro.style.display = 'none';
  const btn = document.getElementById('btn-reenviar-solicitacao');
  if (btn) {
    btn.disabled = false;
    btn.innerHTML = '<span class="material-symbols-outlined">send</span> Reenviar Solicitação';
  }
  if (modal) modal.style.display = 'flex';
}

function fecharModalPendente() {
  const modal = document.getElementById('modal-pendente');
  if (modal) modal.style.display = 'none';
  consultaPendenteSelecionada = null;
}

// Confirmação dentro da tela (o site não usa confirm() do navegador).
function confirmarCancelarNegada(box, c) {
  if (box.querySelector('.acao-confirmar')) return;
  const conf = document.createElement('div');
  conf.className = 'acao-confirmar';
  const txt = document.createElement('span');
  txt.textContent = 'Cancelar de vez esta solicitação? Para outra data, faça uma nova solicitação.';
  const sim = document.createElement('button');
  sim.type = 'button';
  sim.className = 'btn-negada-sim';
  sim.textContent = 'Sim, cancelar';
  const nao = document.createElement('button');
  nao.type = 'button';
  nao.className = 'btn-negada-nao';
  nao.textContent = 'Voltar';
  nao.addEventListener('click', () => conf.remove());
  sim.addEventListener('click', async () => {
    sim.disabled = true; nao.disabled = true;
    try {
      await encerrarSolicitacaoNegadaPaciente(c.id_agendamento);
      const idx = consultasPaciente.findIndex(x => x.id_agendamento === c.id_agendamento);
      if (idx >= 0) consultasPaciente[idx].negado = false;
      // Cancelada comum sai da lista: fecha o detalhe.
      consultaSelecionada = null;
      document.getElementById('detalhe-conteudo').hidden = true;
      document.getElementById('detalhe-vazio').hidden = false;
      fecharDetalhe();
      atualizarTela();
      showNotification('Solicitação cancelada.');
    } catch (err) {
      showNotification(err.message || 'Não foi possível cancelar.', 'error');
      sim.disabled = false; nao.disabled = false;
    }
  });
  conf.append(txt, sim, nao);
  box.appendChild(conf);
}

// ─── Notificações (sino) ──────────────────────────────────────────

function carregarNotificacoes() {
  const dropdownBody = document.getElementById('dropdown-body');
  const notiBadge = document.getElementById('noti-badge');
  const menuBadge = document.getElementById('consultas-notif-badge');
  if (!dropdownBody) return;

  dropdownBody.replaceChildren();
  let count = 0;
  const item = (cor, partes, ao) => {
    const div = document.createElement('div');
    div.className = 'dropdown-item';
    div.style.borderLeft = `3px solid ${cor}`;
    div.style.cursor = 'pointer';
    partes.forEach(p => div.append(typeof p === 'string' ? p : Object.assign(document.createElement('strong'), { textContent: p.b })));
    div.addEventListener('click', () => { document.getElementById('noti-dropdown')?.classList.remove('show'); ao(); });
    dropdownBody.appendChild(div);
    count++;
  };

  consultasPaciente.forEach(c => {
    const data = { b: formatarDataBR(c.data_consulta) };
    if (ehNegada(c)) item('#DC2626', ['Sua solicitação para ', data, ' foi ', { b: 'negada' }, '. Veja o motivo.'], () => selecionarConsulta(c));
    else if (c.status === 'Pendente') item('#D97706', ['Seu agendamento para ', data, ' requer ', { b: 'informações adicionais' }, '.'], () => selecionarConsulta(c));
    else if (aguardandoResposta(c)) item('#D97706', ['A profissional aguarda sua resposta sobre a consulta de ', data, '.'], () => selecionarConsulta(c));
    else if (c.status === 'Agendado') item('#F59E0B', ['Sua solicitação para ', data, ' às ', { b: formatarHorario(c.horario) }, ' está aguardando aprovação.'], () => selecionarConsulta(c));
    else if (c.status === 'Confirmado') item('#10B981', ['Sua consulta de ', data, ' às ', { b: formatarHorario(c.horario) }, ' está confirmada.'], () => selecionarConsulta(c));
  });

  if (count > 0) {
    if (notiBadge) { notiBadge.textContent = count; notiBadge.style.display = 'block'; }
    if (menuBadge) { menuBadge.textContent = count; menuBadge.style.display = 'flex'; }
  } else {
    if (notiBadge) notiBadge.style.display = 'none';
    if (menuBadge) menuBadge.style.display = 'none';
    dropdownBody.innerHTML = '<div class="dropdown-item" style="text-align:center;color:#9ca3af;">Nenhuma notificação recente.</div>';
  }
}

// ─── Início ───────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  if (!verificarAutenticacaoPaciente()) return;
  gerenciarMenuMobile();

  const bell = document.getElementById('bell-button');
  const notiDropdown = document.getElementById('noti-dropdown');
  bell?.addEventListener('click', e => { e.stopPropagation(); notiDropdown?.classList.toggle('show'); });
  document.addEventListener('click', () => notiDropdown?.classList.remove('show'));

  const listaEl = document.getElementById('lista-items');
  if (listaEl) listaEl.innerHTML = '<div class="lista-state"><span class="material-symbols-outlined spin">sync</span><span>Carregando consultas...</span></div>';

  try {
    [consultasPaciente, sessoesPaciente, tramitesPaciente] = await Promise.all([
      listarAgendamentosPaciente().catch(() => []),
      listarSessoesPaciente().catch(() => []),
      obterTramitesPaciente().catch(() => []),
    ]);
    if (!Array.isArray(consultasPaciente)) consultasPaciente = [];
    if (!Array.isArray(sessoesPaciente)) sessoesPaciente = [];
    if (!Array.isArray(tramitesPaciente)) tramitesPaciente = [];
  } catch (err) {
    showNotification(err.message || 'Erro ao carregar consultas.', 'error');
  }

  renderizarLista();
  carregarNotificacoes();

  // No computador, já abre a primeira consulta da lista.
  const primeira = consultasFiltradas()[0];
  if (primeira && window.innerWidth > 768) selecionarConsulta(primeira);

  // Filtros
  const filtroInput = document.getElementById('filtro-mes-ano');
  const btnLimpar = document.getElementById('btn-limpar-filtro');
  filtroInput?.addEventListener('change', () => {
    filtroMesAno = filtroInput.value;
    if (btnLimpar) btnLimpar.style.display = filtroMesAno ? 'flex' : 'none';
    renderizarLista();
  });
  btnLimpar?.addEventListener('click', () => {
    filtroMesAno = '';
    if (filtroInput) filtroInput.value = '';
    btnLimpar.style.display = 'none';
    renderizarLista();
  });
  document.querySelectorAll('.pill[data-filtro]').forEach(pill => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('.pill[data-filtro]').forEach(p => p.classList.remove('pill-ativo'));
      pill.classList.add('pill-ativo');
      filtroStatus = pill.dataset.filtro;
      renderizarLista();
    });
  });

  // Painel de detalhe no celular
  document.getElementById('btn-fechar-detalhe')?.addEventListener('click', fecharDetalhe);
  document.getElementById('detalhe-overlay')?.addEventListener('click', fecharDetalhe);

  // Resposta do paciente no atendimento
  const txt = document.getElementById('resposta-texto');
  const contador = document.getElementById('resposta-contador');
  txt?.addEventListener('input', () => { contador.textContent = `${txt.value.length}/2000`; });
  document.getElementById('form-resposta')?.addEventListener('submit', async e => {
    e.preventDefault();
    if (!consultaSelecionada) return;
    const texto = txt.value.trim();
    if (!texto) { showNotification('Escreva sua mensagem antes de enviar.', 'error'); return; }
    if (texto.length > 2000) { showNotification('A mensagem pode ter no máximo 2000 caracteres.', 'error'); return; }
    const btn = document.getElementById('btn-enviar-resposta');
    btn.disabled = true;
    txt.disabled = true;
    try {
      const atualizados = await responderAtendimentoPaciente(consultaSelecionada.id_agendamento, texto);
      if (Array.isArray(atualizados)) tramitesPaciente = atualizados;
      showNotification('Mensagem enviada para a profissional.');
      atualizarTela();
    } catch (err) {
      showNotification(err.message || 'Não foi possível enviar a mensagem.', 'error');
      btn.disabled = false;
      txt.disabled = false;
    }
  });

  // Modal de ajuste (pendente ou negada)
  document.getElementById('close-modal-pendente')?.addEventListener('click', fecharModalPendente);
  document.getElementById('btn-fechar-pendente')?.addEventListener('click', fecharModalPendente);
  document.getElementById('modal-pendente')?.addEventListener('click', e => {
    if (e.target === document.getElementById('modal-pendente')) fecharModalPendente();
  });

  document.getElementById('pendente-file-input')?.addEventListener('change', e => {
    const file = e.target.files[0];
    const fileText = document.getElementById('pendente-file-text');
    const fileErro = document.getElementById('pendente-file-erro');
    if (!file) {
      if (fileText) fileText.textContent = 'Clique para selecionar um arquivo';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      e.target.value = '';
      if (fileText) fileText.textContent = 'Clique para selecionar um arquivo';
      if (fileErro) fileErro.style.display = 'block';
      return;
    }
    if (fileErro) fileErro.style.display = 'none';
    if (fileText) fileText.textContent = `📎 ${file.name} (${(file.size / 1024).toFixed(0)} KB)`;
  });

  document.getElementById('btn-reenviar-solicitacao')?.addEventListener('click', async () => {
    if (!consultaPendenteSelecionada) return;
    const obs = document.getElementById('pendente-obs-input')?.value?.trim();
    if (!obs) { showNotification('Escreva sua resposta antes de reenviar.', 'error'); return; }
    if (obs.length > 2000) { showNotification('A resposta pode ter no máximo 2000 caracteres.', 'error'); return; }

    const btn = document.getElementById('btn-reenviar-solicitacao');
    const fileInput = document.getElementById('pendente-file-input');
    const arquivo = fileInput?.files?.[0] || null;
    const alvo = consultaPendenteSelecionada;

    btn.disabled = true;
    btn.innerHTML = '<span class="material-symbols-outlined" style="font-size:16px;">sync</span> Enviando...';

    try {
      await reenviarSolicitacaoPaciente(alvo.id_agendamento, obs);

      if (arquivo) {
        await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = async ev => {
            try {
              const base64 = ev.target.result.split(',')[1];
              await uploadDocumentoPaciente({
                id_agendamento: alvo.id_agendamento,
                nome_arquivo: arquivo.name,
                tipo_arquivo: arquivo.type || 'application/octet-stream',
                tamanho_bytes: arquivo.size,
                conteudo_base64: base64,
              });
              resolve();
            } catch (err) { reject(err); }
          };
          reader.onerror = () => reject(new Error('Erro ao ler o arquivo.'));
          reader.readAsDataURL(arquivo);
        });
      }

      const idx = consultasPaciente.findIndex(c => c.id_agendamento === alvo.id_agendamento);
      if (idx >= 0) {
        consultasPaciente[idx].status = 'Agendado';
        consultasPaciente[idx].motivo_pendencia = null;
        consultasPaciente[idx].negado = false;
        const { tipo } = separarObservacao(consultasPaciente[idx].observacoes);
        consultasPaciente[idx].observacoes = tipo ? `[Atendimento: ${tipo}] ${obs}` : obs;
      }
      // Recarrega as mensagens (o reenvio da negada vira uma mensagem no atendimento).
      try { const t = await obterTramitesPaciente(); if (Array.isArray(t)) tramitesPaciente = t; } catch { /* mantém as atuais */ }

      fecharModalPendente();
      atualizarTela();
      showNotification(arquivo ? 'Solicitação e documento reenviados com sucesso!' : 'Solicitação reenviada! Aguarde a confirmação da profissional.');
    } catch (err) {
      showNotification(err.message || 'Erro ao reenviar.', 'error');
      btn.disabled = false;
      btn.innerHTML = '<span class="material-symbols-outlined">send</span> Reenviar Solicitação';
    }
  });
});
