import jwt from 'jsonwebtoken';
import { jwtConfig } from '../config/jwt.js';
import { ErroPerfil } from './perfilValidacao.js';

// Autorização temporária para editar o perfil, emitida só depois de conferir a senha.
// Não serve para login: o "tipo" é recusado pelos middlewares de profissional e de paciente.
const TIPO = 'edicao_perfil';
const VALIDADE = '10m';

type Perfil = 'paciente' | 'profissional';

export function emitirTokenEdicao(perfil: Perfil, id: number): string {
  return jwt.sign({ id, perfil, tipo: TIPO }, jwtConfig.secret, { expiresIn: VALIDADE, algorithm: 'HS256' });
}

export function exigirTokenEdicao(token: unknown, perfil: Perfil, id: number): void {
  if (typeof token !== 'string' || !token) {
    throw new ErroPerfil('Para editar, clique em "Editar Perfil" e confirme sua senha');
  }
  try {
    const p = jwt.verify(token, jwtConfig.secret, { algorithms: ['HS256'] }) as { id?: number; perfil?: string; tipo?: string };
    if (p.tipo !== TIPO || p.perfil !== perfil || p.id !== id) throw new Error('outro');
  } catch {
    throw new ErroPerfil('Sua edição expirou. Clique em "Editar Perfil" e confirme a senha de novo');
  }
}
