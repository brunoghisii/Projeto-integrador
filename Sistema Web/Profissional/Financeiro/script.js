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

function formatarBRL(valor) {
  return `R$ ${parseFloat(valor || 0).toFixed(2).replace('.', ',')}`;
}

function formatarDataBR(dataString) {
  if (!dataString) return '--/--/----';
  const p = String(dataString).substring(0, 10).split('-');
  return `${p[2]}/${p[1]}/${p[0]}`;
}

let faturamentos = [];

const FORMAS_PAGAMENTO = ['Dinheiro', 'PIX', 'Cartão de Débito', 'Cartão de Crédito', 'Transferência'];

function escaparHtml(texto) {
  return String(texto ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function temValor(f) {
  return f.valor !== null && f.valor !== undefined && f.valor !== '';
}

function situacao(f) {
  if (f.status === 'Cancelado') return { badge: '<span class="badge-cancelado">Cancelada</span>', row: 'row-cancelado' };
  if (f.status === 'Pago') return { badge: '<span class="badge-pago">Recebido</span>', row: 'row-pago' };
  if (!temValor(f)) return { badge: '<span class="badge-apos">A combinar</span>', row: 'row-apos' };
  return { badge: '<span class="badge-pendente-fin">A receber</span>', row: 'row-pendente' };
}

function lerValor(input) {
  const txt = String(input.value || '').trim().replace(',', '.');
  if (!txt) return null;
  const n = Number(txt);
  return Number.isFinite(n) && n >= 0 && n <= 100000 ? Math.round(n * 100) / 100 : NaN;
}

function renderizarFaturamentos(lista) {
  const tbody = document.getElementById('finance-rows');
  const empty = document.getElementById('finance-empty');
  const wrapper = document.getElementById('finance-table-wrapper');
  if (!tbody) return;

  tbody.innerHTML = '';
  if (!lista || lista.length === 0) {
    if (wrapper) wrapper.style.display = 'none';
    if (empty) empty.style.display = 'flex';
    return;
  }
  if (wrapper) wrapper.style.display = 'block';
  if (empty) empty.style.display = 'none';

  lista.forEach(f => {
    const sit = situacao(f);
    const pendente = f.status === 'Pendente';
    const tr = document.createElement('tr');
    tr.className = sit.row;

    const valorHTML = pendente
      ? `<div class="fat-valor">
           <span>R$</span>
           <input type="number" class="fat-valor-input" min="0" max="100000" step="0.01" placeholder="A combinar"
                  value="${temValor(f) ? Number(f.valor).toFixed(2) : ''}" aria-label="Valor da consulta">
           <button type="button" class="fat-btn-sec fat-salvar-valor" title="Salvar valor">
             <span class="material-symbols-outlined">save</span>
           </button>
         </div>
         <span class="fat-valor-print">${temValor(f) ? formatarBRL(f.valor) : 'A combinar'}</span>`
      : `<strong style="color:#046C4E;">${temValor(f) ? formatarBRL(f.valor) : '—'}</strong>`;

    const recebidoHTML = f.status === 'Pago'
      ? `${formatarDataBR(f.data_pagamento)}<br><small style="color:#6B7280;">${escaparHtml(f.forma_pagamento || '')}</small>`
      : '—';

    let acaoHTML = '';
    if (pendente) {
      acaoHTML = `
        <div class="fat-acoes">
          <select class="fat-forma" aria-label="Como recebeu">
            <option value="">Recebeu como?</option>
            ${FORMAS_PAGAMENTO.map(fp => `<option value="${fp}">${fp}</option>`).join('')}
          </select>
          <button type="button" class="btn-confirmar-pag fat-confirmar">Confirmar recebimento</button>
        </div>`;
    } else if (f.status === 'Pago') {
      acaoHTML = '<button type="button" class="fat-btn-sec fat-reabrir">Desfazer</button>';
    } else {
      acaoHTML = '<span style="font-size:0.72rem;color:#9CA3AF;">—</span>';
    }

    tr.innerHTML = `
      <td><strong>${escaparHtml(f.nome_paciente || '--')}</strong></td>
      <td>${formatarDataBR(f.data_consulta)}<br><small style="color:#6B7280;">${String(f.horario || '').substring(0, 5)}</small></td>
      <td><small style="color:#4B5563;">${escaparHtml(f.status_agendamento || '')}</small></td>
      <td>${valorHTML}</td>
      <td style="font-size:0.82rem;">${recebidoHTML}</td>
      <td style="text-align:center;">${sit.badge}</td>
      <td style="text-align:center;">${acaoHTML}</td>`;

    // Botões travados durante o envio, liberados ao terminar ou dar erro.
    const executar = async (btn, acao, msgOk) => {
      btn.disabled = true;
      try {
        await acao();
        showNotification(msgOk);
        await carregarFaturamentos();
      } catch (err) {
        showNotification(err.message || 'Não foi possível salvar.', 'error');
        btn.disabled = false;
      }
    };

    const input = tr.querySelector('.fat-valor-input');
    tr.querySelector('.fat-salvar-valor')?.addEventListener('click', (ev) => {
      const valor = lerValor(input);
      if (valor === null || Number.isNaN(valor)) {
        showNotification('Informe um valor entre R$ 0,00 e R$ 100.000,00.', 'error');
        return;
      }
      executar(ev.currentTarget, () => definirValorFaturamento(f.id_faturamento, valor), 'Valor salvo.');
    });

    tr.querySelector('.fat-confirmar')?.addEventListener('click', (ev) => {
      const forma = tr.querySelector('.fat-forma').value;
      const valor = lerValor(input);
      if (!forma) { showNotification('Escolha como recebeu o pagamento.', 'error'); return; }
      if (valor === null || Number.isNaN(valor)) {
        showNotification('Informe o valor recebido antes de confirmar.', 'error');
        return;
      }
      executar(ev.currentTarget,
        () => confirmarRecebimentoFaturamento(f.id_faturamento, { forma_pagamento: forma, valor }),
        'Recebimento confirmado.');
    });

    tr.querySelector('.fat-reabrir')?.addEventListener('click', (ev) => {
      executar(ev.currentTarget, () => reabrirFaturamento(f.id_faturamento), 'Cobrança reaberta.');
    });

    tbody.appendChild(tr);
  });
}

function atualizarDashboard() {
  const ativos = faturamentos.filter(f => f.status !== 'Cancelado');
  const pago = ativos.filter(f => f.status === 'Pago');
  const pendente = ativos.filter(f => f.status === 'Pendente');
  const aCombinar = pendente.filter(f => !temValor(f)).length;

  const soma = (arr) => arr.reduce((acc, f) => acc + parseFloat(f.valor || 0), 0);
  const el = (id) => document.getElementById(id);
  const plural = (n) => `${n} consulta${n !== 1 ? 's' : ''}`;

  if (el('total-pago')) el('total-pago').textContent = formatarBRL(soma(pago));
  if (el('cnt-pago')) el('cnt-pago').textContent = plural(pago.length);
  if (el('total-pendente')) el('total-pendente').textContent = formatarBRL(soma(pendente));
  if (el('cnt-pendente')) el('cnt-pendente').textContent =
    plural(pendente.length) + (aCombinar ? ` · ${aCombinar} a combinar` : '');
  if (el('total-faturamento')) el('total-faturamento').textContent = formatarBRL(soma(ativos));
  if (el('total-sessoes')) el('total-sessoes').textContent = plural(ativos.length);
}

async function carregarFaturamentos() {
  const filterMes = document.getElementById('filter-mes');
  try {
    const params = {};
    if (filterMes && filterMes.value) params.mes = filterMes.value;
    faturamentos = await listarFaturamentos(params);
    renderizarFaturamentos(faturamentos);
    atualizarDashboard();
  } catch (err) {
    showNotification(err.message || 'Erro ao carregar o faturamento.', 'error');
  }
}

window.addEventListener('DOMContentLoaded', async () => {
  if (!verificarAutenticacao()) return;
  gerenciarMenuMobile();

  const dropdownBody = document.getElementById('dropdown-body');
  if (dropdownBody) dropdownBody.innerHTML = '<div class="dropdown-item" style="text-align:center;color:#9ca3af;">Nenhuma notificação.</div>';

  const bell = document.getElementById('bell-button');
  const notiDropdown = document.getElementById('noti-dropdown');
  if (bell && notiDropdown) {
    bell.addEventListener('click', (e) => { e.stopPropagation(); notiDropdown.classList.toggle('show'); });
    document.addEventListener('click', () => notiDropdown.classList.remove('show'));
  }

  const filterMes = document.getElementById('filter-mes');
  if (filterMes) {
    const hoje = new Date();
    filterMes.value = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;
  }

  await carregarFaturamentos();

  if (filterMes) filterMes.addEventListener('change', carregarFaturamentos);

  document.getElementById('btn-exportar')?.addEventListener('click', () => {
    const printTxt = document.getElementById('print-data-txt');
    if (printTxt) printTxt.textContent = `Emitido em: ${new Date().toLocaleDateString('pt-BR')}`;
    window.print();
  });
});
