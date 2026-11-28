let dadosFinanceiros = [];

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

function formatarDataBR(dataISO) {
  if (!dataISO) return '';
  const p = String(dataISO).substring(0, 10).split('-');
  return `${p[2]}/${p[1]}/${p[0]}`;
}

function escaparHtml(texto) {
  return String(texto ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function formatarBRL(v) {
  return `R$ ${parseFloat(v || 0).toFixed(2).replace('.', ',')}`;
}

function temValor(item) {
  return item.valor !== null && item.valor !== undefined && item.valor !== '';
}

function situacaoPagamento(item) {
  if (item.status === 'Pago') return { txt: 'Pago', cls: 'status-pago' };
  if (item.status === 'Cancelado') return { txt: 'Cancelada', cls: 'status-cancelado' };
  return { txt: 'Em aberto', cls: 'status-aberto' };
}

function renderizarFinanceiro(filtroData = '') {
  const listContainer = document.getElementById('finance-list');
  const totalPagasElement = document.getElementById('total-pagas');
  const totalAbertoElement = document.getElementById('total-aberto');
  if (!listContainer) return;
  listContainer.innerHTML = '';

  const filtrado = dadosFinanceiros.filter(item => {
    if (!filtroData) return true;
    return String(item.data_consulta || '').substring(0, 7) === filtroData;
  });

  const pagas = filtrado.filter(i => i.status === 'Pago');
  const abertas = filtrado.filter(i => i.status === 'Pendente');
  if (totalPagasElement) totalPagasElement.textContent = pagas.length;
  if (totalAbertoElement) {
    const soma = abertas.reduce((acc, i) => acc + parseFloat(i.valor || 0), 0);
    const semValor = abertas.filter(i => !temValor(i)).length;
    totalAbertoElement.textContent = formatarBRL(soma) + (semValor ? ` + ${semValor} a combinar` : '');
  }

  if (filtrado.length === 0) {
    listContainer.innerHTML = `
      <div class="empty-finance">
        <span class="material-symbols-outlined">account_balance_wallet</span>
        <p>Nenhuma cobrança encontrada.</p>
      </div>`;
    return;
  }

  filtrado.forEach(item => {
    const sit = situacaoPagamento(item);
    const valor = temValor(item)
      ? formatarBRL(item.valor)
      : (item.status === 'Cancelado' ? '—' : '<span class="valor-combinar">A combinar com a Luana</span>');
    const row = document.createElement('div');
    row.className = 'finance-item';
    row.innerHTML = `
      <span>${formatarDataBR(item.data_consulta)} ${String(item.horario || '').substring(0, 5)}</span>
      <span>${escaparHtml(item.status_agendamento || '—')}</span>
      <span>${valor}</span>
      <span class="${sit.cls}">${sit.txt}</span>
      <span>${item.status === 'Pago'
        ? `${formatarDataBR(item.data_pagamento)}${item.forma_pagamento ? `<br><small>${escaparHtml(item.forma_pagamento)}</small>` : ''}`
        : '—'}</span>`;
    listContainer.appendChild(row);
  });
}

function filtrarFinanceiro() {
  const filterInput = document.getElementById('finance-filter');
  if (filterInput) renderizarFinanceiro(filterInput.value);
}

document.addEventListener('DOMContentLoaded', async () => {
  if (!verificarAutenticacaoPaciente()) return;
  gerenciarMenuMobile();

  try {
    dadosFinanceiros = await obterFaturamentosPaciente() || [];
  } catch (err) {
    showNotification(err.message || 'Erro ao carregar financeiro.', 'error');
    dadosFinanceiros = [];
  }

  renderizarFinanceiro();

  const filterInput = document.getElementById('finance-filter');
  if (filterInput) filterInput.addEventListener('change', filtrarFinanceiro);
});
