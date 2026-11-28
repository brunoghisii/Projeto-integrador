import type { Request, Response } from 'express';
import * as profissionalService from '../services/profissionalService.js';
import { successResponse, errorResponse } from '../utils/helpers.js';
import { ErroPerfil } from '../utils/perfilValidacao.js';
import { exigirTokenEdicao } from '../utils/perfilEdicao.js';

// As rotas já garantem que :id é o da profissional logada (routes/profissional.ts);
// mesmo assim o id usado aqui é sempre o do token.

function erroPerfil(res: Response, err: unknown, contexto: string): void {
  if (err instanceof ErroPerfil) {
    res.status(400).json(errorResponse(err.message, 'VALIDATION_ERROR'));
    return;
  }
  console.error(`[Perfil profissional] ${contexto}:`, err instanceof Error ? err.message : 'erro');
  res.status(500).json(errorResponse('Não foi possível concluir. Tente novamente.', 'SERVER_ERROR'));
}

export async function getById(req: Request, res: Response): Promise<void> {
  try {
    res.status(200).json(successResponse(await profissionalService.perfilSemSenha(req.profissional!.id)));
  } catch (err) {
    erroPerfil(res, err, 'carregar');
  }
}

export async function desbloquearPerfil(req: Request, res: Response): Promise<void> {
  try {
    res.status(200).json(successResponse(await profissionalService.desbloquearPerfil(req.profissional!.id, (req.body ?? {}).senha)));
  } catch (err) {
    erroPerfil(res, err, 'desbloquear');
  }
}

export async function updateById(req: Request, res: Response): Promise<void> {
  try {
    // Só salva quem confirmou a senha em "Editar Perfil" (autorização de 10 minutos).
    exigirTokenEdicao((req.body ?? {}).token_edicao, 'profissional', req.profissional!.id);
    const data = await profissionalService.update(req.profissional!.id, (req.body ?? {}) as Record<string, unknown>);
    res.status(200).json(successResponse(data, 'Dados atualizados com sucesso'));
  } catch (err) {
    erroPerfil(res, err, 'atualizar');
  }
}

export async function getDashboard(req: Request, res: Response): Promise<void> {
  try {
    res.status(200).json(successResponse(await profissionalService.getDashboard(req.profissional!.id)));
  } catch (err) {
    erroPerfil(res, err, 'dashboard');
  }
}

export async function getCpfComSenha(req: Request, res: Response): Promise<void> {
  try {
    const { senha } = (req.body ?? {}) as { senha?: unknown };
    if (typeof senha !== 'string' || !senha) {
      res.status(400).json(errorResponse('Senha obrigatória', 'VALIDATION_ERROR'));
      return;
    }
    const cpf = await profissionalService.verificarSenhaEObterCpf(req.profissional!.id, senha);
    res.status(200).json(successResponse({ cpf }));
  } catch (err) {
    if (!(err instanceof Error && /Senha incorreta/.test(err.message))) console.error('[Perfil profissional] cpf:', err instanceof Error ? err.message : 'erro');
    res.status(400).json(errorResponse('Senha incorreta', 'AUTH_ERROR'));
  }
}

export async function deleteById(req: Request, res: Response): Promise<void> {
  try {
    const id = req.profissional!.id;
    await profissionalService.confirmarSenhaParaExcluir(id, (req.body ?? {}).senha);
    await profissionalService.deleteById(id);
    res.status(200).json(successResponse(null, 'Conta removida com sucesso'));
  } catch (err) {
    erroPerfil(res, err, 'excluir conta');
  }
}
