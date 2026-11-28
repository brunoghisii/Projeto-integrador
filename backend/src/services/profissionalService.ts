import bcrypt from 'bcryptjs';

import pool from '../config/database.js';
import { ErroPerfil, perfilProtegido, politicaSenha, validarCamposPerfil } from '../utils/perfilValidacao.js';
import { emitirTokenEdicao } from '../utils/perfilEdicao.js';



export async function findById(id: number) {

  const result = await pool.query(

    `SELECT id_profissional, nome, nascimento, email, telefone,
            cep, logradouro, numero, bairro, complemento, cidade, estado, foto_base64
     FROM profissional WHERE id_profissional = $1`,

    [id]

  );

  const row = result.rows[0];

  if (!row) throw new Error('Profissional nao encontrado');

  return row;

}



export async function verificarSenhaEObterCpf(id: number, senha: string) {

  const res = await pool.query(

    'SELECT senha, cpf FROM profissional WHERE id_profissional = $1',

    [id]

  );

  const row = res.rows[0] as { senha: string; cpf: string } | undefined;

  if (!row) throw new Error('Profissional nao encontrado');

  const valida = await bcrypt.compare(senha, row.senha);

  if (!valida) throw new Error('Senha incorreta');

  return row.cpf as string;

}



const CAMPOS_PERFIL_PROFISSIONAL = ['nome', 'email', 'telefone', 'cep', 'logradouro', 'numero', 'bairro', 'complemento', 'cidade', 'estado', 'foto_base64'] as const;

async function conferirSenhaProfissional(id: number, senha: unknown): Promise<void> {
  if (typeof senha !== 'string' || !senha) throw new ErroPerfil('Informe sua senha');
  const r = await pool.query('SELECT senha FROM profissional WHERE id_profissional = $1', [id]);
  const row = r.rows[0] as { senha: string } | undefined;
  if (!row || !(await bcrypt.compare(senha, row.senha))) throw new ErroPerfil('Senha atual incorreta');
}

export async function update(id: number, data: Record<string, unknown>) {
  const campos = validarCamposPerfil(data ?? {}, CAMPOS_PERFIL_PROFISSIONAL);
  if ('nome' in campos && !campos['nome']) delete campos['nome'];

  const atual = await pool.query('SELECT email FROM profissional WHERE id_profissional = $1', [id]);
  const emailAtual = (atual.rows[0] as { email: string } | undefined)?.email;
  if (emailAtual === undefined) throw new ErroPerfil('Profissional não encontrada');

  // E-mail é o login: trocar exige a senha atual e não pode repetir o de outra conta.
  const trocaEmail = campos['email'] && campos['email'].toLowerCase() !== String(emailAtual).toLowerCase();
  if (!trocaEmail) delete campos['email'];
  const trocaSenha = Boolean(data && data['nova_senha']);
  if (trocaSenha) politicaSenha(data['nova_senha']);
  if (trocaEmail || trocaSenha) await conferirSenhaProfissional(id, data['senha_atual']);
  if (trocaEmail) {
    const dup = await pool.query('SELECT 1 FROM profissional WHERE LOWER(email) = $1 AND id_profissional <> $2', [campos['email'], id]);
    if (dup.rowCount) throw new ErroPerfil('Este e-mail já está em uso');
  }

  const fields: string[] = [];
  const values: unknown[] = [];
  let idx = 1;
  for (const [k, v] of Object.entries(campos)) {
    fields.push(`${k} = $${idx++}`); // k vem da lista fixa, nunca do navegador
    values.push(v);
  }
  if (trocaSenha) {
    fields.push(`senha = $${idx++}`);
    values.push(await bcrypt.hash(String(data['nova_senha']), 12));
  }
  if (fields.length === 0) throw new ErroPerfil('Nenhum campo para atualizar');

  values.push(id);
  const result = await pool.query(
    `UPDATE profissional SET ${fields.join(', ')} WHERE id_profissional = $${idx}
     RETURNING id_profissional, nome, email, telefone, cidade, estado`,
    values
  );
  if (!result.rows[0]) throw new ErroPerfil('Profissional não encontrada');
  return result.rows[0];
}

/** Excluir a conta exige confirmar a senha. */
export async function confirmarSenhaParaExcluir(id: number, senha: unknown) {
  await conferirSenhaProfissional(id, senha);
}

/** Perfil para exibição sem senha (endereço, nascimento etc. ocultos). */
export async function perfilSemSenha(id: number) {
  return perfilProtegido(await findById(id) as Record<string, unknown>);
}

/** "Editar Perfil": confere a senha e devolve os dados completos + autorização de 10 min. */
export async function desbloquearPerfil(id: number, senha: unknown) {
  await conferirSenhaProfissional(id, senha).catch((e: unknown) => {
    throw e instanceof ErroPerfil && /incorreta/.test(e.message) ? new ErroPerfil('Senha incorreta') : e;
  });
  return { ...(await findById(id)), token_edicao: emitirTokenEdicao('profissional', id) };
}

export async function getDashboard(id: number) {

  const [hoje, solicitacoes, pacientes, receita] = await Promise.all([

    pool.query(

      `SELECT COUNT(*) AS total FROM agendamento

       WHERE id_profissional = $1 AND data_consulta = CURRENT_DATE AND status NOT IN ('Cancelado')`,

      [id]

    ),

    pool.query(

      `SELECT COUNT(*) AS total FROM agendamento

       WHERE id_profissional = $1 AND status = 'Agendado' AND id_reagendado_de IS NULL`,

      [id]

    ),

    pool.query(

      `SELECT COUNT(DISTINCT id_paciente) AS total FROM agendamento WHERE id_profissional = $1`,

      [id]

    ),

    pool.query(

      `SELECT COALESCE(SUM(f.valor), 0) AS total

       FROM financeiro f

       JOIN consulta c ON f.id_consulta = c.id_consulta

       JOIN agendamento a ON c.id_agendamento = a.id_agendamento

       WHERE a.id_profissional = $1 AND f.status_pagamento = 'Pago'`,

      [id]

    ),

  ]);



  return {

    consultas_hoje: Number((hoje.rows[0] as { total: string } | undefined)?.total ?? 0),

    solicitacoes_pendentes: Number((solicitacoes.rows[0] as { total: string } | undefined)?.total ?? 0),

    total_pacientes: Number((pacientes.rows[0] as { total: string } | undefined)?.total ?? 0),

    receita_total: Number((receita.rows[0] as { total: string } | undefined)?.total ?? 0),

  };

}



export async function deleteById(id: number) {

  const result = await pool.query(

    'DELETE FROM profissional WHERE id_profissional = $1 RETURNING id_profissional',

    [id]

  );

  if ((result.rowCount ?? 0) === 0) throw new Error('Profissional nao encontrado');

}