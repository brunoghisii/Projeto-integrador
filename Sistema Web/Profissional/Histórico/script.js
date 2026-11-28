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

function formatarDataBR(dataString) {
  if (!dataString) return '--/--/----';
  const p = String(dataString).substring(0, 10).split('-');
  return `${p[2]}/${p[1]}/${p[0]}`;
}

function formatarDataHora(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const dia = String(d.getDate()).padStart(2, '0');
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const ano = String(d.getFullYear()).slice(2);
  const hora = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dia}/${mes}/${ano} ${hora}:${min}`;
}

// ─── Mapeamento de status ─────────────────────────────────────────

const STATUS_MAP = {
  'Agendado':   { label: 'Aguardando',   cls: 'badge-aguardando' },
  'Confirmado': { label: 'Em Andamento', cls: 'badge-andamento' },
  'Finalizado': { label: 'Finalizada',   cls: 'badge-finalizada' },
  'Cancelado':  { label: 'Cancelada',    cls: 'badge-cancelada' },
  'Pendente':   { label: 'Pend. Ajuste', cls: 'badge-pendente' },
};

function getStatusInfo(status, consulta) {
  // Negada pela profissional: no banco continua 'Cancelado' (para liberar o horário).
  if (status === 'Cancelado' && consulta?.negado) return { label: 'Negada', cls: 'badge-cancelada' };
  return STATUS_MAP[status] || { label: status, cls: 'badge-aguardando' };
}

// ─── Mapeamento de tipos de trâmite ───────────────────────────────

const TRAMITE_MAP = {
  // Tipos atuais (registrados pela profissional)
  'em_analise':       { icon: 'hourglass_top', cls: 'tramite-analise',   label: 'Em análise',              paciente: true },
  'mais_informacoes': { icon: 'help',          cls: 'tramite-info',      label: 'Pedido de mais informações', paciente: true },
  'concluido':        { icon: 'task_alt',      cls: 'tramite-concluido', label: 'Atendimento concluído',   paciente: true },
  'interna':          { icon: 'lock',          cls: 'tramite-interna',   label: 'Análise interna',         paciente: false },
  // Enviado pelo próprio paciente (pela tela Minhas Consultas)
  'resposta_paciente': { icon: 'person',      cls: 'tramite-paciente',  label: 'Mensagem do paciente',    paciente: true },
  // Criado pelo sistema quando a profissional nega a solicitação (leva o motivo)
  'negado':            { icon: 'block',       cls: 'tramite-negado',    label: 'Solicitação negada',      paciente: true },
  // Automáticos e tipos antigos: continuam aparecendo aqui, mas não vão ao paciente
  'sistema':    { icon: 'info',          cls: 'tramite-sistema',    label: 'Sistema',    paciente: false },
  'informacao': { icon: 'chat_bubble',   cls: 'tramite-informacao', label: 'Informação', paciente: false },
  'documento':  { icon: 'attach_file',   cls: 'tramite-documento',  label: 'Documento',  paciente: false },
  'solucao':    { icon: 'check_circle',  cls: 'tramite-solucao',    label: 'Solução',    paciente: false },
};

function getTramiteInfo(tipo) {
  return TRAMITE_MAP[tipo] || TRAMITE_MAP['sistema'];
}

function escaparHtml(texto) {
  return String(texto ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ─── Estado global ────────────────────────────────────────────────

let consultasLista = [];
let consultaSelecionada = null;
let filtroAtivo = 'todos';
let buscaAtiva = '';
let ordemAtiva = 'data_desc';

// ─── Renderizar lista de consultas ────────────────────────────────

function renderizarLista(lista) {
  const container = document.getElementById('lista-items');
  const vazio = document.getElementById('lista-vazia');
  const loading = document.getElementById('lista-loading');

  if (loading) loading.style.display = 'none';
  if (!container) return;

  container.innerHTML = '';

  if (!lista || lista.length === 0) {
    if (vazio) vazio.style.display = 'flex';
    return;
  }
  if (vazio) vazio.style.display = 'none';

  lista.forEach(c => {
    const statusInfo = getStatusInfo(c.status, c);
    const reagendada = c.id_reagendado_de ? `<span class="item-reagendada-tag">Reagendada</span>` : '';
    const numTramites = Number(c.num_tramites) || 0;

    const item = document.createElement('div');
    item.className = 'lista-item';
    if (consultaSelecionada?.id_agendamento === c.id_agendamento) {
      item.classList.add('lista-item-ativo');
    }
    item.innerHTML = `
      <div class="item-header">
        <span class="item-codigo">${c.codigo}</span>
        <span class="status-badge ${statusInfo.cls}">${statusInfo.label}</span>
        ${reagendada}
      </div>
      <div class="item-paciente">${c.nome_paciente || '--'}</div>
      <div class="item-meta">
        <span class="material-symbols-outlined" style="font-size:13px;vertical-align:middle;color:#9CA3AF;">calendar_today</span>
        ${formatarDataBR(c.data_consulta)} às ${c.horario ? String(c.horario).substring(0, 5) : '--'}
      </div>
      <div class="item-footer">
        <span class="item-tramites-badge">
          <span class="material-symbols-outlined" style="font-size:12px;vertical-align:middle;">receipt_long</span>
          ${numTramites} trâmite${numTramites !== 1 ? 's' : ''}
        </span>
      </div>
    `;
    item.addEventListener('click', () => selecionarConsulta(c));
    container.appendChild(item);
  });
}

// ─── Selecionar consulta e carregar trâmites ──────────────────────

async function selecionarConsulta(consulta) {
  consultaSelecionada = consulta;

  // Destacar item ativo na lista
  document.querySelectorAll('.lista-item').forEach(el => el.classList.remove('lista-item-ativo'));
  document.querySelectorAll('.lista-item').forEach(el => {
    if (el.querySelector('.item-codigo')?.textContent === consulta.codigo) {
      el.classList.add('lista-item-ativo');
    }
  });

  // Abrir painel de detalhe (overlay só ativo no mobile)
  document.getElementById('painel-detalhe')?.classList.add('aberto');
  if (window.innerWidth <= 768) {
    document.getElementById('detalhe-overlay')?.classList.add('ativo');
  }

  // Mostrar conteúdo
  document.getElementById('detalhe-vazio').style.display = 'none';
  document.getElementById('detalhe-conteudo').style.display = 'block';

  // Preencher header
  document.getElementById('d-codigo').textContent = consulta.codigo;

  const statusInfo = getStatusInfo(consulta.status, consulta);
  const badge = document.getElementById('d-status-badge');
  badge.textContent = statusInfo.label;
  badge.className = `detalhe-status-badge ${statusInfo.cls}`;

  // Badge reagendada
  const reagBadge = document.getElementById('d-reagendada-badge');
  if (consulta.id_reagendado_de) {
    reagBadge.style.display = 'inline-flex';
  } else {
    reagBadge.style.display = 'none';
  }

  document.getElementById('d-paciente').textContent = consulta.nome_paciente || '--';
  document.getElementById('d-data-hora').textContent =
    `${formatarDataBR(consulta.data_consulta)} às ${consulta.horario ? String(consulta.horario).substring(0, 5) : '--'}`;

  // Info sessão (pagamento)
  const sessaoInfo = document.getElementById('d-sessao-info');
  const sessaoTexto = document.getElementById('d-sessao-texto');
  if (consulta.id_sessao && consulta.valor_sessao) {
    const valor = `R$ ${parseFloat(consulta.valor_sessao).toFixed(2).replace('.', ',')}`;
    const forma = consulta.forma_pagamento || '';
    const statusPag = consulta.status_pagamento || '';
    sessaoTexto.textContent = `${valor} via ${forma} — ${statusPag}`;
    sessaoInfo.style.display = 'flex';
  } else {
    sessaoInfo.style.display = 'none';
  }

  // Info reagendamento de origem
  const reagendouDe = document.getElementById('d-reagendou-de');
  const reagendouDeTexto = document.getElementById('d-reagendou-de-texto');
  if (consulta.id_reagendado_de) {
    const numOrigem = consulta.num_reagendado_de ?? consulta.id_reagendado_de;
    const origemCode = `CON-${String(numOrigem).padStart(4, '0')}`;
    reagendouDeTexto.textContent = `Reagendada a partir da consulta ${origemCode}`;
    reagendouDe.style.display = 'flex';
  } else {
    reagendouDe.style.display = 'none';
  }

  // Botão adicionar trâmite: só consultas abertas
  const addSection = document.getElementById('add-tramite-section');
  const aberta = ['Agendado', 'Confirmado', 'Pendente'].includes(consulta.status);
  if (addSection) addSection.style.display = aberta ? 'block' : 'none';

  // Limpar e carregar trâmites
  document.getElementById('tramites-loading').style.display = 'block';
  document.getElementById('tramites-lista').innerHTML = '';
  document.getElementById('tramites-vazio').style.display = 'none';
  document.getElementById('tramite-descricao').value = '';

  // Documentos e Copiloto desta consulta (cada consulta tem a sua análise)
  carregarDocumentosAtd(consulta);
  carregarCopilotoAtd(consulta, false);

  try {
    const tramites = await listarTramites(consulta.id_agendamento);
    renderizarTramites(tramites, consulta.id_agendamento);
  } catch {
    document.getElementById('tramites-loading').style.display = 'none';
    document.getElementById('tramites-lista').innerHTML =
      '<p style="color:#ef4444;font-size:0.82rem;padding:12px;">Erro ao carregar trâmites.</p>';
  }
}

// ─── Renderizar trâmites ──────────────────────────────────────────

function renderizarTramites(tramites, idAgendamento) {
  const loading = document.getElementById('tramites-loading');
  const vazio = document.getElementById('tramites-vazio');
  const lista = document.getElementById('tramites-lista');
  const count = document.getElementById('tramites-count');

  if (loading) loading.style.display = 'none';
  if (count) count.textContent = tramites.length;

  if (!tramites || tramites.length === 0) {
    if (vazio) vazio.style.display = 'block';
    return;
  }
  if (vazio) vazio.style.display = 'none';

  lista.innerHTML = '';
  tramites.forEach(t => {
    const info = getTramiteInfo(t.tipo);
    const item = document.createElement('div');
    item.className = `tramite-item ${info.cls}`;
    item.innerHTML = `
      <div class="tramite-num-col">
        <div class="tramite-num">Nº ${String(t.numero_tramite).padStart(2, '0')}</div>
        <div class="tramite-linha-vert"></div>
      </div>
      <div class="tramite-body">
        <div class="tramite-header">
          <span class="tramite-tipo-badge">
            <span class="material-symbols-outlined" style="font-size:13px;vertical-align:middle;">${info.icon}</span>
            ${info.label}
          </span>
          <span class="tramite-visib ${info.paciente ? 'visivel' : 'oculto'}">
            <span class="material-symbols-outlined">${info.paciente ? 'visibility' : 'visibility_off'}</span>
            ${info.paciente ? 'Paciente vê' : 'Só você vê'}
          </span>
          <span class="tramite-meta">${escaparHtml(t.usuario_nome || 'Sistema')} · ${formatarDataHora(t.criado_em)}</span>
        </div>
        <div class="tramite-descricao">${escaparHtml(t.descricao)}</div>
      </div>
    `;
    lista.appendChild(item);
  });

  // Rolar para o último: quem tem a barra de rolagem é a .tramites-section,
  // não a #tramites-lista (que só cresce). Espera o layout para medir a altura final.
  const rolavel = lista.closest('.tramites-section') || lista;
  requestAnimationFrame(() => { rolavel.scrollTop = rolavel.scrollHeight; });
}

// ─── Carregar consultas da API ────────────────────────────────────

async function carregarConsultas() {
  document.getElementById('lista-loading').style.display = 'flex';
  document.getElementById('lista-vazia').style.display = 'none';
  document.getElementById('lista-items').innerHTML = '';

  const params = {};
  if (filtroAtivo !== 'todos') params.status = filtroAtivo;
  if (buscaAtiva.trim()) params.busca = buscaAtiva.trim();
  if (ordemAtiva !== 'data_desc') params.ordem = ordemAtiva;

  try {
    consultasLista = await listarConsultas(params);
    renderizarLista(consultasLista);
  } catch (err) {
    document.getElementById('lista-loading').style.display = 'none';
    showNotification(err.message || 'Erro ao carregar consultas.', 'error');
  }
}

// ─── DOMContentLoaded ─────────────────────────────────────────────

window.addEventListener('DOMContentLoaded', async () => {
  if (!verificarAutenticacao()) return;
  gerenciarMenuMobile();

  const dropdownBody = document.getElementById('dropdown-body');
  if (dropdownBody) dropdownBody.innerHTML = '<div style="text-align:center;color:#9ca3af;padding:12px;font-size:0.82rem;">Nenhuma notificação.</div>';

  const bell = document.getElementById('bell-button');
  const notiDropdown = document.getElementById('noti-dropdown');
  if (bell && notiDropdown) {
    bell.addEventListener('click', e => { e.stopPropagation(); notiDropdown.classList.toggle('show'); });
    document.addEventListener('click', () => notiDropdown.classList.remove('show'));
  }

  // Filtros de status
  document.querySelectorAll('.pill').forEach(pill => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('.pill').forEach(p => p.classList.remove('pill-ativo'));
      pill.classList.add('pill-ativo');
      filtroAtivo = pill.dataset.status;
      carregarConsultas();
    });
  });

  // Ordenação
  document.getElementById('ordem-select')?.addEventListener('change', e => {
    ordemAtiva = e.target.value;
    carregarConsultas();
  });

  // Busca com debounce
  let buscaTimer;
  document.getElementById('busca-input')?.addEventListener('input', e => {
    clearTimeout(buscaTimer);
    buscaTimer = setTimeout(() => {
      buscaAtiva = e.target.value;
      carregarConsultas();
    }, 400);
  });

  // Fechar painel detalhe (mobile)
  document.getElementById('btn-fechar-detalhe')?.addEventListener('click', fecharDetalhe);
  document.getElementById('detalhe-overlay')?.addEventListener('click', fecharDetalhe);

  // Aviso de visibilidade conforme o tipo escolhido
  const tipoSelect = document.getElementById('tramite-tipo');
  const avisoVisib = document.getElementById('tramite-aviso-visib');
  const atualizarAviso = () => {
    if (!tipoSelect || !avisoVisib) return;
    const visivel = getTramiteInfo(tipoSelect.value).paciente;
    avisoVisib.className = `tramite-aviso ${visivel ? 'visivel' : 'oculto'}`;
    avisoVisib.textContent = visivel
      ? 'O paciente verá este trâmite no Histórico dele.'
      : 'Análise interna: o paciente não verá este trâmite.';
  };
  tipoSelect?.addEventListener('change', atualizarAviso);
  atualizarAviso();

  // Adicionar trâmite
  document.getElementById('btn-add-tramite')?.addEventListener('click', async () => {
    if (!consultaSelecionada) return;
    const tipo = document.getElementById('tramite-tipo').value;
    const descricao = document.getElementById('tramite-descricao').value.trim();

    if (!TRAMITE_MAP[tipo]) {
      showNotification('Selecione o tipo do trâmite.', 'error');
      return;
    }
    if (!descricao) {
      showNotification('Informe a descrição do trâmite.', 'error');
      return;
    }
    if (descricao.length > 2000) {
      showNotification('A descrição pode ter no máximo 2000 caracteres.', 'error');
      return;
    }

    const btn = document.getElementById('btn-add-tramite');
    btn.disabled = true;

    try {
      const tramites = await criarTramite(consultaSelecionada.id_agendamento, {
        tipo,
        descricao,
      });

      renderizarTramites(Array.isArray(tramites) ? tramites : [], consultaSelecionada.id_agendamento);

      // Atualizar contador na lista
      const idx = consultasLista.findIndex(c => c.id_agendamento === consultaSelecionada.id_agendamento);
      if (idx >= 0) {
        consultasLista[idx].num_tramites = (Number(consultasLista[idx].num_tramites) || 0) + 1;
        renderizarLista(consultasLista);
        // Restaurar seleção visual
        document.querySelectorAll('.lista-item').forEach(el => {
          if (el.querySelector('.item-codigo')?.textContent === consultaSelecionada.codigo) {
            el.classList.add('lista-item-ativo');
          }
        });
      }

      document.getElementById('tramite-descricao').value = '';
      marcarCopilotoDesatualizado();
      showNotification(getTramiteInfo(tipo).paciente
        ? 'Trâmite registrado. O paciente já pode vê-lo no Histórico.'
        : 'Análise interna registrada (o paciente não vê).');
    } catch (err) {
      showNotification(err.message || 'Erro ao registrar trâmite.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  await carregarConsultas();
});

function fecharDetalhe() {
  if (window.innerWidth <= 768) {
    document.getElementById('painel-detalhe')?.classList.remove('aberto');
    document.getElementById('detalhe-overlay')?.classList.remove('ativo');
    consultaSelecionada = null;
    document.querySelectorAll('.lista-item').forEach(el => el.classList.remove('lista-item-ativo'));
  }
}


// ─── Documentos do atendimento + visualizador ─────────────────────

const TIPOS_VISUALIZAVEIS = ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif', 'text/plain'];
let docViewerUrl = null;
let docViewerAtual = null;

function formatarTamanho(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function iconeDoc(tipo) {
  const t = String(tipo || '').toLowerCase();
  if (t.includes('pdf')) return 'picture_as_pdf';
  if (t.startsWith('image/')) return 'image';
  return 'description';
}

function linhaDocumento(d, idAgendamento) {
  const item = document.createElement('div');
  item.className = 'doc-atd-item';
  item.innerHTML = `
    <span class="material-symbols-outlined doc-atd-icone">${iconeDoc(d.tipo_arquivo)}</span>
    <div class="doc-atd-info">
      <strong></strong>
      <small></small>
    </div>
    <button type="button" class="doc-atd-abrir">
      <span class="material-symbols-outlined">visibility</span> Abrir
    </button>`;
  item.querySelector('strong').textContent = d.nome_arquivo || 'Documento';
  if (d.identidade_status === 'divergente') {
    item.classList.add('doc-atd-divergente');
    const campos = (Array.isArray(d.identidade_divergencias) ? d.identidade_divergencias : []).join(', ') || 'identificação';
    const aviso = document.createElement('span');
    aviso.className = 'doc-atd-aviso';
    aviso.textContent = `⚠️ ${campos} diferente do cadastro — reavaliar com o paciente`;
    item.querySelector('.doc-atd-info').appendChild(aviso);
  }
  item.querySelector('small').textContent =
    `${d.data_upload ? formatarDataHora(d.data_upload) : ''}${d.tamanho_bytes ? ' · ' + formatarTamanho(d.tamanho_bytes) : ''}`;
  item.querySelector('.doc-atd-abrir').addEventListener('click', e => abrirDocumento(idAgendamento, d, e.currentTarget));
  return item;
}

async function carregarDocumentosAtd(consulta) {
  const lista = document.getElementById('docs-atd-lista');
  const count = document.getElementById('docs-atd-count');
  if (!lista) return;
  const id = consulta.id_agendamento;
  lista.innerHTML = '<p class="docs-atd-vazio">Carregando documentos…</p>';
  try {
    const r = await listarDocumentosAtendimento(id);
    if (consultaSelecionada?.id_agendamento !== id) return; // trocou de consulta
    const deste = r?.desteAtendimento || [];
    const outros = r?.outrosDoPaciente || [];
    if (count) count.textContent = deste.length;
    lista.replaceChildren();
    if (!deste.length) {
      const p = document.createElement('p');
      p.className = 'docs-atd-vazio';
      p.textContent = 'O paciente não enviou documentos nesta consulta.';
      lista.appendChild(p);
    }
    deste.forEach(d => lista.appendChild(linhaDocumento(d, id)));
    if (outros.length) {
      const det = document.createElement('details');
      det.className = 'docs-atd-outros';
      const sum = document.createElement('summary');
      sum.textContent = `Outros documentos deste paciente (${outros.length})`;
      det.appendChild(sum);
      outros.forEach(d => det.appendChild(linhaDocumento(d, id)));
      lista.appendChild(det);
    }
  } catch (err) {
    if (consultaSelecionada?.id_agendamento !== id) return;
    lista.innerHTML = '<p class="docs-atd-vazio" style="color:#ef4444;">Não foi possível carregar os documentos.</p>';
  }
}

function base64ParaBlob(base64, tipo) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: tipo || 'application/octet-stream' });
}

function fecharDocumento() {
  const viewer = document.getElementById('doc-viewer');
  if (viewer) viewer.hidden = true;
  document.getElementById('doc-viewer-corpo')?.replaceChildren();
  if (docViewerUrl) { URL.revokeObjectURL(docViewerUrl); docViewerUrl = null; }
  docViewerAtual = null;
  document.body.style.overflow = '';
}

async function abrirDocumento(idAgendamento, meta, btn) {
  if (btn) btn.disabled = true;
  try {
    const doc = await obterDocumentoAtendimento(idAgendamento, meta.id_documento);
    if (!doc?.conteudo_base64) { showNotification('Arquivo sem conteúdo.', 'error'); return; }
    const tipo = String(doc.tipo_arquivo || '').toLowerCase();
    const blob = base64ParaBlob(doc.conteudo_base64, tipo);
    if (docViewerUrl) URL.revokeObjectURL(docViewerUrl);
    docViewerUrl = URL.createObjectURL(blob);
    docViewerAtual = { nome: doc.nome_arquivo || 'documento', tipo };

    const corpo = document.getElementById('doc-viewer-corpo');
    corpo.replaceChildren();
    document.getElementById('doc-viewer-nome').textContent = docViewerAtual.nome;
    const novaAba = document.getElementById('doc-viewer-nova-aba');
    novaAba.hidden = tipo !== 'application/pdf';

    if (tipo === 'application/pdf') {
      const frame = document.createElement('iframe');
      frame.className = 'doc-viewer-pdf';
      frame.title = docViewerAtual.nome;
      frame.src = docViewerUrl;
      const dica = document.createElement('p');
      dica.className = 'doc-viewer-dica';
      dica.textContent = 'Se o PDF não aparecer (comum no celular), use "Nova aba" ou "Baixar".';
      corpo.append(frame, dica);
    } else if (tipo.startsWith('image/') && TIPOS_VISUALIZAVEIS.includes(tipo)) {
      const img = document.createElement('img');
      img.className = 'doc-viewer-img';
      img.alt = docViewerAtual.nome;
      img.src = docViewerUrl;
      corpo.appendChild(img);
    } else if (tipo === 'text/plain') {
      const pre = document.createElement('pre');
      pre.className = 'doc-viewer-texto';
      pre.textContent = await blob.text();
      corpo.appendChild(pre);
    } else {
      const p = document.createElement('div');
      p.className = 'doc-viewer-sem-previa';
      p.innerHTML = '<span class="material-symbols-outlined">draft</span><p>Esse tipo de arquivo não tem pré-visualização. Use "Baixar" para abrir no computador.</p>';
      corpo.appendChild(p);
    }

    document.getElementById('doc-viewer').hidden = false;
    document.body.style.overflow = 'hidden';
    document.getElementById('doc-viewer-fechar')?.focus();
  } catch (err) {
    showNotification(err.message || 'Não foi possível abrir o documento.', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

function iniciarVisualizador() {
  document.getElementById('doc-viewer-fechar')?.addEventListener('click', fecharDocumento);
  document.getElementById('doc-viewer')?.addEventListener('click', e => { if (e.target.id === 'doc-viewer') fecharDocumento(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.getElementById('doc-viewer')?.hidden) fecharDocumento();
  });
  document.getElementById('doc-viewer-baixar')?.addEventListener('click', () => {
    if (!docViewerUrl || !docViewerAtual) return;
    const a = document.createElement('a');
    a.href = docViewerUrl;
    a.download = docViewerAtual.nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
  });
  document.getElementById('doc-viewer-nova-aba')?.addEventListener('click', () => {
    if (docViewerUrl) window.open(docViewerUrl, '_blank', 'noopener');
  });
}

// ─── Copiloto do atendimento ──────────────────────────────────────

let copilotoSeq = 0;

function el(tag, cls, texto) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (texto !== undefined) n.textContent = texto;
  return n;
}

// Markdown mínimo e seguro (sem innerHTML): títulos, listas e **negrito**.
function markdownSeguro(texto) {
  const frag = document.createDocumentFragment();
  const inline = (alvo, t) => t.split(/(\*\*[^*]+\*\*)/g).forEach(p => {
    if (/^\*\*[^*]+\*\*$/.test(p)) alvo.append(el('b', null, p.slice(2, -2)));
    else if (p) alvo.append(p);
  });
  let lista = null;
  for (const bruta of String(texto || '').split(/\r?\n/)) {
    const linha = bruta.trim();
    if (!linha) { lista = null; continue; }
    const titulo = linha.match(/^#{1,6}\s+(.*)$/);
    const item = linha.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (titulo) {
      lista = null;
      const h = el('h4', 'copiloto-atd-titulo');
      inline(h, titulo[1].replace(/\*\*/g, ''));
      if (/aten[çc][ãa]o/i.test(titulo[1])) h.classList.add('atencao');
      frag.append(h);
    } else if (item) {
      if (!lista) { lista = el('ul', 'copiloto-atd-lista'); frag.append(lista); }
      const li = el('li');
      inline(li, item[1]);
      lista.append(li);
    } else {
      lista = null;
      const p = el('p');
      inline(p, linha);
      frag.append(p);
    }
  }
  return frag;
}

function marcarCopilotoDesatualizado() {
  const q = document.getElementById('copiloto-atd-quando');
  if (q) { q.textContent = 'Há novidades: clique em Reanalisar'; q.classList.add('desatualizada'); }
}

function renderizarCopiloto(r) {
  const corpo = document.getElementById('copiloto-atd-corpo');
  const quando = document.getElementById('copiloto-atd-quando');
  corpo.replaceChildren();
  if (quando) {
    quando.classList.remove('desatualizada');
    quando.textContent = r.geradoEm ? `Análise de ${formatarDataHora(r.geradoEm)}${r.doCache ? ' (sem mudanças desde então)' : ''}` : '';
  }

  const res = r.resumo || {};
  corpo.append(el('p', 'copiloto-atd-resumo',
    `${res.tramites ?? 0} trâmite(s) · ${res.mensagensPaciente ?? 0} mensagem(ns) do paciente · ${res.documentos ?? 0} documento(s) · ${res.sessoes ?? 0} sessão(ões)`));

  if (r.alertas?.length) {
    const box = el('div', 'copiloto-atd-alertas');
    r.alertas.forEach(a => {
      const linha = el('div', `copiloto-atd-alerta sev-${String(a.severidade || '').toLowerCase()}`);
      linha.append(el('strong', null, `${a.severidade}: ${a.descricao}`), el('span', null, a.conduta || ''));
      box.append(linha);
    });
    corpo.append(box);
  }

  const pend = el('div', 'copiloto-atd-pendencias');
  pend.append(el('h4', 'copiloto-atd-titulo', 'Pendências'));
  if (!r.pendencias?.length) {
    pend.append(el('p', 'copiloto-atd-ok', 'Nenhuma pendência encontrada nesta consulta.'));
  } else {
    const ul = el('ul', 'copiloto-atd-lista');
    r.pendencias.forEach(p => {
      const li = el('li', `pend-${p.nivel}`);
      li.append(el('span', 'pend-nivel', p.nivel === 'alta' ? 'Urgente' : p.nivel === 'media' ? 'Atenção' : 'Info'), p.texto);
      ul.append(li);
    });
    pend.append(ul);
  }
  corpo.append(pend);

  if (r.analise) {
    const ia = el('div', 'copiloto-atd-ia');
    ia.append(markdownSeguro(r.analise));
    ia.append(el('p', 'copiloto-atd-aviso', 'Apoio à decisão: a conduta final é sua.'));
    corpo.append(ia);
  } else if (r.erro) {
    corpo.append(el('p', 'copiloto-atd-erro', `Parecer da IA indisponível agora: ${r.erro} As pendências acima continuam valendo.`));
  } else if (r.iaHabilitada === false) {
    corpo.append(el('p', 'copiloto-atd-aviso', 'IA desligada no servidor: mostrando só as verificações automáticas.'));
  }
}

async function carregarCopilotoAtd(consulta, forcar) {
  const corpo = document.getElementById('copiloto-atd-corpo');
  const btn = document.getElementById('copiloto-atd-reanalisar');
  if (!corpo) return;
  const seq = ++copilotoSeq;
  const id = consulta.id_agendamento;
  corpo.replaceChildren(el('p', 'copiloto-atd-carregando', forcar
    ? 'Reanalisando esta consulta…'
    : 'Revisando os trâmites, documentos e sessões desta consulta…'));
  document.getElementById('copiloto-atd-quando').textContent = '';
  if (btn) btn.disabled = true;
  try {
    const r = await analisarAtendimentoCopiloto(id, forcar);
    if (seq !== copilotoSeq || consultaSelecionada?.id_agendamento !== id) return;
    renderizarCopiloto(r || {});
  } catch (err) {
    if (seq !== copilotoSeq) return;
    corpo.replaceChildren(el('p', 'copiloto-atd-erro', err.message || 'Não foi possível analisar esta consulta.'));
  } finally {
    if (seq === copilotoSeq && btn) btn.disabled = false;
  }
}

function iniciarCopilotoAtd() {
  document.getElementById('copiloto-atd-reanalisar')?.addEventListener('click', () => {
    if (consultaSelecionada) carregarCopilotoAtd(consultaSelecionada, true);
  });
  const toggle = document.getElementById('copiloto-atd-toggle');
  toggle?.addEventListener('click', () => {
    const corpo = document.getElementById('copiloto-atd-corpo');
    const abrir = corpo.hidden;
    corpo.hidden = !abrir;
    toggle.setAttribute('aria-expanded', abrir ? 'true' : 'false');
  });
}

window.addEventListener('DOMContentLoaded', () => {
  iniciarVisualizador();
  iniciarCopilotoAtd();
});
