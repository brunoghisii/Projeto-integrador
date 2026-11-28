import type { Request, Response } from 'express';
import * as faturamentoService from '../services/faturamentoService.js';
import { successResponse, errorResponse } from '../utils/helpers.js';

function idValido(valor: unknown): number | null {
  const n = Number(valor);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// Só repassa ao cliente as mensagens de regra de negócio; erro do banco vira genérico.
const MENSAGENS_PUBLICAS = new Set([
  'Cobrança não encontrada',
  'Cobrança já paga; reabra antes de alterar o valor',
  'Cobrança de consulta cancelada',
]);
function mensagemSegura(err: unknown): string {
  const msg = err instanceof Error ? err.message : '';
  if (MENSAGENS_PUBLICAS.has(msg)) return msg;
  console.error('[faturamento]', msg || 'erro');
  return 'Não foi possível salvar. Tente novamente.';
}

// Aceita número ou texto "120,50"; devolve null se inválido.
function valorValido(valor: unknown): number | null {
  const n = typeof valor === 'string' ? Number(valor.replace(',', '.')) : Number(valor);
  if (!Number.isFinite(n) || n < 0 || n > faturamentoService.VALOR_MAX) return null;
  return Math.round(n * 100) / 100;
}

export async function listarDoProfissional(req: Request, res: Response): Promise<void> {
  const mes = typeof req.query['mes'] === 'string' ? req.query['mes'] : undefined;
  if (mes && !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) {
    res.status(400).json(errorResponse('Mês inválido (use AAAA-MM)', 'VALIDATION_ERROR'));
    return;
  }
  try {
    res.status(200).json(successResponse(await faturamentoService.listarDoProfissional(req.profissional!.id, mes)));
  } catch (err) {
    console.error('[faturamento] listar:', err instanceof Error ? err.message : 'erro');
    res.status(500).json(errorResponse('Não foi possível carregar o faturamento', 'SERVER_ERROR'));
  }
}

export async function definirValor(req: Request, res: Response): Promise<void> {
  const id = idValido(req.params['id']);
  const valor = valorValido((req.body ?? {}).valor);
  if (!id || valor === null) {
    res.status(400).json(errorResponse('Valor inválido', 'VALIDATION_ERROR'));
    return;
  }
  try {
    await faturamentoService.definirValor(id, req.profissional!.id, valor);
    res.status(200).json(successResponse(null, 'Valor atualizado'));
  } catch (err) {
    res.status(400).json(errorResponse(mensagemSegura(err), 'UPDATE_ERROR'));
  }
}

export async function confirmarRecebimento(req: Request, res: Response): Promise<void> {
  const id = idValido(req.params['id']);
  const { forma_pagamento, valor } = (req.body ?? {}) as { forma_pagamento?: unknown; valor?: unknown };
  if (!id) {
    res.status(400).json(errorResponse('Cobrança inválida', 'VALIDATION_ERROR'));
    return;
  }
  if (!faturamentoService.formaValida(forma_pagamento)) {
    res.status(400).json(errorResponse('Informe como recebeu o pagamento', 'VALIDATION_ERROR'));
    return;
  }
  const v = valor === undefined || valor === null || valor === '' ? undefined : valorValido(valor);
  if (v === null) {
    res.status(400).json(errorResponse('Valor inválido', 'VALIDATION_ERROR'));
    return;
  }
  try {
    await faturamentoService.confirmarRecebimento(id, req.profissional!.id, forma_pagamento, v);
    res.status(200).json(successResponse(null, 'Recebimento confirmado'));
  } catch (err) {
    res.status(400).json(errorResponse(mensagemSegura(err), 'UPDATE_ERROR'));
  }
}

export async function reabrir(req: Request, res: Response): Promise<void> {
  const id = idValido(req.params['id']);
  if (!id) {
    res.status(400).json(errorResponse('Cobrança inválida', 'VALIDATION_ERROR'));
    return;
  }
  try {
    await faturamentoService.reabrir(id, req.profissional!.id);
    res.status(200).json(successResponse(null, 'Cobrança reaberta'));
  } catch (err) {
    res.status(400).json(errorResponse(mensagemSegura(err), 'UPDATE_ERROR'));
  }
}

export async function listarDoPaciente(req: Request, res: Response): Promise<void> {
  try {
    res.status(200).json(successResponse(await faturamentoService.listarDoPaciente(req.paciente!.id)));
  } catch (err) {
    console.error('[faturamento] listar paciente:', err instanceof Error ? err.message : 'erro');
    res.status(500).json(errorResponse('Não foi possível carregar o financeiro', 'SERVER_ERROR'));
  }
}
