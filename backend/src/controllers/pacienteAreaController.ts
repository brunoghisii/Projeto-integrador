import type { Request, Response } from 'express';
import * as pacienteAreaService from '../services/pacienteAreaService.js';
import * as documentoService from '../services/documentoService.js';
import * as sessaoService from '../services/sessaoService.js';
import { successResponse, errorResponse } from '../utils/helpers.js';
import { ErroPerfil } from '../utils/perfilValidacao.js';
import { exigirTokenEdicao } from '../utils/perfilEdicao.js';
import * as profissionalService from '../services/profissionalService.js';

// Mensagens de regra de negócio vão para a tela; erro do banco vira genérico.
function erroPerfil(res: Response, err: unknown, contexto: string): void {
  if (err instanceof ErroPerfil) {
    res.status(400).json(errorResponse(err.message, 'VALIDATION_ERROR'));
    return;
  }
  console.error(`[Perfil paciente] ${contexto}:`, err instanceof Error ? err.message : 'erro');
  res.status(500).json(errorResponse('Não foi possível concluir. Tente novamente.', 'SERVER_ERROR'));
}

export async function getMe(req: Request, res: Response): Promise<void> {
  try {
    res.status(200).json(successResponse(await pacienteAreaService.getMe(req.paciente!.id)));
  } catch (err) {
    erroPerfil(res, err, 'carregar');
  }
}

export async function desbloquearPerfil(req: Request, res: Response): Promise<void> {
  try {
    const dados = await pacienteAreaService.desbloquearPerfil(req.paciente!.id, (req.body ?? {}).senha);
    res.status(200).json(successResponse(dados));
  } catch (err) {
    erroPerfil(res, err, 'desbloquear');
  }
}

export async function updateMe(req: Request, res: Response): Promise<void> {
  try {
    // Só salva quem confirmou a senha em "Editar Perfil" (autorização de 10 minutos).
    exigirTokenEdicao((req.body ?? {}).token_edicao, 'paciente', req.paciente!.id);
    const data = await pacienteAreaService.updateMe(req.paciente!.id, (req.body ?? {}) as Record<string, unknown>);
    res.status(200).json(successResponse(data, 'Perfil atualizado com sucesso'));
  } catch (err) {
    erroPerfil(res, err, 'atualizar');
  }
}

export async function deleteMe(req: Request, res: Response): Promise<void> {
  try {
    const id = req.paciente!.id;
    await pacienteAreaService.confirmarSenhaParaExcluir(id, (req.body ?? {}).senha);
    await pacienteAreaService.deleteMe(id);
    res.status(200).json(successResponse(null, 'Conta excluida com sucesso'));
  } catch (err) {
    erroPerfil(res, err, 'excluir conta');
  }
}

export async function getCpfComSenha(req: Request, res: Response): Promise<void> {
  try {
    const { senha } = (req.body ?? {}) as { senha?: unknown };
    if (typeof senha !== 'string' || !senha) {
      res.status(400).json(errorResponse('Senha obrigatória', 'VALIDATION_ERROR'));
      return;
    }
    const cpf = await pacienteAreaService.verificarSenhaEObterCpf(req.paciente!.id, senha);
    res.status(200).json(successResponse({ cpf }));
  } catch (err) {
    // Mesma resposta para qualquer falha: não revela detalhes.
    if (!(err instanceof Error && /Senha incorreta/.test(err.message))) console.error('[Perfil paciente] cpf:', err instanceof Error ? err.message : 'erro');
    res.status(400).json(errorResponse('Senha incorreta', 'AUTH_ERROR'));
  }
}

export async function getDisponibilidade(_req: Request, res: Response): Promise<void> {
  try {
    const data = await pacienteAreaService.getDisponibilidade();
    res.status(200).json(successResponse(data));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro';
    res.status(500).json(errorResponse(msg, 'SERVER_ERROR'));
  }
}

export async function getAgendamentos(req: Request, res: Response): Promise<void> {
  try {
    const id = req.paciente!.id;
    const data = await pacienteAreaService.getAgendamentos(id);
    res.status(200).json(successResponse(data));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro';
    res.status(500).json(errorResponse(msg, 'SERVER_ERROR'));
  }
}

export async function createAgendamento(req: Request, res: Response): Promise<void> {
  try {
    const id = req.paciente!.id;
    const data = await pacienteAreaService.createAgendamento(id, req.body as { data_consulta: string; horario: string; observacoes?: string; id_profissional?: number });
    res.status(201).json(successResponse(data, 'Solicitacao enviada com sucesso'));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro';
    res.status(400).json(errorResponse(msg, 'CREATE_ERROR'));
  }
}

export async function cancelarAgendamento(req: Request, res: Response): Promise<void> {
  try {
    const pacienteId = req.paciente!.id;
    const id = Number(req.params['id']);
    await pacienteAreaService.cancelarAgendamento(id, pacienteId);
    res.status(200).json(successResponse(null, 'Agendamento cancelado'));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro';
    res.status(400).json(errorResponse(msg, 'CANCEL_ERROR'));
  }
}

export async function getHistorico(req: Request, res: Response): Promise<void> {
  try {
    const id = req.paciente!.id;
    const data = await pacienteAreaService.getHistorico(id);
    res.status(200).json(successResponse(data));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro';
    res.status(500).json(errorResponse(msg, 'SERVER_ERROR'));
  }
}

export async function getFinanceiro(req: Request, res: Response): Promise<void> {
  try {
    const id = req.paciente!.id;
    const data = await pacienteAreaService.getFinanceiro(id);
    res.status(200).json(successResponse(data));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro';
    res.status(500).json(errorResponse(msg, 'SERVER_ERROR'));
  }
}

export async function listarDocumentos(req: Request, res: Response): Promise<void> {
  try {
    const id = req.paciente!.id;
    const docs = await documentoService.listarPorPaciente(id);
    res.status(200).json(successResponse(docs));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro';
    res.status(500).json(errorResponse(msg, 'SERVER_ERROR'));
  }
}

export async function uploadDocumento(req: Request, res: Response): Promise<void> {
  try {
    const id = req.paciente!.id;
    const { id_agendamento, nome_arquivo, tipo_arquivo, tamanho_bytes, conteudo_base64 } = req.body as {
      id_agendamento?: number;
      nome_arquivo: string;
      tipo_arquivo: string;
      tamanho_bytes: number;
      conteudo_base64: string;
    };
    if (!nome_arquivo || !conteudo_base64) {
      res.status(400).json(errorResponse('nome_arquivo e conteudo_base64 sao obrigatorios', 'VALIDATION_ERROR'));
      return;
    }
    if (tamanho_bytes > 5 * 1024 * 1024) {
      res.status(400).json(errorResponse('Arquivo muito grande. Maximo 5MB.', 'FILE_TOO_LARGE'));
      return;
    }
    const doc = await documentoService.criar({ id_paciente: id, id_agendamento, nome_arquivo, tipo_arquivo, tamanho_bytes, conteudo_base64 });
    res.status(201).json(successResponse(doc, 'Documento enviado com sucesso'));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro';
    res.status(400).json(errorResponse(msg, 'UPLOAD_ERROR'));
  }
}

export async function deletarDocumento(req: Request, res: Response): Promise<void> {
  try {
    const pacienteId = req.paciente!.id;
    const id = Number(req.params['id']);
    const ok = await documentoService.deletar(id, pacienteId);
    if (!ok) {
      res.status(404).json(errorResponse('Documento nao encontrado', 'NOT_FOUND'));
      return;
    }
    res.status(200).json(successResponse(null, 'Documento removido'));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro';
    res.status(400).json(errorResponse(msg, 'DELETE_ERROR'));
  }
}

export async function encerrarNegada(req: Request, res: Response): Promise<void> {
  const id = Number(req.params['id']);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json(errorResponse('Solicitação inválida', 'VALIDATION_ERROR'));
    return;
  }
  try {
    await pacienteAreaService.encerrarNegada(id, req.paciente!.id);
    res.status(200).json(successResponse(null, 'Solicitação cancelada'));
  } catch (err) {
    const msg = err instanceof Error && err.message === 'Solicitação não encontrada' ? err.message : 'Não foi possível cancelar.';
    res.status(400).json(errorResponse(msg, 'CANCEL_ERROR'));
  }
}

export async function reenviarSolicitacao(req: Request, res: Response): Promise<void> {
  try {
    const pacienteId = req.paciente!.id;
    const id = Number(req.params['id']);
    const { observacoes } = req.body as { observacoes?: string };
    const result = await pacienteAreaService.reenviarSolicitacao(id, pacienteId, observacoes);
    res.status(200).json(successResponse(result, 'Solicitação reenviada com sucesso'));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro';
    res.status(400).json(errorResponse(msg, 'REENVIO_ERROR'));
  }
}

export async function getSessoes(req: Request, res: Response): Promise<void> {
  try {
    const pacienteId = req.paciente!.id;
    const sessoes = await sessaoService.listarPorPacienteParaPaciente(pacienteId);
    res.status(200).json(successResponse(sessoes));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro';
    res.status(500).json(errorResponse(msg, 'SERVER_ERROR'));
  }
}

export async function getClinica(_req: Request, res: Response): Promise<void> {
  try {
    // Dados de contato da clínica (cadastro da Dra. Luana, id 2). Só os campos públicos:
    // nada de nascimento, CPF ou outros dados pessoais da profissional.
    const p = await profissionalService.findById(2) as Record<string, unknown>;
    const publico = ['nome', 'email', 'telefone', 'cep', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'estado'];
    res.status(200).json(successResponse(Object.fromEntries(publico.map((k) => [k, p[k] ?? null]))));
  } catch (err) {
    console.error('[Clínica] dados de contato:', err instanceof Error ? err.message : 'erro');
    res.status(404).json(errorResponse('Dados da clínica indisponíveis', 'NOT_FOUND'));
  }
}
