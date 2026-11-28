import type { Request, Response } from 'express';
import pool from '../config/database.js';
import { successResponse, errorResponse } from '../utils/helpers.js';
import { inserirTramite, TIPO_NEGADO } from '../services/tramiteService.js';

// Retorna agendamentos com status='Agendado' (solicitações pendentes dos pacientes)
export async function getAll(req: Request, res: Response): Promise<void> {
  try {
    const profissionalId = req.profissional!.id;

    const result = await pool.query(
      `SELECT a.id_agendamento AS id_solicitacao,
              a.data_consulta,
              a.horario,
              a.status,
              a.observacoes AS descricao,
              a.exame_anexo,
              a.data_consulta AS data_criacao,
              p.id_paciente,
              p.nome AS nome_paciente,
              p.telefone AS telefone_paciente
       FROM agendamento a
       JOIN paciente p ON a.id_paciente = p.id_paciente
       WHERE a.id_profissional = $1 AND a.status = 'Agendado' AND a.id_reagendado_de IS NULL
       ORDER BY a.data_consulta ASC, a.horario ASC`,
      [profissionalId]
    );

    res.status(200).json(successResponse(result.rows));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro';
    res.status(500).json(errorResponse(msg, 'SERVER_ERROR'));
  }
}

// Aprovação, pendência ou negativa de uma solicitação
const MOTIVO_MIN = 5;
const MOTIVO_MAX = 1000;

export async function responder(req: Request, res: Response): Promise<void> {
  const id = Number(req.params['id']);
  const profissionalId = req.profissional!.id;
  const { status, motivo } = (req.body ?? {}) as { status?: unknown; motivo?: unknown };
  const motivoTxt = typeof motivo === 'string' ? motivo.trim() : '';

  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json(errorResponse('Solicitação inválida', 'VALIDATION_ERROR'));
    return;
  }
  // 'Cancelado' é o nome antigo de 'Negado' (telas desatualizadas no navegador).
  const acao = status === 'Aprovado' ? 'aprovar' : status === 'Pendente' ? 'pendente'
    : status === 'Negado' || status === 'Cancelado' ? 'negar' : null;
  if (!acao) {
    res.status(400).json(errorResponse('Status inválido', 'VALIDATION_ERROR'));
    return;
  }
  if ((acao === 'negar' || acao === 'pendente') && (motivoTxt.length < MOTIVO_MIN || motivoTxt.length > MOTIVO_MAX)) {
    res.status(400).json(errorResponse(`Informe o motivo para o paciente (de ${MOTIVO_MIN} a ${MOTIVO_MAX} caracteres)`, 'VALIDATION_ERROR'));
    return;
  }

  try {
    const sql = acao === 'negar'
      ? `UPDATE agendamento
           SET status = 'Cancelado', negado = TRUE, motivo_negativa = $1, negado_em = NOW(), motivo_pendencia = NULL
         WHERE id_agendamento = $2 AND id_profissional = $3 AND status IN ('Agendado','Pendente')
         RETURNING id_agendamento`
      : `UPDATE agendamento
           SET status = $4, motivo_pendencia = $1
         WHERE id_agendamento = $2 AND id_profissional = $3 AND status IN ('Agendado','Pendente')
         RETURNING id_agendamento`;
    const valores = acao === 'negar'
      ? [motivoTxt, id, profissionalId]
      : [acao === 'pendente' ? motivoTxt : null, id, profissionalId, acao === 'aprovar' ? 'Confirmado' : 'Pendente'];
    const result = await pool.query(sql, valores);

    if ((result.rowCount ?? 0) === 0) {
      res.status(404).json(errorResponse('Solicitação não encontrada ou já processada', 'NOT_FOUND'));
      return;
    }

    if (acao === 'negar') {
      try {
        const prof = await pool.query('SELECT nome FROM profissional WHERE id_profissional = $1', [profissionalId]);
        const autor = String((prof.rows[0] as { nome?: string } | undefined)?.nome || 'Profissional').slice(0, 150);
        await inserirTramite(id, TIPO_NEGADO, `Solicitação negada. Motivo: ${motivoTxt}`, autor);
      } catch { /* o registro do trâmite não bloqueia a negativa */ }
    }

    const msg = acao === 'aprovar' ? 'Solicitação aprovada com sucesso'
      : acao === 'pendente' ? 'Paciente notificado sobre informações pendentes'
      : 'Solicitação negada. O paciente verá o motivo.';
    res.status(200).json(successResponse(null, msg));
  } catch (err) {
    console.error('[Solicitações] responder:', err instanceof Error ? err.message : 'erro');
    res.status(500).json(errorResponse('Não foi possível concluir. Tente novamente.', 'RESPOND_ERROR'));
  }
}

// Mantidos para compatibilidade mas não utilizados no fluxo principal
export async function create(req: Request, res: Response): Promise<void> {
  res.status(200).json(successResponse(null, 'Nao utilizado'));
}

export async function updateById(req: Request, res: Response): Promise<void> {
  res.status(200).json(successResponse(null, 'Nao utilizado'));
}

export async function deleteById(req: Request, res: Response): Promise<void> {
  res.status(200).json(successResponse(null, 'Nao utilizado'));
}
