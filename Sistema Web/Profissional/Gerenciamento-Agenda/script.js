const HORARIOS_PREDEFINIDOS = [
  '07:00','07:30','08:00','08:30','09:00','09:30',
  '10:00','10:30','11:00','11:30','12:00','12:30',
  '13:00','13:30','14:00','14:30','15:00','15:30',
  '16:00','16:30','17:00','17:30','18:00','18:30'
];

let horariosSelecionados = new Set();
let slotsPublicados = [];

// Gerenciamento persistente dos tipos de atendimento no LocalStorage
function obterAtendimentosSalvos() {
  const salvos = localStorage.getItem('agenda_atendimentos');
  return salvos ? JSON.parse(salvos) : ['Fisioterapia Geral', 'Avaliação Inicial', 'Pilates Solo'];
}

function atualizarDropdownAtendimentos() {
  const select = document.getElementById('atendimento-select');
  if (!select) return;
  const atendimentos = obterAtendimentosSalvos();
  select.innerHTML = atendimentos.map(a => `<option value="${a}">${a}</option>`).join('');
}

// Vincula o nome do atendimento a uma chave única (Data + Horário) para o front recuperar sem depender do banco
function salvarMapeamentoAtendimentoLocal(data, horario, tipo) {
  const mapa = JSON.parse(localStorage.getItem('mapa_atendimentos_slots') || '{}');
  const dataLimpa = String(data).substring(0, 10);
  const horaLimpa = String(horario).substring(0, 5);
  mapa[`${dataLimpa}_${horaLimpa}`] = tipo;
  localStorage.setItem('mapa_atendimentos_slots', JSON.stringify(mapa));
}

function obterAtendimentoLocal(data, horario) {
  const mapa = JSON.parse(localStorage.getItem('mapa_atendimentos_slots') || '{}');
  const dataLimpa = String(data).substring(0, 10);
  const horaLimpa = String(horario).substring(0, 5);
  return mapa[`${dataLimpa}_${horaLimpa}`];
}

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

function escaparHtml(texto) {
  return String(texto ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function formatarHorario(h) {
  return h ? String(h).substring(0, 5) : '';
}

function atualizarPreview() {
  const preview = document.getElementById('selected-preview');
  const count = document.getElementById('count-selected');
  if (!preview || !count) return;
  if (horariosSelecionados.size > 0) {
    preview.style.display = 'flex';
    count.textContent = horariosSelecionados.size;
  } else {
    preview.style.display = 'none';
  }
}

// Grade inteligente que impede a seleção de horários repetidos já publicados
function construirGrade(dataSelecionada) {
  const grid = document.getElementById('time-slots-grid');
  const hint = document.getElementById('slots-hint');
  if (!grid) return;
  grid.innerHTML = '';
  horariosSelecionados.clear();
  atualizarPreview();

  if (!dataSelecionada) {
    if (hint) { hint.style.display = 'block'; hint.textContent = 'Selecione uma data para ver os horários.'; }
    return;
  }
  if (hint) hint.style.display = 'none';

  const jaPublicados = new Set(
    slotsPublicados
      .filter(s => String(s.data_disponivel).substring(0, 10) === dataSelecionada)
      .map(s => formatarHorario(s.horario))
  );

  HORARIOS_PREDEFINIDOS.forEach(hora => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'time-slot-btn';
    btn.textContent = hora;
    btn.dataset.hora = hora;

    if (jaPublicados.has(hora)) {
      btn.classList.add('ocupado');
      btn.style.opacity = '0.4';
      btn.style.cursor = 'not-allowed';
      btn.title = 'Horário já publicado para este dia!';
    } else {
      btn.addEventListener('click', () => {
        if (horariosSelecionados.has(hora)) {
          horariosSelecionados.delete(hora);
          btn.classList.remove('selected');
        } else {
          horariosSelecionados.add(hora);
          btn.classList.add('selected');
        }
        atualizarPreview();
      });
    }

    grid.appendChild(btn);
  });
}

async function carregarSlots() {
  const container = document.getElementById('agenda-publicada-container') || document.getElementById('published-slots-container');
  const emptyState = document.getElementById('slots-empty-state');

  try {
    slotsPublicados = await apiRequest('GET', '/agendamentos/disponibilidade') || [];
  } catch {
    slotsPublicados = [];
  }

  if (!container) return;
  container.innerHTML = '';

  if (slotsPublicados.length === 0) {
    container.innerHTML = `
      <div class="empty-list">
        <span class="material-symbols-outlined" style="font-size:2.5rem;color:#D1FAE5;margin-bottom:10px;display:block;">event_busy</span>
        <p>Nenhum horário publicado ainda.</p>
      </div>`;
    if (emptyState) emptyState.style.display = 'flex';
    return;
  }
  if (emptyState) emptyState.style.display = 'none';

  renderizarAgendaPublicada(container);
}

// ─── AGENDA PUBLICADA: semana › dia › horários (recolhível) ───────────────────

const DIAS_SEMANA_CURTO = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const pubAbertos = new Set();   // chaves abertas ("s:2026-11-30", "d:2026-12-01"), mantidas entre recargas
let pubIniciado = false;
let pubFiltro = '';              // '' = todas, 'avulso', ou id da predefinição

function dataUTC(iso) {
  const [a, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d));
}

function isoUTC(dt) {
  return dt.toISOString().slice(0, 10);
}

function inicioDaSemana(iso) {
  const dt = dataUTC(iso);
  const desloc = (dt.getUTCDay() + 6) % 7; // semana começa na segunda
  dt.setUTCDate(dt.getUTCDate() - desloc);
  return isoUTC(dt);
}

function ddmm(iso) {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

function origemDoSlot(s) {
  return s.id_predefinicao ? String(s.id_predefinicao) : 'avulso';
}

function tipoDoSlotPublicado(s) {
  return s.servico || s.especialidade || s.tipo || s.tipo_atendimento ||
    obterAtendimentoLocal(s.data_disponivel, s.horario) || 'Atendimento Geral';
}

function plural(n, um, varios) {
  return `${n} ${n === 1 ? um : varios}`;
}

function criarNivel(chave, classe, rotuloHTML, contagem, abertoPadrao) {
  const bloco = document.createElement('div');
  bloco.className = `pub-nivel ${classe}`;
  const aberto = pubAbertos.has(chave) || (!pubIniciado && abertoPadrao);
  if (aberto) pubAbertos.add(chave);

  const cab = document.createElement('button');
  cab.type = 'button';
  cab.className = 'pub-cab';
  cab.setAttribute('aria-expanded', aberto ? 'true' : 'false');
  cab.innerHTML = `
    <span class="material-symbols-outlined pub-seta" aria-hidden="true">chevron_right</span>
    <span class="pub-rotulo">${rotuloHTML}</span>
    <span class="pub-contagem">${contagem}</span>`;

  const corpo = document.createElement('div');
  corpo.className = 'pub-corpo';
  corpo.hidden = !aberto;

  cab.addEventListener('click', () => {
    const abrir = corpo.hidden;
    corpo.hidden = !abrir;
    cab.setAttribute('aria-expanded', abrir ? 'true' : 'false');
    if (abrir) pubAbertos.add(chave); else pubAbertos.delete(chave);
  });

  bloco.append(cab, corpo);
  return { bloco, corpo };
}

async function removerSlotPublicado(s, btn) {
  btn.disabled = true;
  try {
    await apiRequest('DELETE', `/agendamentos/disponibilidade/${encodeURIComponent(s.id_disponibilidade)}`);
    if (typeof showNotification === 'function') showNotification('Horário removido.');
    await carregarSlots();
    const dataInput = document.getElementById('data-disponivel');
    if (dataInput?.value) construirGrade(dataInput.value);
  } catch (err) {
    btn.disabled = false;
    if (typeof showNotification === 'function') showNotification(err.message || 'Erro ao remover.', 'error');
  }
}

function montarHorariosDoDia(corpo, slots) {
  // Agrupa por origem + tipo para não repetir as mesmas informações em cada horário.
  const grupos = new Map();
  slots.forEach(s => {
    const chave = `${origemDoSlot(s)}|${tipoDoSlotPublicado(s)}`;
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(s);
  });

  grupos.forEach(lista => {
    const s0 = lista[0];
    const grupo = document.createElement('div');
    grupo.className = 'pub-grupo';
    const titulo = document.createElement('div');
    titulo.className = 'pub-grupo-titulo';
    const origem = s0.nome_predefinicao ? s0.nome_predefinicao : 'Liberado à mão';
    titulo.textContent = `${origem} · ${tipoDoSlotPublicado(s0)}`;
    const grade = document.createElement('div');
    grade.className = 'pub-chips';

    lista.forEach(s => {
      const chip = document.createElement('span');
      chip.className = `pub-chip${s.id_predefinicao ? ' pub-chip-predef' : ''}`;
      const vagas = Number(s.vagas) || 0;
      chip.title = `${formatarHorario(s.horario)} — ${plural(vagas, 'vaga', 'vagas')}`;
      chip.innerHTML = `<strong>${formatarHorario(s.horario)}</strong>${vagas > 1 ? `<small>${vagas}v</small>` : ''}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pub-chip-x';
      btn.setAttribute('aria-label', `Remover horário ${formatarHorario(s.horario)}`);
      btn.textContent = '×';
      btn.addEventListener('click', e => { e.stopPropagation(); removerSlotPublicado(s, btn); });
      chip.appendChild(btn);
      grade.appendChild(chip);
    });

    grupo.append(titulo, grade);
    corpo.appendChild(grupo);
  });
}

function montarFiltroPublicada(container) {
  const barra = document.createElement('div');
  barra.className = 'pub-barra';

  const origens = new Map();
  slotsPublicados.forEach(s => {
    const k = origemDoSlot(s);
    if (!origens.has(k)) origens.set(k, k === 'avulso' ? 'Liberados à mão' : (s.nome_predefinicao || 'Predefinição'));
  });
  if (pubFiltro && !origens.has(pubFiltro)) pubFiltro = '';

  const select = document.createElement('select');
  select.className = 'type-select pub-filtro';
  select.setAttribute('aria-label', 'Mostrar horários de');
  select.innerHTML = '<option value="">Todas as origens</option>';
  origens.forEach((nome, k) => {
    const opt = document.createElement('option');
    opt.value = k;
    opt.textContent = nome;
    select.appendChild(opt);
  });
  select.value = pubFiltro;
  select.addEventListener('change', () => { pubFiltro = select.value; renderizarAgendaPublicada(container); });

  const expandir = document.createElement('button');
  expandir.type = 'button';
  expandir.className = 'pub-btn';
  expandir.textContent = 'Expandir tudo';
  expandir.addEventListener('click', () => {
    container.querySelectorAll('.pub-nivel').forEach(n => n.dataset.chave && pubAbertos.add(n.dataset.chave));
    renderizarAgendaPublicada(container);
  });

  const recolher = document.createElement('button');
  recolher.type = 'button';
  recolher.className = 'pub-btn';
  recolher.textContent = 'Recolher tudo';
  recolher.addEventListener('click', () => { pubAbertos.clear(); renderizarAgendaPublicada(container); });

  barra.append(select, expandir, recolher);
  return barra;
}

function renderizarAgendaPublicada(container) {
  container.innerHTML = '';
  container.appendChild(montarFiltroPublicada(container));

  const visiveis = slotsPublicados.filter(s => !pubFiltro || origemDoSlot(s) === pubFiltro);
  if (!visiveis.length) {
    const vazio = document.createElement('div');
    vazio.className = 'empty-list';
    vazio.textContent = 'Nenhum horário para este filtro.';
    container.appendChild(vazio);
    return;
  }

  // semana -> dia -> horários
  const semanas = new Map();
  visiveis.forEach(s => {
    const dia = String(s.data_disponivel).substring(0, 10);
    const sem = inicioDaSemana(dia);
    if (!semanas.has(sem)) semanas.set(sem, new Map());
    const dias = semanas.get(sem);
    if (!dias.has(dia)) dias.set(dia, []);
    dias.get(dia).push(s);
  });

  [...semanas.keys()].sort().forEach((sem, idx) => {
    const dias = semanas.get(sem);
    const fimSem = new Date(dataUTC(sem)); fimSem.setUTCDate(fimSem.getUTCDate() + 6);
    const totalSem = [...dias.values()].reduce((n, l) => n + l.length, 0);
    const { bloco, corpo } = criarNivel(
      `s:${sem}`, 'pub-semana',
      `<span class="material-symbols-outlined pub-icone" aria-hidden="true">date_range</span>Semana ${ddmm(sem)} – ${ddmm(isoUTC(fimSem))}`,
      `${plural(totalSem, 'horário', 'horários')} · ${plural(dias.size, 'dia', 'dias')}`,
      idx === 0
    );
    bloco.dataset.chave = `s:${sem}`;

    [...dias.keys()].sort().forEach(dia => {
      const slots = dias.get(dia).sort((a, b) => String(a.horario).localeCompare(String(b.horario)));
      const faixa = `${formatarHorario(slots[0].horario)}–${formatarHorario(slots[slots.length - 1].horario)}`;
      const nivelDia = criarNivel(
        `d:${dia}`, 'pub-dia',
        `${DIAS_SEMANA_CURTO[dataUTC(dia).getUTCDay()]} ${ddmm(dia)}`,
        `${plural(slots.length, 'horário', 'horários')} · ${faixa}`,
        false
      );
      nivelDia.bloco.dataset.chave = `d:${dia}`;
      montarHorariosDoDia(nivelDia.corpo, slots);
      corpo.appendChild(nivelDia.bloco);
    });

    container.appendChild(bloco);
  });
  pubIniciado = true;
}

window.addEventListener('DOMContentLoaded', async () => {
  if (typeof verificarAutenticacao === "function") {
    if (!verificarAutenticacao()) return;
  }
  
  gerenciarMenuMobile();
  atualizarDropdownAtendimentos();

  const btnAddAtendimento = document.getElementById('btn-add-atendimento');
  const inputNovoAtendimento = document.getElementById('novo-atendimento-input');
  const btnDelAtendimento = document.getElementById('btn-del-atendimento');
  const selectAtendimento = document.getElementById('atendimento-select');

  if (btnAddAtendimento && inputNovoAtendimento) {
    btnAddAtendimento.addEventListener('click', () => {
      const valor = inputNovoAtendimento.value.trim();
      if (!valor) return;
      const atuais = obterAtendimentosSalvos();
      if (!atuais.includes(valor)) {
        atuais.push(valor);
        localStorage.setItem('agenda_atendimentos', JSON.stringify(atuais));
        atualizarDropdownAtendimentos();
        selectAtendimento.value = valor;
        inputNovoAtendimento.value = '';
        if (typeof showNotification === "function") showNotification('Tipo de atendimento adicionado!');
      }
    });
  }

  if (btnDelAtendimento && selectAtendimento) {
    btnDelAtendimento.addEventListener('click', () => {
      const selecionado = selectAtendimento.value;
      if (!selecionado) return;
      let atuais = obterAtendimentosSalvos();
      atuais = atuais.filter(a => a !== selecionado);
      localStorage.setItem('agenda_atendimentos', JSON.stringify(atuais));
      atualizarDropdownAtendimentos();
      if (typeof showNotification === "function") showNotification('Tipo de atendimento removido.');
    });
  }

  const dropdownBody = document.getElementById('dropdown-body');
  if (dropdownBody) dropdownBody.innerHTML = '<div class="dropdown-item" style="text-align:center;color:#9ca3af;">Nenhuma notificação.</div>';

  const bell = document.getElementById('bell-button');
  const notiDropdown = document.getElementById('noti-dropdown');
  if (bell && notiDropdown) {
    bell.addEventListener('click', (e) => { e.stopPropagation(); notiDropdown.classList.toggle('show'); });
    document.addEventListener('click', () => notiDropdown.classList.remove('show'));
  }

  await carregarSlots();

  const dataInput = document.getElementById('data-disponivel');
  if (dataInput) {
    dataInput.addEventListener('change', () => construirGrade(dataInput.value));
    const hoje = new Date().toISOString().split('T')[0];
    dataInput.min = hoje;
  }

  const btnLiberar = document.getElementById('btn-liberar');
  if (btnLiberar) {
    btnLiberar.addEventListener('click', async () => {
      const data = dataInput?.value;
      const vagas = parseInt(document.getElementById('vagas-input')?.value || '1');
      const atendimentoSelecionado = selectAtendimento?.value || 'Geral';

      if (!data) { if (typeof showNotification === "function") showNotification('Selecione uma data.', 'error'); return; }
      if (horariosSelecionados.size === 0) { if (typeof showNotification === "function") showNotification('Selecione pelo menos um horário.', 'error'); return; }

      btnLiberar.textContent = 'Publicando...';
      btnLiberar.disabled = true;

      let erros = 0;
      let ultimoErro = '';
      for (const horario of [...horariosSelecionados].sort()) {
        try {
          const horaFormatada = horario + ':00';
          
          // Salva localmente antes de enviar para garantir que o front-end lembre qual tipo foi selecionado
          salvarMapeamentoAtendimentoLocal(data, horaFormatada, atendimentoSelecionado);

          await apiRequest('POST', '/agendamentos/disponibilidade', { 
            data, 
            horario: horaFormatada, 
            vagas,
            servico: atendimentoSelecionado,
            especialidade: atendimentoSelecionado
          });
        } catch (err) {
          erros++;
          ultimoErro = err?.message || '';
        }
      }

      btnLiberar.textContent = 'Liberar Horários na Agenda';
      btnLiberar.disabled = false;

      if (erros === 0) {
        if (typeof showNotification === "function") showNotification(`${horariosSelecionados.size} horário(s) publicado(s) com sucesso!`);
      } else {
        if (typeof showNotification === "function") showNotification(`${erros} horário(s) com erro. ${ultimoErro || 'Verifique conflitos.'}`, 'warning');
      }

      await carregarSlots();
      if (data) construirGrade(data);
    });
  }
});
// ─── PREDEFINIÇÕES DE HORÁRIO E BLOQUEIOS ─────────────────────────────────────

const DIAS_CURTO = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
let predefEditandoId = null;
let predefPreviaSeq = 0;
let predefPreviaTimer = null;

function avisar(msg, tipo) {
  if (typeof showNotification === 'function') showNotification(msg, tipo);
}

function hojeLocalStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function minutosDe(h) {
  const [a, b] = String(h).split(':').map(Number);
  return a * 60 + b;
}

function diasSelecionados() {
  return [...document.querySelectorAll('#predef-dias button[aria-pressed="true"]')].map(b => Number(b.dataset.dia));
}

function lerFormPredef() {
  const v = id => document.getElementById(id)?.value.trim() || '';
  return {
    nome: v('predef-nome'),
    dias_semana: diasSelecionados(),
    hora_inicio: v('predef-inicio'),
    hora_fim: v('predef-fim'),
    intervalo_inicio: v('predef-int-inicio') || null,
    intervalo_fim: v('predef-int-fim') || null,
    duracao_min: Number(v('predef-duracao')),
    vagas: Number(v('predef-vagas')),
    servico: v('predef-servico') || null,
    data_inicio: v('predef-data-inicio'),
    data_fim: v('predef-data-fim') || null,
    ativa: !!document.getElementById('predef-ativa')?.checked,
  };
}

// Mesmas regras do servidor, para avisar antes de enviar.
function validarFormPredef(d, exigirNome = true) {
  if (exigirNome && (!d.nome || d.nome.length > 80)) return 'Informe um nome de até 80 caracteres.';
  if (!d.dias_semana.length) return 'Escolha pelo menos um dia da semana.';
  if (!RE_HORA.test(d.hora_inicio) || !RE_HORA.test(d.hora_fim)) return 'Informe o início e o fim do expediente.';
  if (minutosDe(d.hora_fim) <= minutosDe(d.hora_inicio)) return 'O fim do expediente deve ser depois do início.';
  if (d.intervalo_inicio || d.intervalo_fim) {
    if (!RE_HORA.test(d.intervalo_inicio || '') || !RE_HORA.test(d.intervalo_fim || '')) return 'Informe o início e o fim do intervalo.';
    if (minutosDe(d.intervalo_fim) <= minutosDe(d.intervalo_inicio)) return 'O fim do intervalo deve ser depois do início.';
    if (minutosDe(d.intervalo_inicio) < minutosDe(d.hora_inicio) || minutosDe(d.intervalo_fim) > minutosDe(d.hora_fim)) {
      return 'O intervalo deve ficar dentro do expediente.';
    }
  }
  if (!Number.isInteger(d.duracao_min) || d.duracao_min < 5 || d.duracao_min > 480) return 'A duração da sessão deve ser de 5 a 480 minutos.';
  if (!Number.isInteger(d.vagas) || d.vagas < 1 || d.vagas > 50) return 'Vagas por horário devem ser de 1 a 50.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.data_inicio)) return 'Informe a data de início.';
  if (d.data_fim && d.data_fim < d.data_inicio) return 'A data de fim deve ser igual ou depois da data de início.';
  if (d.data_fim && d.data_fim < hojeLocalStr()) return 'A data de fim já passou.';
  return null;
}

function mostrarErroPredef(msg) {
  const el = document.getElementById('predef-erro');
  if (!el) return;
  el.textContent = msg || '';
  el.hidden = !msg;
}

function agendarPrevia() {
  clearTimeout(predefPreviaTimer);
  predefPreviaTimer = setTimeout(atualizarPreviaPredef, 400);
}

async function atualizarPreviaPredef() {
  const box = document.getElementById('predef-previa');
  if (!box) return;
  const d = lerFormPredef();
  const erro = validarFormPredef(d, false);
  box.classList.remove('aviso');
  if (erro) { box.textContent = erro; box.classList.add('aviso'); return; }
  if (!d.ativa) { box.textContent = 'Predefinição pausada: nenhum horário será gerado agora.'; return; }

  const seq = ++predefPreviaSeq;
  box.textContent = 'Calculando…';
  try {
    const p = await previaPredefinicao({ ...d, nome: d.nome || 'Prévia', id_predefinicao: predefEditandoId });
    if (seq !== predefPreviaSeq || !p) return; // chegou resposta antiga
    if (!p.total) {
      box.textContent = 'Nenhum horário novo será gerado (já existem, estão bloqueados ou o período já passou).';
      box.classList.add('aviso');
      return;
    }
    const periodo = p.indeterminado
      ? `até ${formatarDataBR(p.ultimo_dia)} (as próximas 4 semanas; depois a agenda continua sendo gerada todo dia)`
      : `de ${formatarDataBR(p.primeiro_dia)} até ${formatarDataBR(p.ultimo_dia)}`;
    box.textContent = `Vai gerar ${p.total} horário${p.total !== 1 ? 's' : ''} ${periodo}. São ${p.por_dia} por dia de atendimento.`;
  } catch (err) {
    if (seq !== predefPreviaSeq) return;
    box.textContent = err.message || 'Não foi possível calcular a prévia.';
    box.classList.add('aviso');
  }
}

function abrirFormPredef(pred) {
  const form = document.getElementById('form-predef');
  if (!form) return;
  predefEditandoId = pred ? pred.id_predefinicao : null;
  document.getElementById('predef-form-titulo').textContent = pred ? `Editar: ${pred.nome}` : 'Nova predefinição';
  const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val ?? ''; };
  set('predef-nome', pred?.nome || '');
  set('predef-inicio', pred?.hora_inicio || '08:00');
  set('predef-fim', pred?.hora_fim || '18:00');
  set('predef-int-inicio', pred?.intervalo_inicio || '');
  set('predef-int-fim', pred?.intervalo_fim || '');
  set('predef-duracao', pred?.duracao_min || 50);
  set('predef-vagas', pred?.vagas || 1);
  set('predef-servico', pred?.servico || '');
  set('predef-data-inicio', pred?.data_inicio || hojeLocalStr());
  set('predef-data-fim', pred?.data_fim || '');
  document.getElementById('predef-ativa').checked = pred ? !!pred.ativa : true;
  const dias = pred ? pred.dias_semana.map(Number) : [1, 2, 3, 4, 5];
  document.querySelectorAll('#predef-dias button').forEach(b => {
    b.setAttribute('aria-pressed', dias.includes(Number(b.dataset.dia)) ? 'true' : 'false');
  });
  mostrarErroPredef('');
  form.hidden = false;
  document.getElementById('btn-nova-predef').hidden = true;
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  document.getElementById('predef-nome')?.focus({ preventScroll: true });
  atualizarPreviaPredef();
}

function fecharFormPredef() {
  const form = document.getElementById('form-predef');
  if (form) form.hidden = true;
  document.getElementById('btn-nova-predef').hidden = false;
  predefEditandoId = null;
  predefPreviaSeq++;
}

function mostrarConflitos(lista, titulo) {
  const painel = document.getElementById('painel-conflitos');
  const ul = document.getElementById('conflitos-lista');
  if (!painel || !ul) return;
  if (!lista || !lista.length) { painel.hidden = true; return; }
  document.getElementById('conflitos-titulo').textContent = titulo || 'Horários com paciente que não foram alterados';
  ul.replaceChildren(...lista.map(c => {
    const li = document.createElement('li');
    li.textContent = `${formatarDataBR(c.data)} às ${c.horario} — ${c.paciente} (${c.status})`;
    return li;
  }));
  painel.hidden = false;
  painel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function recarregarAgendaPublicada() {
  await carregarSlots();
  const dataInput = document.getElementById('data-disponivel');
  if (dataInput?.value) construirGrade(dataInput.value);
}

function descreverPredef(p) {
  const dias = [1, 2, 3, 4, 5, 6, 0].filter(d => p.dias_semana.map(Number).includes(d)).map(d => DIAS_CURTO[d]).join(', ');
  const intervalo = p.intervalo_inicio ? ` · intervalo ${p.intervalo_inicio}–${p.intervalo_fim}` : '';
  const tipo = p.servico === 'Ambos' ? 'Fisioterapia ou Pilates' : (p.servico || 'sem tipo definido');
  const periodo = p.data_fim
    ? `De ${formatarDataBR(p.data_inicio)} até ${formatarDataBR(p.data_fim)}`
    : `A partir de ${formatarDataBR(p.data_inicio)}, sem data de fim`;
  return [
    `${dias} · ${p.hora_inicio}–${p.hora_fim}${intervalo}`,
    `Sessões de ${p.duracao_min} min · ${p.vagas} vaga${p.vagas > 1 ? 's' : ''} por horário · ${tipo}`,
    periodo,
    `${p.horarios_futuros} horário${p.horarios_futuros !== 1 ? 's' : ''} na agenda${p.horarios_com_paciente ? ` (${p.horarios_com_paciente} com paciente)` : ''}`,
  ];
}

async function executarAcaoPredef(btn, fn) {
  const botoes = btn.closest('.predef-item')?.querySelectorAll('button') || [btn];
  botoes.forEach(b => { b.disabled = true; });
  try {
    await fn();
  } catch (err) {
    avisar(err.message || 'Não foi possível concluir.', 'error');
  } finally {
    botoes.forEach(b => { b.disabled = false; });
  }
}

function renderizarPredefinicoes(lista) {
  const cont = document.getElementById('predef-lista');
  if (!cont) return;
  cont.replaceChildren();
  if (!lista.length) {
    cont.innerHTML = '<div class="predef-vazio">Nenhuma predefinição ainda. Crie uma para a agenda se preencher sozinha.</div>';
    return;
  }
  lista.forEach(p => {
    const item = document.createElement('article');
    item.className = `predef-item${p.ativa ? '' : ' pausada'}`;
    item.innerHTML = `
      <div class="predef-item-topo">
        <span class="predef-item-nome"></span>
        <span class="predef-badge ${p.ativa ? '' : 'pausada'}">${p.ativa ? 'Ativa' : 'Pausada'}</span>
      </div>
      <div class="predef-item-info"></div>
      <div class="predef-item-acoes">
        <button type="button" class="predef-acao" data-acao="editar">Editar</button>
        <button type="button" class="predef-acao" data-acao="ativa">${p.ativa ? 'Pausar' : 'Reativar'}</button>
        <button type="button" class="predef-acao perigo" data-acao="excluir">Excluir</button>
      </div>`;
    item.querySelector('.predef-item-nome').textContent = p.nome;
    const info = item.querySelector('.predef-item-info');
    descreverPredef(p).forEach(linha => {
      const div = document.createElement('div');
      div.textContent = linha;
      info.appendChild(div);
    });

    item.querySelector('[data-acao="editar"]').addEventListener('click', () => abrirFormPredef(p));

    item.querySelector('[data-acao="ativa"]').addEventListener('click', e => executarAcaoPredef(e.currentTarget, async () => {
      const r = await ativarPredefinicao(p.id_predefinicao, !p.ativa);
      avisar(p.ativa
        ? `"${p.nome}" pausada. ${r?.removidos ?? 0} horário(s) livre(s) retirado(s).`
        : `"${p.nome}" reativada. ${r?.gerados ?? 0} horário(s) gerado(s).`);
      await Promise.all([carregarPredefinicoes(), recarregarAgendaPublicada()]);
      mostrarConflitos(r?.conflitos, `Pausar "${p.nome}": horários com paciente que continuam na agenda`);
    }));

    item.querySelector('[data-acao="excluir"]').addEventListener('click', () => {
      if (item.querySelector('.predef-confirmar')) return;
      const box = document.createElement('div');
      box.className = 'predef-confirmar';
      box.innerHTML = `<span>Excluir? Os horários livres futuros saem da agenda; os que têm paciente ficam.</span>
        <button type="button" class="predef-acao perigo" data-acao="confirmar">Confirmar exclusão</button>
        <button type="button" class="predef-acao" data-acao="cancelar">Cancelar</button>`;
      box.querySelector('[data-acao="cancelar"]').addEventListener('click', () => box.remove());
      box.querySelector('[data-acao="confirmar"]').addEventListener('click', e => executarAcaoPredef(e.currentTarget, async () => {
        const r = await excluirPredefinicao(p.id_predefinicao);
        avisar(`"${p.nome}" excluída. ${r?.removidos ?? 0} horário(s) livre(s) retirado(s).`);
        if (predefEditandoId === p.id_predefinicao) fecharFormPredef();
        await Promise.all([carregarPredefinicoes(), recarregarAgendaPublicada()]);
        mostrarConflitos(r?.conflitos, `Excluir "${p.nome}": horários com paciente que continuam na agenda`);
      }));
      item.appendChild(box);
    });

    cont.appendChild(item);
  });
}

async function carregarPredefinicoes() {
  try {
    renderizarPredefinicoes(await listarPredefinicoes());
  } catch (err) {
    const cont = document.getElementById('predef-lista');
    if (cont) cont.innerHTML = '<div class="predef-vazio">Não foi possível carregar as predefinições.</div>';
  }
}

function descreverPeriodo(dias) {
  const ini = dias[0].data, fim = dias[dias.length - 1].data;
  if (dias.length === 1) return formatarDataBR(ini);
  const seguidos = Math.round((Date.parse(fim) - Date.parse(ini)) / 86400000) + 1 === dias.length;
  return `${formatarDataBR(ini)} a ${formatarDataBR(fim)} · ${dias.length} dias${seguidos ? '' : ' (alguns já desbloqueados)'}`;
}

function renderizarBloqueios(lista) {
  const cont = document.getElementById('bloqueios-lista');
  if (!cont) return;
  cont.replaceChildren();
  if (!lista.length) {
    cont.innerHTML = '<div class="predef-vazio">Nenhum bloqueio futuro.</div>';
    return;
  }

  // Dias bloqueados juntos (mesmo período) aparecem como um item só.
  const lotes = new Map();
  lista.forEach(b => {
    const k = String(b.id_lote ?? b.id_bloqueio);
    if (!lotes.has(k)) lotes.set(k, []);
    lotes.get(k).push(b);
  });

  [...lotes.entries()]
    .sort((a, b) => a[1][0].data.localeCompare(b[1][0].data))
    .forEach(([idLote, dias]) => {
      const b0 = dias[0];
      const item = document.createElement('div');
      item.className = 'predef-item';
      item.innerHTML = `
        <div class="predef-item-topo">
          <span class="predef-item-nome"></span>
          <button type="button" class="predef-acao" data-acao="tudo">${dias.length > 1 ? 'Desbloquear período' : 'Desbloquear'}</button>
        </div>
        <div class="predef-item-info"></div>`;
      item.querySelector('.predef-item-nome').textContent = descreverPeriodo(dias);
      item.querySelector('.predef-item-info').textContent =
        `${b0.horario ? `Só às ${b0.horario}` : 'Dia inteiro'} · ${b0.motivo || 'Sem motivo informado'}`;

      item.querySelector('[data-acao="tudo"]').addEventListener('click', e => executarAcaoPredef(e.currentTarget, async () => {
        const r = dias.length > 1 ? await desbloquearPeriodoAgenda(idLote) : await desbloquearAgenda(b0.id_bloqueio);
        avisar(`${dias.length > 1 ? `${r?.dias ?? dias.length} dias desbloqueados` : 'Desbloqueado'}. ${r?.gerados ?? 0} horário(s) liberado(s) pelas predefinições.`);
        await Promise.all([carregarBloqueios(), carregarPredefinicoes(), recarregarAgendaPublicada()]);
      }));

      // Período: dá para ver os dias e desbloquear só alguns.
      if (dias.length > 1) {
        const ver = document.createElement('button');
        ver.type = 'button';
        ver.className = 'predef-link bloq-ver-dias';
        ver.textContent = 'Ver dias';
        const sub = document.createElement('div');
        sub.className = 'bloq-dias';
        sub.hidden = true;
        dias.forEach(d => {
          const linha = document.createElement('div');
          linha.className = 'bloq-dia';
          const rot = document.createElement('span');
          rot.textContent = `${DIAS_CURTO[new Date(d.data + 'T12:00:00').getDay()]} ${formatarDataBR(d.data)}`;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'predef-acao';
          btn.textContent = 'Desbloquear dia';
          btn.addEventListener('click', () => executarAcaoPredef(btn, async () => {
            const r = await desbloquearAgenda(d.id_bloqueio);
            avisar(`${formatarDataBR(d.data)} desbloqueado. ${r?.gerados ?? 0} horário(s) liberado(s).`);
            await Promise.all([carregarBloqueios(), carregarPredefinicoes(), recarregarAgendaPublicada()]);
          }));
          linha.append(rot, btn);
          sub.appendChild(linha);
        });
        ver.addEventListener('click', () => {
          sub.hidden = !sub.hidden;
          ver.textContent = sub.hidden ? 'Ver dias' : 'Esconder dias';
        });
        item.append(ver, sub);
      }
      cont.appendChild(item);
    });
}

async function carregarBloqueios() {
  try {
    renderizarBloqueios(await listarBloqueios());
  } catch {
    const cont = document.getElementById('bloqueios-lista');
    if (cont) cont.innerHTML = '<div class="predef-vazio">Não foi possível carregar os bloqueios.</div>';
  }
}

function iniciarPredefinicoes() {
  const form = document.getElementById('form-predef');
  if (!form) return;

  document.getElementById('btn-nova-predef')?.addEventListener('click', () => abrirFormPredef(null));
  document.getElementById('btn-cancelar-predef')?.addEventListener('click', fecharFormPredef);
  document.getElementById('btn-fechar-conflitos')?.addEventListener('click', () => {
    document.getElementById('painel-conflitos').hidden = true;
  });

  document.querySelectorAll('#predef-dias button').forEach(b => {
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => {
      b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
      agendarPrevia();
    });
  });
  form.addEventListener('input', agendarPrevia);
  form.addEventListener('change', agendarPrevia);

  const hoje = hojeLocalStr();
  ['predef-data-fim', 'bloq-data', 'bloq-data-fim'].forEach(id => { const el = document.getElementById(id); if (el) el.min = hoje; });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const d = lerFormPredef();
    const erro = validarFormPredef(d);
    mostrarErroPredef(erro);
    if (erro) return;

    const btn = document.getElementById('btn-salvar-predef');
    btn.disabled = true;
    btn.textContent = 'Salvando…';
    try {
      const editando = predefEditandoId;
      const r = editando ? await editarPredefinicao(editando, d) : await criarPredefinicao(d);
      avisar(editando
        ? `Predefinição atualizada: ${r?.removidos ?? 0} horário(s) livre(s) refeito(s), ${r?.gerados ?? 0} gerado(s).`
        : `Predefinição criada: ${r?.gerados ?? 0} horário(s) gerado(s).`);
      fecharFormPredef();
      await Promise.all([carregarPredefinicoes(), recarregarAgendaPublicada()]);
      if (editando) mostrarConflitos(r?.conflitos, `Editar "${d.nome}": horários com paciente fora da regra nova`);
    } catch (err) {
      mostrarErroPredef(err.message || 'Não foi possível salvar.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Salvar predefinição';
    }
  });

  // Bloqueios
  const formBloq = document.getElementById('form-bloqueio');
  const diaInteiro = document.getElementById('bloq-dia-inteiro');
  const grupoHora = document.getElementById('bloq-horario-grupo');
  diaInteiro?.addEventListener('change', () => { grupoHora.hidden = diaInteiro.checked; });
  document.getElementById('bloq-data')?.addEventListener('change', e => {
    const fimEl = document.getElementById('bloq-data-fim');
    if (fimEl) fimEl.min = e.target.value || hojeLocalStr();
  });

  formBloq?.addEventListener('submit', async e => {
    e.preventDefault();
    const data = document.getElementById('bloq-data').value;
    const dataFim = document.getElementById('bloq-data-fim').value || data;
    const horario = diaInteiro.checked ? null : document.getElementById('bloq-horario').value;
    const motivo = document.getElementById('bloq-motivo').value.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) { avisar('Escolha a data do bloqueio.', 'error'); return; }
    if (data < hojeLocalStr()) { avisar('Não é possível bloquear uma data que já passou.', 'error'); return; }
    if (dataFim < data) { avisar('A data "Até" deve ser igual ou depois da data "De".', 'error'); return; }
    if ((Date.parse(dataFim) - Date.parse(data)) / 86400000 >= 366) { avisar('O bloqueio pode ter no máximo 1 ano.', 'error'); return; }
    if (!diaInteiro.checked && !RE_HORA.test(horario || '')) { avisar('Informe o horário a bloquear.', 'error'); return; }
    if (motivo.length > 120) { avisar('O motivo pode ter até 120 caracteres.', 'error'); return; }

    const btn = document.getElementById('btn-bloquear');
    btn.disabled = true;
    btn.textContent = 'Bloqueando…';
    try {
      const r = await bloquearAgenda({ data, data_fim: dataFim, horario, motivo: motivo || null });
      const oque = (r?.dias ?? 1) > 1 ? `${r.dias} dias bloqueados` : `${horario ? 'Horário' : 'Dia'} bloqueado`;
      avisar(`${oque}. ${r?.removidos ?? 0} horário(s) livre(s) retirado(s).`);
      formBloq.reset();
      grupoHora.hidden = true;
      await Promise.all([carregarBloqueios(), carregarPredefinicoes(), recarregarAgendaPublicada()]);
      const periodoTxt = dataFim !== data ? `${formatarDataBR(data)} a ${formatarDataBR(dataFim)}` : formatarDataBR(data);
      mostrarConflitos(r?.conflitos, `Bloqueio de ${periodoTxt}: horários com paciente que continuam na agenda`);
    } catch (err) {
      avisar(err.message || 'Não foi possível bloquear.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Bloquear';
    }
  });

  carregarPredefinicoes();
  carregarBloqueios();
}

window.addEventListener('DOMContentLoaded', () => {
  if (typeof getToken === 'function' && !getToken()) return;
  iniciarPredefinicoes();
});
