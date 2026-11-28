import pool from '../config/database.js';

// Toda consulta agendada gera uma cobrança. O pagamento é combinado e feito
// pessoalmente com a profissional; o sistema não recebe pagamentos, só registra.

export const FORMAS_PAGAMENTO = ['Dinheiro', 'PIX', 'Cartão de Débito', 'Cartão de Crédito', 'Transferência'] as const;
export const VALOR_MAX = 100000;

export function formaValida(forma: unknown): forma is string {
  return typeof forma === 'string' && (FORMAS_PAGAMENTO as readonly string[]).includes(forma);
}

type Escopo = { profissionalId: number } | { pacienteId: number };

function filtroEscopo(escopo: Escopo): { cond: string; valor: number } {
  return 'profissionalId' in escopo
    ? { cond: 'a.id_profissional = $1', valor: escopo.profissionalId }
    : { cond: 'a.id_paciente = $1', valor: escopo.pacienteId };
}

// Garante uma cobrança para cada agendamento (inclusive os antigos e os criados
// por qualquer tela) e marca como cancelada a cobrança de agendamento cancelado.
// Só insere/atualiza status; nunca apaga.
export async function sincronizar(escopo: Escopo): Promise<void> {
  const { cond, valor } = filtroEscopo(escopo);

  await pool.query(
    `INSERT INTO faturamento (id_agendamento, valor, status, forma_pagamento, data_pagamento)
     SELECT a.id_agendamento,
            s.valor_sessao,
            CASE WHEN s.status_pagamento = 'Pago' THEN 'Pago'
                 WHEN a.status = 'Cancelado' THEN 'Cancelado'
                 ELSE 'Pendente' END,
            s.forma_pagamento,
            CASE WHEN s.status_pagamento = 'Pago' THEN s.data_pagamento END
     FROM agendamento a
     LEFT JOIN LATERAL (
       SELECT valor_sessao, status_pagamento, forma_pagamento, data_pagamento
       FROM sessao_consulta sc
       WHERE sc.id_agendamento = a.id_agendamento
       ORDER BY sc.id_sessao DESC
       LIMIT 1
     ) s ON true
     WHERE ${cond}
       AND NOT EXISTS (SELECT 1 FROM faturamento f WHERE f.id_agendamento = a.id_agendamento)
     ON CONFLICT (id_agendamento) DO NOTHING`,
    [valor]
  );

  await pool.query(
    `UPDATE faturamento f SET status = 'Cancelado', atualizado_em = NOW()
     FROM agendamento a
     WHERE f.id_agendamento = a.id_agendamento AND ${cond}
       AND a.status = 'Cancelado' AND f.status = 'Pendente'`,
    [valor]
  );

  // Solicitação negada que o paciente reenviou: a cobrança volta a ficar em aberto.
  await pool.query(
    `UPDATE faturamento f SET status = 'Pendente', atualizado_em = NOW()
     FROM agendamento a
     WHERE f.id_agendamento = a.id_agendamento AND ${cond}
       AND a.status <> 'Cancelado' AND f.status = 'Cancelado'`,
    [valor]
  );
}

const CAMPOS_LISTA = `
  f.id_faturamento, f.id_agendamento, f.valor, f.status, f.forma_pagamento, f.data_pagamento,
  a.data_consulta, a.horario, a.status AS status_agendamento`;

export async function listarDoProfissional(profissionalId: number, mes?: string) {
  await sincronizar({ profissionalId });
  const values: unknown[] = [profissionalId];
  let condMes = '';
  if (mes) {
    values.push(mes);
    condMes = `AND TO_CHAR(a.data_consulta, 'YYYY-MM') = $2`;
  }
  const result = await pool.query(
    `SELECT ${CAMPOS_LISTA}, p.nome AS nome_paciente
     FROM faturamento f
     JOIN agendamento a ON a.id_agendamento = f.id_agendamento
     JOIN paciente p ON p.id_paciente = a.id_paciente
     WHERE a.id_profissional = $1 ${condMes}
     ORDER BY a.data_consulta DESC, a.horario DESC`,
    values
  );
  return result.rows;
}

export async function listarDoPaciente(pacienteId: number) {
  await sincronizar({ pacienteId });
  const result = await pool.query(
    `SELECT ${CAMPOS_LISTA}
     FROM faturamento f
     JOIN agendamento a ON a.id_agendamento = f.id_agendamento
     WHERE a.id_paciente = $1
     ORDER BY a.data_consulta DESC, a.horario DESC`,
    [pacienteId]
  );
  return result.rows;
}

async function obterDoProfissional(idFaturamento: number, profissionalId: number) {
  const r = await pool.query(
    `SELECT f.id_faturamento, f.id_agendamento, f.status
     FROM faturamento f
     JOIN agendamento a ON a.id_agendamento = f.id_agendamento
     WHERE f.id_faturamento = $1 AND a.id_profissional = $2`,
    [idFaturamento, profissionalId]
  );
  const row = r.rows[0] as { id_faturamento: number; id_agendamento: number; status: string } | undefined;
  if (!row) throw new Error('Cobrança não encontrada');
  return row;
}

export async function definirValor(idFaturamento: number, profissionalId: number, valor: number) {
  const f = await obterDoProfissional(idFaturamento, profissionalId);
  if (f.status === 'Pago') throw new Error('Cobrança já paga; reabra antes de alterar o valor');
  await pool.query(
    `UPDATE faturamento SET valor = $2, atualizado_em = NOW() WHERE id_faturamento = $1`,
    [idFaturamento, valor]
  );
}

// A profissional confirma que recebeu pessoalmente.
export async function confirmarRecebimento(idFaturamento: number, profissionalId: number, forma: string, valor?: number) {
  const f = await obterDoProfissional(idFaturamento, profissionalId);
  if (f.status === 'Cancelado') throw new Error('Cobrança de consulta cancelada');
  await pool.query(
    `UPDATE faturamento
     SET status = 'Pago', forma_pagamento = $2, valor = COALESCE($3, valor),
         data_pagamento = NOW(), atualizado_em = NOW()
     WHERE id_faturamento = $1`,
    [idFaturamento, forma, valor ?? null]
  );
  // Mantém a sessão registrada (se houver) coerente com a cobrança.
  await pool.query(
    `UPDATE sessao_consulta
     SET status_pagamento = 'Pago', pago_na_sessao = true, data_pagamento = NOW(),
         forma_pagamento = $2, valor_sessao = COALESCE($3, valor_sessao)
     WHERE id_agendamento = $1 AND id_profissional = $4`,
    [f.id_agendamento, forma, valor ?? null, profissionalId]
  );
}

// Desfaz uma confirmação feita por engano.
export async function reabrir(idFaturamento: number, profissionalId: number) {
  const f = await obterDoProfissional(idFaturamento, profissionalId);
  if (f.status !== 'Pago') return;
  await pool.query(
    `UPDATE faturamento SET status = 'Pendente', data_pagamento = NULL, atualizado_em = NOW()
     WHERE id_faturamento = $1`,
    [idFaturamento]
  );
  await pool.query(
    `UPDATE sessao_consulta SET status_pagamento = 'Pendente', pago_na_sessao = false, data_pagamento = NULL
     WHERE id_agendamento = $1 AND id_profissional = $2`,
    [f.id_agendamento, profissionalId]
  );
}

// Chamado ao registrar uma sessão: leva valor e situação para a cobrança.
export async function registrarDaSessao(
  idAgendamento: number,
  dados: { valor?: number | null; pago: boolean; forma?: string | null }
) {
  await pool.query(
    `INSERT INTO faturamento (id_agendamento, valor, status, forma_pagamento, data_pagamento)
     VALUES ($1, $2, CASE WHEN $3 THEN 'Pago' ELSE 'Pendente' END, $4, CASE WHEN $3 THEN NOW() END)
     ON CONFLICT (id_agendamento) DO UPDATE SET
       valor = COALESCE(EXCLUDED.valor, faturamento.valor),
       status = CASE WHEN $3 THEN 'Pago' ELSE faturamento.status END,
       forma_pagamento = COALESCE(EXCLUDED.forma_pagamento, faturamento.forma_pagamento),
       data_pagamento = CASE WHEN $3 THEN NOW() ELSE faturamento.data_pagamento END,
       atualizado_em = NOW()`,
    [idAgendamento, dados.valor ?? null, dados.pago, dados.forma || null]
  );
}

// Confirmação feita pela tela antiga de sessão: espelha na cobrança.
export async function marcarPagoPorAgendamento(idAgendamento: number, forma?: string | null) {
  await pool.query(
    `UPDATE faturamento SET status = 'Pago', data_pagamento = NOW(),
       forma_pagamento = COALESCE($2, forma_pagamento), atualizado_em = NOW()
     WHERE id_agendamento = $1`,
    [idAgendamento, forma || null]
  );
}
