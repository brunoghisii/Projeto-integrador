import type { Request, Response } from 'express';
import * as tramiteService from '../services/tramiteService.js';
import { successResponse, errorResponse } from '../utils/helpers.js';

function idValido(valor: unknown): number | null {
  const n = Number(valor);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function listarPorAgendamento(req: Request, res: Response): Promise<void> {
  const id_agendamento = idValido(req.params['id']);
  if (!id_agendamento) {
    res.status(400).json(errorResponse('Agendamento inválido', 'VALIDATION_ERROR'));
    return;
  }
  try {
    const tramites = await tramiteService.listarDoProfissional(id_agendamento, req.profissional!.id);
    res.status(200).json(successResponse(tramites));
  } catch {
    res.status(404).json(errorResponse('Agendamento não encontrado', 'NOT_FOUND'));
  }
}

export async function criar(req: Request, res: Response): Promise<void> {
  const id_agendamento = idValido(req.params['id']);
  const { tipo, descricao } = (req.body ?? {}) as { tipo?: unknown; descricao?: unknown };
  const texto = typeof descricao === 'string' ? descricao.trim() : '';

  if (!id_agendamento) {
    res.status(400).json(errorResponse('Agendamento inválido', 'VALIDATION_ERROR'));
    return;
  }
  if (!tramiteService.isTipoManual(tipo)) {
    res.status(400).json(errorResponse('Tipo de trâmite inválido', 'VALIDATION_ERROR'));
    return;
  }
  if (!texto) {
    res.status(400).json(errorResponse('Descrição é obrigatória', 'VALIDATION_ERROR'));
    return;
  }
  if (texto.length > tramiteService.DESCRICAO_MAX) {
    res.status(400).json(errorResponse(`Descrição com no máximo ${tramiteService.DESCRICAO_MAX} caracteres`, 'VALIDATION_ERROR'));
    return;
  }

  try {
    const tramites = await tramiteService.criar(id_agendamento, { tipo, descricao: texto }, req.profissional!.id);
    res.status(201).json(successResponse(tramites, 'Trâmite adicionado'));
  } catch {
    res.status(404).json(errorResponse('Agendamento não encontrado', 'NOT_FOUND'));
  }
}

export async function listarDoPaciente(req: Request, res: Response): Promise<void> {
  try {
    const tramites = await tramiteService.listarParaPaciente(req.paciente!.id);
    res.status(200).json(successResponse(tramites));
  } catch {
    res.status(500).json(errorResponse('Não foi possível carregar as atualizações', 'SERVER_ERROR'));
  }
}

export async function responderDoPaciente(req: Request, res: Response): Promise<void> {
  const id_agendamento = idValido(req.params['id']);
  const { descricao } = (req.body ?? {}) as { descricao?: unknown };
  const texto = typeof descricao === 'string' ? descricao.trim() : '';

  if (!id_agendamento) {
    res.status(400).json(errorResponse('Agendamento inválido', 'VALIDATION_ERROR'));
    return;
  }
  if (!texto) {
    res.status(400).json(errorResponse('Escreva sua mensagem', 'VALIDATION_ERROR'));
    return;
  }
  if (texto.length > tramiteService.DESCRICAO_MAX) {
    res.status(400).json(errorResponse(`Mensagem com no máximo ${tramiteService.DESCRICAO_MAX} caracteres`, 'VALIDATION_ERROR'));
    return;
  }

  try {
    const tramites = await tramiteService.responderComoPaciente(id_agendamento, req.paciente!.id, texto);
    res.status(201).json(successResponse(tramites, 'Mensagem enviada'));
  } catch {
    res.status(404).json(errorResponse('Agendamento não encontrado', 'NOT_FOUND'));
  }
}
