import bcrypt from 'bcryptjs';
import pool from '../config/database.js';
import { inserirTramite } from './tramiteService.js';

import { ErroPerfil, mascararCpf, perfilProtegido, politicaSenha, validarCamposPerfil } from '../utils/perfilValidacao.js';
import { emitirTokenEdicao } from '../utils/perfilEdicao.js';

const CAMPOS_PERFIL_PACIENTE = ['nome', 'telefone', 'cep', 'logradouro', 'numero', 'bairro', 'complemento', 'cidade', 'estado', 'foto_base64'] as const;

async function lerPerfil(pacienteId: number): Promise<Record<string, unknown>> {
  const result = await pool.query(
    `SELECT id_paciente, nome, cpf, nascimento, email, telefone, cep, logradouro, numero, bairro, complemento, cidade, estado, foto_base64
     FROM paciente WHERE id_paciente = $1`,
    [pacienteId]
  );
  const row = result.rows[0] as Record<string, unknown> | undefined;
  if (!row) throw new ErroPerfil('Paciente não encontrado');
  return row;
}

// Sem senha: só nome e foto; e-mail/telefone mascarados; endereço, nascimento e CPF ocultos.
export async function getMe(pacienteId: number) {
  return perfilProtegido(await lerPerfil(pacienteId));
}

/**
 * "Editar Perfil": confere a senha de acesso e devolve os dados completos (exceto o CPF,
 * que continua mascarado) e uma autorização de edição válida por 10 minutos.
 */
export async function desbloquearPerfil(pacienteId: number, senha: unknown) {
  await conferirSenha(pacienteId, senha).catch((e: unknown) => {
    throw e instanceof ErroPerfil && /incorreta/.test(e.message) ? new ErroPerfil('Senha incorreta') : e;
  });
  const { cpf, ...dados } = await lerPerfil(pacienteId);
  return { ...dados, cpf_mascarado: mascararCpf(cpf as string), token_edicao: emitirTokenEdicao('paciente', pacienteId) };
}

async function conferirSenha(pacienteId: number, senha: unknown): Promise<void> {
  if (typeof senha !== 'string' || !senha) throw new ErroPerfil('Informe sua senha');
  const r = await pool.query('SELECT senha FROM paciente WHERE id_paciente = $1', [pacienteId]);
  const row = r.rows[0] as { senha: string } | undefined;
  if (!row || !(await bcrypt.compare(senha, row.senha))) throw new ErroPerfil('Senha atual incorreta');
}

export async function updateMe(pacienteId: number, data: Record<string, unknown>) {
  const campos = validarCamposPerfil(data ?? {}, CAMPOS_PERFIL_PACIENTE);
  const fields: string[] = [];
  const values: unknown[] = [];
  let idx = 1;
  for (const [k, v] of Object.entries(campos)) {
    fields.push(`${k} = $${idx++}`); // k vem da lista fixa acima, nunca do navegador
    values.push(v);
  }

  // Troca de senha: exige a senha atual e segue a política.
  if (data && data['novaSenha']) {
    const nova = politicaSenha(data['novaSenha']);
    await conferirSenha(pacienteId, data['senhaAtual']);
    fields.push(`senha = $${idx++}`);
    values.push(await bcrypt.hash(nova, 12));
  }

  if (fields.length === 0) throw new ErroPerfil('Nenhum campo para atualizar');

  values.push(pacienteId);
  const result = await pool.query(
    `UPDATE paciente SET ${fields.join(', ')} WHERE id_paciente = $${idx} RETURNING id_paciente, nome, email`,
    values
  );
  return result.rows[0];
}

/** Excluir a conta exige confirmar a senha. */
export async function confirmarSenhaParaExcluir(pacienteId: number, senha: unknown) {
  await conferirSenha(pacienteId, senha);
}

export async function deleteMe(pacienteId: number) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const agendamentos = await client.query(
      'SELECT id_agendamento FROM agendamento WHERE id_paciente = $1',
      [pacienteId]
    );

    for (const ag of agendamentos.rows as { id_agendamento: number }[]) {
      const consultas = await client.query(
        'SELECT id_consulta FROM consulta WHERE id_agendamento = $1',
        [ag.id_agendamento]
      );
      for (const c of consultas.rows as { id_consulta: number }[]) {
        await client.query('DELETE FROM historico WHERE id_consulta = $1', [c.id_consulta]);
        await client.query('DELETE FROM financeiro WHERE id_consulta = $1', [c.id_consulta]);
        await client.query('DELETE FROM consulta WHERE id_consulta = $1', [c.id_consulta]);
      }
    }

    await client.query('DELETE FROM historico WHERE id_paciente = $1', [pacienteId]);
    await client.query('DELETE FROM agendamento WHERE id_paciente = $1', [pacienteId]);
    await client.query('DELETE FROM paciente WHERE id_paciente = $1', [pacienteId]);

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function verificarSenhaEObterCpf(pacienteId: number, senha: string): Promise<string> {
  const result = await pool.query(
    'SELECT cpf, senha FROM paciente WHERE id_paciente = $1',
    [pacienteId]
  );
  const row = result.rows[0] as { cpf: string; senha: string } | undefined;
  if (!row) throw new Error('Paciente nao encontrado');
  const valido = await bcrypt.compare(senha, row.senha);
  if (!valido) throw new Error('Senha incorreta');
  return row.cpf;
}

// Horários liberados por TODOS os profissionais. Cada slot diz de quem é, para o
// agendamento ser criado com o profissional que liberou aquele horário.
export async function getDisponibilidade() {
  const result = await pool.query(
    `SELECT da.id_disponibilidade, da.id_profissional, p.nome AS profissional_nome,
            da.data_disponivel, da.horario, da.vagas, da.servico,
            COUNT(a.id_agendamento) FILTER (WHERE a.status NOT IN ('Cancelado')) AS ocupacoes,
            COUNT(a.id_agendamento) FILTER (WHERE a.status NOT IN ('Cancelado')) >= da.vagas AS ocupado
     FROM disponibilidade_agenda da
     JOIN profissional p ON p.id_profissional = da.id_profissional
     LEFT JOIN agendamento a
       ON a.id_profissional = da.id_profissional
      AND a.data_consulta = da.data_disponivel
      AND substring(a.horario::text, 1, 5) = substring(da.horario::text, 1, 5)
     WHERE da.data_disponivel >= CURRENT_DATE AND da.vagas > 0
     GROUP BY da.id_disponibilidade, p.nome
     ORDER BY da.data_disponivel, da.horario, p.nome`
  );
  return result.rows;
}

export async function getAgendamentos(pacienteId: number) {
  const result = await pool.query(
    `SELECT id_agendamento, data_consulta, horario, status, observacoes, motivo_pendencia,
            negado, motivo_negativa, negado_em
     FROM agendamento
     WHERE id_paciente = $1
     ORDER BY data_consulta DESC, horario ASC`,
    [pacienteId]
  );
  return result.rows;
}

export const OBS_REENVIO_MAX = 2000;

/**
 * O paciente ajusta e reenvia uma solicitação que estava "Pendente" (pedido de ajuste)
 * ou que foi NEGADA pela profissional. A negada só volta se o horário ainda estiver no
 * futuro, sem bloqueio e com vaga (o horário foi liberado quando ela negou).
 */
export async function reenviarSolicitacao(agendamentoId: number, pacienteId: number, observacoes?: string) {
  const obs = typeof observacoes === 'string' ? observacoes.trim() : '';
  if (obs.length > OBS_REENVIO_MAX) throw new Error(`A mensagem pode ter até ${OBS_REENVIO_MAX} caracteres`);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const a = await client.query(
      `SELECT id_agendamento, id_profissional, status, negado, data_consulta, to_char(horario, 'HH24:MI') AS hora,
              (data_consulta + horario) > LOCALTIMESTAMP AS futuro
         FROM agendamento
        WHERE id_agendamento = $1 AND id_paciente = $2
        FOR UPDATE`,
      [agendamentoId, pacienteId],
    );
    const ag = a.rows[0] as { id_profissional: number; status: string; negado: boolean; data_consulta: Date; hora: string; futuro: boolean } | undefined;
    const negada = ag?.status === 'Cancelado' && ag.negado;
    if (!ag || (ag.status !== 'Pendente' && !negada)) throw new Error('Solicitação não encontrada ou não pode ser reenviada');

    if (negada) {
      if (!obs) throw new Error('Explique o ajuste para a profissional antes de reenviar');
      if (!ag.futuro) throw new Error('O horário desta solicitação já passou. Faça uma nova solicitação escolhendo outro horário.');
      // Mesma trava da agenda: evita dois pacientes pegarem a última vaga ao mesmo tempo.
      await client.query('SELECT pg_advisory_xact_lock(7301, $1)', [ag.id_profissional]);
      const bloq = await client.query(
        `SELECT 1 FROM agenda_bloqueio
          WHERE id_profissional = $1 AND data = $2
            AND (horario IS NULL OR to_char(horario, 'HH24:MI') = $3) LIMIT 1`,
        [ag.id_profissional, ag.data_consulta, ag.hora],
      );
      if (bloq.rowCount) throw new Error('Esse horário não está mais disponível. Faça uma nova solicitação escolhendo outro horário.');
      const vaga = await client.query(
        `SELECT COALESCE((SELECT vagas FROM disponibilidade_agenda
                           WHERE id_profissional = $1 AND data_disponivel = $2 AND to_char(horario, 'HH24:MI') = $3
                           LIMIT 1), 1) AS vagas,
                (SELECT COUNT(*) FROM agendamento
                  WHERE id_profissional = $1 AND data_consulta = $2 AND to_char(horario, 'HH24:MI') = $3
                    AND status <> 'Cancelado' AND id_agendamento <> $4)::int AS ocupados`,
        [ag.id_profissional, ag.data_consulta, ag.hora, agendamentoId],
      );
      const v = vaga.rows[0] as { vagas: number; ocupados: number };
      if (v.ocupados >= Number(v.vagas)) throw new Error('Esse horário já foi ocupado. Faça uma nova solicitação escolhendo outro horário.');
    }

    const r = await client.query(
      `UPDATE agendamento
          SET status = 'Agendado', motivo_pendencia = NULL, negado = FALSE,
              -- mantém o "[Atendimento: X]" do pedido original (é o tipo que a profissional vê)
              observacoes = CASE
                WHEN NULLIF($3, '') IS NULL THEN observacoes
                WHEN observacoes ~ '^\[Atendimento:[^]]*\]'
                  THEN substring(observacoes from '^\[Atendimento:[^]]*\]') || ' ' || $3
                ELSE $3 END
        WHERE id_agendamento = $1 AND id_paciente = $2
        RETURNING id_agendamento`,
      [agendamentoId, pacienteId, obs],
    );
    await client.query('COMMIT');

    if (negada) {
      try {
        const nome = await pool.query('SELECT nome FROM paciente WHERE id_paciente = $1', [pacienteId]);
        await inserirTramite(agendamentoId, 'resposta_paciente', `Ajustei e reenviei a solicitação: ${obs}`,
          String((nome.rows[0] as { nome?: string } | undefined)?.nome || 'Paciente').slice(0, 150));
      } catch { /* não bloqueia o reenvio */ }
    }
    return r.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** O paciente desiste da solicitação negada: ela passa a ser uma solicitação cancelada comum. */
export async function encerrarNegada(agendamentoId: number, pacienteId: number) {
  const r = await pool.query(
    `UPDATE agendamento SET negado = FALSE
      WHERE id_agendamento = $1 AND id_paciente = $2 AND status = 'Cancelado' AND negado
      RETURNING id_agendamento`,
    [agendamentoId, pacienteId],
  );
  if (!r.rowCount) throw new Error('Solicitação não encontrada');
  try {
    await inserirTramite(agendamentoId, 'sistema', 'O paciente cancelou a solicitação depois da negativa.');
  } catch { /* não bloqueia */ }
}

export async function createAgendamento(
  pacienteId: number,
  data: { data_consulta: string; horario: string; observacoes?: string; id_profissional?: number },
) {
  const horarioLimpo = data.horario.substring(0, 5);
  const dataHora = new Date(`${data.data_consulta}T${horarioLimpo}`);
  if (dataHora <= new Date()) throw new Error('Data e horario devem ser no futuro');

  // Profissional do horário: o informado pela tela; senão, quem liberou esse horário
  // (e ainda tem vaga); sem horário liberado, o primeiro profissional (comportamento antigo).
  const idInformado = Number(data.id_profissional);
  const profResult = Number.isInteger(idInformado) && idInformado > 0
    ? await pool.query('SELECT id_profissional FROM profissional WHERE id_profissional = $1', [idInformado])
    : await pool.query(
      `SELECT da.id_profissional
         FROM disponibilidade_agenda da
         LEFT JOIN agendamento a
           ON a.id_profissional = da.id_profissional AND a.data_consulta = da.data_disponivel
          AND substring(a.horario::text, 1, 5) = $2 AND a.status != 'Cancelado'
        WHERE da.data_disponivel = $1 AND substring(da.horario::text, 1, 5) = $2
        GROUP BY da.id_disponibilidade
       HAVING COUNT(a.id_agendamento) < da.vagas
        ORDER BY da.id_profissional
        LIMIT 1`,
      [data.data_consulta, horarioLimpo],
    );
  const prof = (profResult.rows[0]
    ?? (await pool.query('SELECT id_profissional FROM profissional ORDER BY id_profissional LIMIT 1')).rows[0]
  ) as { id_profissional: number } | undefined;
  if (!prof) throw new Error('Nenhum profissional encontrado');

  // 1. Busca o número máximo de vagas estipulado na agenda para esse horário
  const slotInfo = await pool.query(
    `SELECT vagas FROM disponibilidade_agenda 
     WHERE id_profissional = $1 AND data_disponivel = $2 AND horario::text LIKE $3`,
    [prof.id_profissional, data.data_consulta, `${horarioLimpo}%`]
  );
  const limiteVagas = slotInfo.rows[0] ? Number(slotInfo.rows[0].vagas) : 1;

  // 2. Calcula a ocupação global real do horário (quantas linhas ativas existem ali)
  const ocupacoes = await pool.query(
    `SELECT COUNT(id_agendamento) as total FROM agendamento
     WHERE id_profissional = $1 AND data_consulta = $2 AND horario::text LIKE $3 AND status != 'Cancelado'`,
    [prof.id_profissional, data.data_consulta, `${horarioLimpo}%`]
  );
  const totalOcupado = Number(ocupacoes.rows[0]?.total || 0);

  // 3. Se as vagas já acabaram, bloqueia
  if (totalOcupado >= limiteVagas) {
    throw new Error('Horario indisponivel. Escolha outro horario.');
  }

  // 4. Se o limite permite, cria uma NOVA LINHA exclusiva para você (com seu id_paciente!)
  const result = await pool.query(
    `INSERT INTO agendamento (id_paciente, id_profissional, data_consulta, horario, status, observacoes)
     VALUES ($1,$2,$3,$4,'Agendado',$5)
     RETURNING *`,
    [pacienteId, prof.id_profissional, data.data_consulta, `${horarioLimpo}:00`, data.observacoes ?? null]
  );
  
  const row = result.rows[0] as { id_agendamento: number; data_consulta: string; horario: string } | undefined;
  if (!row) throw new Error('Erro ao criar agendamento');

  // A coluna DATE volta como objeto Date; a data informada (AAAA-MM-DD) é a fonte certa.
  const dp = String(data.data_consulta).substring(0, 10).split('-');
  const dataFmt = `${dp[2]}/${dp[1]}/${dp[0]}`;
  const hora = horarioLimpo;
  try {
    await inserirTramite(row.id_agendamento, 'sistema', `Solicitação de agendamento realizada pelo paciente para ${dataFmt} às ${hora}`);
  } catch { /* silencioso */ }

  return row;
}

export async function cancelarAgendamento(id: number, pacienteId: number) {
  const result = await pool.query(
    `UPDATE agendamento SET status = 'Cancelado'
     WHERE id_agendamento = $1 AND id_paciente = $2 AND status = 'Agendado'
     RETURNING id_agendamento`,
    [id, pacienteId]
  );
  if ((result.rowCount ?? 0) === 0) throw new Error('Agendamento nao encontrado ou nao pode ser cancelado');
}

export async function getHistorico(pacienteId: number) {
  const result = await pool.query(
    `SELECT h.id_historico, h.descricao, h.data_registro,
            c.diagnostico, c.prescricao, c.observacoes AS obs_consulta,
            a.data_consulta, a.horario,
            COALESCE(f.valor, 0) AS valor, f.forma_pagamento, f.status_pagamento
     FROM historico h
     JOIN consulta c ON h.id_consulta = c.id_consulta
     JOIN agendamento a ON c.id_agendamento = a.id_agendamento
     LEFT JOIN financeiro f ON f.id_consulta = c.id_consulta
     WHERE h.id_paciente = $1
     ORDER BY h.data_registro DESC`,
    [pacienteId]
  );
  return result.rows;
}

export async function getFinanceiro(pacienteId: number) {
  const result = await pool.query(
    `SELECT f.id_financeiro, f.valor, f.forma_pagamento, f.status_pagamento, f.data_pagamento,
            a.data_consulta, a.horario, c.diagnostico
     FROM financeiro f
     JOIN consulta c ON f.id_consulta = c.id_consulta
     JOIN agendamento a ON c.id_agendamento = a.id_agendamento
     WHERE a.id_paciente = $1
     ORDER BY f.data_pagamento DESC`,
    [pacienteId]
  );
  return result.rows;
}