import pool from '../config/database.js';

// Tipos que a profissional pode registrar manualmente.
export const TIPOS_MANUAIS = ['em_analise', 'mais_informacoes', 'concluido', 'interna'] as const;
export type TipoManual = (typeof TIPOS_MANUAIS)[number];

// Resposta/dúvida enviada pelo próprio paciente (só o paciente cria esse tipo).
export const TIPO_RESPOSTA_PACIENTE = 'resposta_paciente';

// Únicos tipos que o paciente pode ver. 'interna', 'sistema' (automáticos) e os
// tipos antigos (informacao, documento, solucao) ficam só com a profissional.
// 'negado' é criado pelo sistema quando a profissional nega a solicitação (leva o motivo).
export const TIPO_NEGADO = 'negado';
export const TIPOS_VISIVEIS_PACIENTE: readonly string[] = ['em_analise', 'mais_informacoes', 'concluido', TIPO_RESPOSTA_PACIENTE, TIPO_NEGADO];

export const DESCRICAO_MAX = 2000;

export function isTipoManual(tipo: unknown): tipo is TipoManual {
  return typeof tipo === 'string' && (TIPOS_MANUAIS as readonly string[]).includes(tipo);
}

export async function inserirTramite(
  id_agendamento: number,
  tipo: string,
  descricao: string,
  usuario_nome = 'Sistema'
): Promise<void> {
  const countResult = await pool.query(
    `SELECT COALESCE(MAX(numero_tramite), 0) AS max_num FROM tramite WHERE id_agendamento = $1`,
    [id_agendamento]
  );
  const proximo = Number((countResult.rows[0] as { max_num: string }).max_num) + 1;

  await pool.query(
    `INSERT INTO tramite (id_agendamento, numero_tramite, tipo, descricao, usuario_nome)
     VALUES ($1, $2, $3, $4, $5)`,
    [id_agendamento, proximo, tipo, descricao, usuario_nome]
  );
}

async function listarPorAgendamento(id_agendamento: number) {
  const result = await pool.query(
    `SELECT id_tramite, numero_tramite, tipo, descricao, usuario_nome, criado_em
     FROM tramite
     WHERE id_agendamento = $1
     ORDER BY numero_tramite ASC`,
    [id_agendamento]
  );
  return result.rows;
}

async function garantirAgendamentoDoProfissional(id_agendamento: number, profissionalId: number) {
  const check = await pool.query(
    `SELECT 1 FROM agendamento WHERE id_agendamento = $1 AND id_profissional = $2`,
    [id_agendamento, profissionalId]
  );
  if ((check.rowCount ?? 0) === 0) throw new Error('Agendamento não encontrado');
}

// Profissional só lê trâmites dos próprios agendamentos.
export async function listarDoProfissional(id_agendamento: number, profissionalId: number) {
  await garantirAgendamentoDoProfissional(id_agendamento, profissionalId);
  return listarPorAgendamento(id_agendamento);
}

export async function criar(
  id_agendamento: number,
  dados: { tipo: TipoManual; descricao: string },
  profissionalId: number
) {
  await garantirAgendamentoDoProfissional(id_agendamento, profissionalId);

  // O autor vem do token, não do que o navegador envia.
  const prof = await pool.query('SELECT nome FROM profissional WHERE id_profissional = $1', [profissionalId]);
  const nome = String((prof.rows[0] as { nome?: string } | undefined)?.nome || 'Profissional').slice(0, 150);

  await inserirTramite(id_agendamento, dados.tipo, dados.descricao, nome);
  return listarPorAgendamento(id_agendamento);
}

// Paciente vê apenas os tipos liberados, e só dos próprios agendamentos.
export async function listarParaPaciente(pacienteId: number) {
  const result = await pool.query(
    `SELECT t.id_tramite, t.id_agendamento, t.numero_tramite, t.tipo, t.descricao,
            t.usuario_nome, t.criado_em, a.data_consulta, a.horario
     FROM tramite t
     JOIN agendamento a ON a.id_agendamento = t.id_agendamento
     WHERE a.id_paciente = $1 AND t.tipo = ANY($2::text[])
     ORDER BY t.criado_em DESC, t.numero_tramite DESC`,
    [pacienteId, TIPOS_VISIVEIS_PACIENTE]
  );
  return result.rows;
}

// Paciente responde/tira dúvida no atendimento. Só nos próprios agendamentos
// que não foram cancelados; o nome vem do cadastro, não do navegador.
export async function responderComoPaciente(id_agendamento: number, pacienteId: number, descricao: string) {
  const check = await pool.query(
    `SELECT p.nome
     FROM agendamento a
     JOIN paciente p ON p.id_paciente = a.id_paciente
     WHERE a.id_agendamento = $1 AND a.id_paciente = $2 AND a.status <> 'Cancelado'`,
    [id_agendamento, pacienteId]
  );
  if ((check.rowCount ?? 0) === 0) throw new Error('Agendamento não encontrado');
  const nome = String((check.rows[0] as { nome?: string }).nome || 'Paciente').slice(0, 150);

  await inserirTramite(id_agendamento, TIPO_RESPOSTA_PACIENTE, descricao, nome);
  return listarParaPaciente(pacienteId);
}
