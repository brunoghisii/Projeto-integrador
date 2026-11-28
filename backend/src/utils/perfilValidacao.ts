// Validação dos dados de perfil (paciente e profissional).
// Tudo que vem do navegador passa por aqui antes de ir para o banco.

export class ErroPerfil extends Error {}

export const FOTO_MAX_BYTES = 2 * 1024 * 1024; // 2 MB depois de decodificada

const TIPOS_FOTO: Record<string, (b: Buffer) => boolean> = {
  'image/jpeg': (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.length > 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
};

/**
 * Foto de perfil enviada como data URL. Confere o tipo declarado E o conteúdo real
 * (assinatura do arquivo), além do tamanho. `null` ou '' = voltar para a foto padrão.
 */
export function validarFoto(valor: unknown): string | null {
  if (valor === null || valor === '') return null;
  if (typeof valor !== 'string') throw new ErroPerfil('Foto inválida');
  const m = valor.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!m) throw new ErroPerfil('A foto deve ser JPG, PNG ou WEBP');
  const mime = m[1]!;
  const dados = Buffer.from(m[2]!, 'base64');
  if (!dados.length) throw new ErroPerfil('Foto vazia');
  if (dados.length > FOTO_MAX_BYTES) throw new ErroPerfil('A foto deve ter no máximo 2 MB');
  if (!TIPOS_FOTO[mime]!(dados)) throw new ErroPerfil('O arquivo não é uma imagem válida');
  return `data:${mime};base64,${dados.toString('base64')}`;
}

function texto(valor: unknown, campo: string, { min = 0, max }: { min?: number; max: number }): string {
  if (valor === undefined || valor === null) valor = '';
  if (typeof valor !== 'string' && typeof valor !== 'number') throw new ErroPerfil(`${campo} inválido`);
  const s = String(valor).replace(/\s+/g, ' ').trim();
  if (s.length < min) throw new ErroPerfil(min <= 1 ? `Informe ${campo.toLowerCase()}` : `${campo} muito curto`);
  if (s.length > max) throw new ErroPerfil(`${campo} pode ter no máximo ${max} caracteres`);
  return s;
}

/** Normaliza e valida os campos comuns de perfil. Só devolve os que vieram no corpo. */
export function validarCamposPerfil(body: Record<string, unknown>, permitidos: readonly string[]): Record<string, string | null> {
  const r: Record<string, string | null> = {};
  const tem = (k: string) => permitidos.includes(k) && Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;

  if (tem('nome')) {
    const nome = texto(body['nome'], 'Nome', { min: 3, max: 100 });
    if (!/^[\p{L}][\p{L}' .-]*$/u.test(nome)) throw new ErroPerfil('O nome deve ter apenas letras');
    r['nome'] = nome;
  }
  if (tem('email')) {
    const email = texto(body['email'], 'E-mail', { min: 5, max: 120 }).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ErroPerfil('E-mail inválido');
    r['email'] = email;
  }
  if (tem('telefone')) {
    const tel = String(body['telefone'] ?? '').replace(/\D/g, '');
    if (tel.length < 10 || tel.length > 11) throw new ErroPerfil('Telefone deve ter DDD e 8 ou 9 dígitos');
    r['telefone'] = tel;
  }
  if (tem('cep')) {
    const cep = String(body['cep'] ?? '').replace(/\D/g, '');
    if (cep && cep.length !== 8) throw new ErroPerfil('CEP deve ter 8 dígitos');
    r['cep'] = cep || null;
  }
  if (tem('estado')) {
    const uf = String(body['estado'] ?? '').trim().toUpperCase();
    if (uf && !/^[A-Z]{2}$/.test(uf)) throw new ErroPerfil('UF inválida');
    r['estado'] = uf || null;
  }
  for (const [k, rotulo, max] of [
    ['logradouro', 'Logradouro', 120], ['numero', 'Número', 10], ['bairro', 'Bairro', 80],
    ['complemento', 'Complemento', 120], ['cidade', 'Cidade', 80],
  ] as const) {
    if (tem(k)) r[k] = texto(body[k], rotulo, { max }) || null;
  }
  if (tem('foto_base64')) r['foto_base64'] = validarFoto(body['foto_base64']);
  return r;
}

/** Política de senha: 8 a 72 caracteres (limite do bcrypt), com letra e número. */
export function politicaSenha(senha: unknown): string {
  if (typeof senha !== 'string' || senha.length < 8) throw new ErroPerfil('A nova senha deve ter pelo menos 8 caracteres');
  if (Buffer.byteLength(senha, 'utf8') > 72) throw new ErroPerfil('A nova senha é longa demais');
  if (!/[A-Za-zÀ-ÿ]/.test(senha) || !/\d/.test(senha)) throw new ErroPerfil('A nova senha deve ter letras e números');
  return senha;
}

/** CPF só com os 2 últimos dígitos à mostra (o completo exige a senha). */
export function mascararCpf(cpf: string | null | undefined): string | null {
  const d = String(cpf ?? '').replace(/\D/g, '');
  return d.length === 11 ? `•••.•••.•••-${d.slice(9)}` : null;
}

/** "pa•••••@clinica.local" */
export function mascararEmail(email: string | null | undefined): string | null {
  const s = String(email ?? '');
  const at = s.indexOf('@');
  if (at < 1) return s ? '•••••' : null;
  return `${s.slice(0, Math.min(2, at))}•••••${s.slice(at)}`;
}

/** "(••) •••••-1234" */
export function mascararTelefone(tel: string | null | undefined): string | null {
  const d = String(tel ?? '').replace(/\D/g, '');
  return d.length >= 4 ? `(••) •••••-${d.slice(-4)}` : null;
}

const CAMPOS_PRIVADOS = ['email', 'telefone', 'nascimento', 'cep', 'logradouro', 'numero', 'bairro', 'complemento', 'cidade', 'estado', 'cpf'];

/**
 * Perfil para exibição sem a senha: nome e foto aparecem; e-mail e telefone mascarados;
 * endereço, nascimento e CPF ficam de fora. Os dados completos exigem a senha (desbloquear).
 */
export function perfilProtegido(row: Record<string, unknown>): Record<string, unknown> {
  const publico: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) if (!CAMPOS_PRIVADOS.includes(k)) publico[k] = v;
  return {
    ...publico,
    email_mascarado: mascararEmail(row['email'] as string),
    telefone_mascarado: mascararTelefone(row['telefone'] as string),
    cpf_mascarado: row['cpf'] !== undefined ? mascararCpf(row['cpf'] as string) : undefined,
    protegido: true,
  };
}
