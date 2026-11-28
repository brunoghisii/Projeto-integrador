import type { Request, Response } from 'express';
import * as svc from '../services/agendaPredefinicaoService.js';
import { successResponse, errorResponse } from '../utils/helpers.js';

function idValido(valor: unknown): number | null {
  const n = Number(valor);
  return Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null;
}

// Regra de negócio vai para a tela; erro do banco vira mensagem genérica (e só o texto no log).
function responderErro(res: Response, err: unknown, contexto: string): void {
  if (err instanceof svc.ErroValidacao) {
    res.status(400).json(errorResponse(err.message, 'VALIDATION_ERROR'));
    return;
  }
  if (err instanceof svc.ErroNaoEncontrado) {
    res.status(404).json(errorResponse(err.message, 'NOT_FOUND'));
    return;
  }
  console.error(`[Agenda] ${contexto}:`, err instanceof Error ? err.message : 'erro');
  res.status(500).json(errorResponse('Não foi possível concluir. Tente novamente.', 'SERVER_ERROR'));
}

export async function listar(req: Request, res: Response): Promise<void> {
  try {
    res.status(200).json(successResponse(await svc.listar(req.profissional!.id)));
  } catch (err) {
    responderErro(res, err, 'listar predefinições');
  }
}

export async function previa(req: Request, res: Response): Promise<void> {
  try {
    const regra = svc.validarPredefinicao(req.body);
    const ignorar = idValido((req.body ?? {}).id_predefinicao);
    res.status(200).json(successResponse(await svc.previa(req.profissional!.id, regra, ignorar)));
  } catch (err) {
    responderErro(res, err, 'prévia');
  }
}

export async function criar(req: Request, res: Response): Promise<void> {
  try {
    const regra = svc.validarPredefinicao(req.body);
    const r = await svc.criar(req.profissional!.id, regra);
    res.status(201).json(successResponse(r, `Predefinição criada: ${r.gerados} horário(s) gerado(s)`));
  } catch (err) {
    responderErro(res, err, 'criar predefinição');
  }
}

export async function atualizar(req: Request, res: Response): Promise<void> {
  const id = idValido(req.params['id']);
  if (!id) {
    res.status(400).json(errorResponse('Predefinição inválida', 'VALIDATION_ERROR'));
    return;
  }
  try {
    const regra = svc.validarPredefinicao(req.body);
    const r = await svc.atualizar(req.profissional!.id, id, regra);
    res.status(200).json(successResponse(r, 'Predefinição atualizada'));
  } catch (err) {
    responderErro(res, err, 'editar predefinição');
  }
}

export async function definirAtiva(req: Request, res: Response): Promise<void> {
  const id = idValido(req.params['id']);
  const ativa = (req.body ?? {}).ativa;
  if (!id || typeof ativa !== 'boolean') {
    res.status(400).json(errorResponse('Dados inválidos', 'VALIDATION_ERROR'));
    return;
  }
  try {
    const r = await svc.definirAtiva(req.profissional!.id, id, ativa);
    res.status(200).json(successResponse(r, ativa ? 'Predefinição reativada' : 'Predefinição pausada'));
  } catch (err) {
    responderErro(res, err, 'pausar predefinição');
  }
}

export async function excluir(req: Request, res: Response): Promise<void> {
  const id = idValido(req.params['id']);
  if (!id) {
    res.status(400).json(errorResponse('Predefinição inválida', 'VALIDATION_ERROR'));
    return;
  }
  try {
    const r = await svc.excluir(req.profissional!.id, id);
    res.status(200).json(successResponse(r, 'Predefinição excluída'));
  } catch (err) {
    responderErro(res, err, 'excluir predefinição');
  }
}

export async function listarBloqueios(req: Request, res: Response): Promise<void> {
  try {
    res.status(200).json(successResponse(await svc.listarBloqueios(req.profissional!.id)));
  } catch (err) {
    responderErro(res, err, 'listar bloqueios');
  }
}

export async function bloquear(req: Request, res: Response): Promise<void> {
  try {
    const dados = svc.validarBloqueio(req.body);
    const r = await svc.bloquear(req.profissional!.id, dados);
    res.status(201).json(successResponse(r, r.dias > 1 ? `${r.dias} dias bloqueados` : (dados.horario ? 'Horário bloqueado' : 'Dia bloqueado')));
  } catch (err) {
    responderErro(res, err, 'bloquear');
  }
}

export async function desbloquearLote(req: Request, res: Response): Promise<void> {
  const id = idValido(req.params['id']);
  if (!id) {
    res.status(400).json(errorResponse('Bloqueio inválido', 'VALIDATION_ERROR'));
    return;
  }
  try {
    const r = await svc.desbloquearLote(req.profissional!.id, id);
    res.status(200).json(successResponse(r, 'Período desbloqueado'));
  } catch (err) {
    responderErro(res, err, 'desbloquear período');
  }
}

export async function desbloquear(req: Request, res: Response): Promise<void> {
  const id = idValido(req.params['id']);
  if (!id) {
    res.status(400).json(errorResponse('Bloqueio inválido', 'VALIDATION_ERROR'));
    return;
  }
  try {
    const r = await svc.desbloquear(req.profissional!.id, id);
    res.status(200).json(successResponse(r, 'Desbloqueado'));
  } catch (err) {
    responderErro(res, err, 'desbloquear');
  }
}
