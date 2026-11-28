import type { Pool, PoolClient } from 'pg';
import pool from '../config/database.js';

// Predefinições de horário: regras (dias da semana, expediente, intervalo, duração)
// que geram sozinhas os horários em disponibilidade_agenda.
// Regras de segurança da agenda:
//  - horário com paciente (agendamento não cancelado) nunca é apagado nem alterado;
//  - horário bloqueado (agenda_bloqueio) nunca é gerado;
//  - o mesmo minuto nunca é gerado duas vezes para a mesma profissional.

type Db = Pool | PoolClient;

export class ErroValidacao extends Error {}
export class ErroNaoEncontrado extends Error {}

export const SERVICOS = ['Fisioterapia', 'Pilates', 'Ambos'] as const;
export type Servico = (typeof SERVICOS)[number];

const SEMANAS_INDETERMINADO = 4;     // sem data de fim: mantém 4 semanas à frente
const DIAS_MAX_PERIODO = 366;        // período com data de fim: no máximo 1 ano
const HORARIOS_MAX_GERACAO = 3000;   // proteção contra regra que gera horários demais

export interface Predefinicao {
  nome: string;
  dias_semana: number[];
  hora_inicio: string;
  hora_fim: string;
  intervalo_inicio: string | null;
  intervalo_fim: string | null;
  duracao_min: number;
  vagas: number;
  servico: Servico | null;
  data_inicio: string;
  data_fim: string | null;
  ativa: boolean;
}

interface PredefinicaoSalva extends Predefinicao {
  id_predefinicao: number;
  id_profissional: number;
  gerado_ate: string | null;
}

// ─── datas e horas (sempre no fuso do servidor, o mesmo do banco) ───────────

const RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;

function minutos(hora: string): number {
  const [h, m] = hora.split(':').map(Number);
  return h! * 60 + m!;
}

function hora(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

function dataValida(s: string): boolean {
  if (!RE_DATA.test(s)) return false;
  const [a, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(a!, m! - 1, d!));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m! - 1 && dt.getUTCDate() === d;
}

function somarDias(data: string, dias: number): string {
  const [a, m, d] = data.split('-').map(Number);
  return new Date(Date.UTC(a!, m! - 1, d! + dias)).toISOString().slice(0, 10);
}

function diferencaDias(de: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);
}

function diaDaSemana(data: string): number {
  return new Date(`${data}T00:00:00Z`).getUTCDay();
}

export function hojeLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Texto gravado no horário: a tela do paciente filtra pelo texto exato do tipo.
function servicoDoHorario(servico: Servico | null): string | null {
  if (servico === 'Ambos') return 'Fisioterapia ou Pilates';
  return servico;
}

// Horários de início de sessão de um dia: a sessão cabe inteira no expediente
// e não encosta no intervalo.
export function horariosDoDia(p: Pick<Predefinicao, 'hora_inicio' | 'hora_fim' | 'intervalo_inicio' | 'intervalo_fim' | 'duracao_min'>): string[] {
  const ini = minutos(p.hora_inicio);
  const fim = minutos(p.hora_fim);
  const intIni = p.intervalo_inicio ? minutos(p.intervalo_inicio) : null;
  const intFim = p.intervalo_fim ? minutos(p.intervalo_fim) : null;
  const lista: string[] = [];
  let t = ini;
  while (t + p.duracao_min <= fim) {
    const fimSessao = t + p.duracao_min;
    if (intIni !== null && intFim !== null && t < intFim && fimSessao > intIni) {
      t = intFim; // retoma depois do intervalo
      continue;
    }
    lista.push(hora(t));
    t = fimSessao;
  }
  return lista;
}

// ─── validação de entrada ────────────────────────────────────────────────────

function texto(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function inteiro(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) ? n : null;
}

export function validarPredefinicao(body: unknown): Predefinicao {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;

  const nome = texto(b['nome']);
  if (!nome || nome.length > 80) throw new ErroValidacao('Informe um nome de até 80 caracteres');

  const diasBrutos = Array.isArray(b['dias_semana']) ? b['dias_semana'] : [];
  const dias = [...new Set(diasBrutos.map(inteiro))];
  if (!dias.length) throw new ErroValidacao('Escolha pelo menos um dia da semana');
  if (dias.some(d => d === null || d < 0 || d > 6)) throw new ErroValidacao('Dia da semana inválido');

  const hora_inicio = texto(b['hora_inicio']);
  const hora_fim = texto(b['hora_fim']);
  if (!RE_HORA.test(hora_inicio) || !RE_HORA.test(hora_fim)) throw new ErroValidacao('Horário de início ou fim inválido');
  if (minutos(hora_fim) <= minutos(hora_inicio)) throw new ErroValidacao('O fim do expediente deve ser depois do início');

  let intervalo_inicio: string | null = texto(b['intervalo_inicio']) || null;
  let intervalo_fim: string | null = texto(b['intervalo_fim']) || null;
  if (intervalo_inicio || intervalo_fim) {
    if (!intervalo_inicio || !intervalo_fim || !RE_HORA.test(intervalo_inicio) || !RE_HORA.test(intervalo_fim)) {
      throw new ErroValidacao('Informe o início e o fim do intervalo');
    }
    if (minutos(intervalo_fim) <= minutos(intervalo_inicio)) throw new ErroValidacao('O fim do intervalo deve ser depois do início');
    if (minutos(intervalo_inicio) < minutos(hora_inicio) || minutos(intervalo_fim) > minutos(hora_fim)) {
      throw new ErroValidacao('O intervalo deve ficar dentro do expediente');
    }
  } else {
    intervalo_inicio = null;
    intervalo_fim = null;
  }

  const duracao_min = inteiro(b['duracao_min']);
  if (duracao_min === null || duracao_min < 5 || duracao_min > 480) throw new ErroValidacao('A duração da sessão deve ser de 5 a 480 minutos');

  const vagas = inteiro(b['vagas'] ?? 1);
  if (vagas === null || vagas < 1 || vagas > 50) throw new ErroValidacao('Vagas por horário devem ser de 1 a 50');

  const servicoBruto = texto(b['servico']);
  if (servicoBruto && !(SERVICOS as readonly string[]).includes(servicoBruto)) throw new ErroValidacao('Tipo de atendimento inválido');
  const servico = (servicoBruto || null) as Servico | null;

  const data_inicio = texto(b['data_inicio']);
  if (!dataValida(data_inicio)) throw new ErroValidacao('Data de início inválida');
  const data_fim = texto(b['data_fim']) || null;
  if (data_fim !== null) {
    if (!dataValida(data_fim)) throw new ErroValidacao('Data de fim inválida');
    if (data_fim < data_inicio) throw new ErroValidacao('A data de fim deve ser igual ou depois da data de início');
    if (data_fim < hojeLocal()) throw new ErroValidacao('A data de fim já passou');
    if (diferencaDias(data_inicio, data_fim) > DIAS_MAX_PERIODO) throw new ErroValidacao('O período pode ter no máximo 1 ano');
  }

  const ativa = b['ativa'] === undefined ? true : b['ativa'] === true;

  const p: Predefinicao = {
    nome, dias_semana: (dias as number[]).sort((x, y) => x - y), hora_inicio, hora_fim,
    intervalo_inicio, intervalo_fim, duracao_min, vagas, servico, data_inicio, data_fim, ativa,
  };
  if (!horariosDoDia(p).length) throw new ErroValidacao('Com esse expediente e essa duração não cabe nenhuma sessão');
  return p;
}

// ─── geração ─────────────────────────────────────────────────────────────────

// Último dia que a regra deve cobrir hoje.
function horizonte(p: Predefinicao): string {
  return p.data_fim ?? somarDias(hojeLocal(), SEMANAS_INDETERMINADO * 7 - 1);
}

// Uma consulta para contar (prévia) e para inserir: mesmas regras nos dois casos.
function sqlCandidatos(selecao: string): string {
  return `
    WITH cand AS (
      SELECT g.dt::date AS dia, h.hora
      FROM generate_series($2::date, $3::date, interval '1 day') AS g(dt)
      CROSS JOIN unnest($4::time[]) AS h(hora)
      WHERE EXTRACT(DOW FROM g.dt)::int = ANY($5::int[])
        AND (g.dt::date > CURRENT_DATE OR h.hora > LOCALTIME)
        AND NOT EXISTS (
          SELECT 1 FROM agenda_bloqueio b
          WHERE b.id_profissional = $1 AND b.data = g.dt::date
            AND (b.horario IS NULL OR to_char(b.horario, 'HH24:MI') = to_char(h.hora, 'HH24:MI')))
        AND NOT EXISTS (
          SELECT 1 FROM disponibilidade_agenda x
          WHERE x.id_profissional = $1 AND x.data_disponivel = g.dt::date
            AND to_char(x.horario, 'HH24:MI') = to_char(h.hora, 'HH24:MI')
            AND ($6::int IS NULL OR x.id_predefinicao IS DISTINCT FROM $6::int))
    )
    ${selecao}`;
}

function parametrosGeracao(profissionalId: number, p: Predefinicao, de: string, ate: string, ignorarId: number | null) {
  return [profissionalId, de, ate, horariosDoDia(p), p.dias_semana, ignorarId];
}

function periodo(p: Predefinicao, de?: string, ate?: string): { de: string; ate: string } | null {
  const inicio = [p.data_inicio, hojeLocal(), de ?? ''].sort().at(-1)!;
  const fim = [horizonte(p), ate ?? '9999-12-31'].sort()[0]!;
  return inicio <= fim ? { de: inicio, ate: fim } : null;
}

async function gerar(db: Db, profissionalId: number, id: number, p: Predefinicao, de?: string, ate?: string): Promise<number> {
  if (!p.ativa) return 0;
  const per = periodo(p, de, ate);
  if (!per) return 0;
  const r = await db.query(
    sqlCandidatos(`
      INSERT INTO disponibilidade_agenda (id_profissional, data_disponivel, horario, vagas, servico, id_predefinicao)
      SELECT $1, dia, hora, $7, $8, $9 FROM cand`),
    [...parametrosGeracao(profissionalId, p, per.de, per.ate, null), p.vagas, servicoDoHorario(p.servico), id]
  );
  return r.rowCount ?? 0;
}

export async function previa(profissionalId: number, p: Predefinicao, ignorarId: number | null = null, db: Db = pool) {
  const per = p.ativa ? periodo(p) : null;
  if (!per) return { total: 0, primeiro_dia: null, ultimo_dia: null, por_dia: horariosDoDia(p).length, indeterminado: !p.data_fim };
  const r = await db.query(
    sqlCandidatos(`SELECT COUNT(*)::int AS total, to_char(MIN(dia), 'YYYY-MM-DD') AS primeiro, to_char(MAX(dia), 'YYYY-MM-DD') AS ultimo FROM cand`),
    parametrosGeracao(profissionalId, p, per.de, per.ate, ignorarId)
  );
  const row = r.rows[0] as { total: number; primeiro: string | null; ultimo: string | null };
  return {
    total: row.total,
    primeiro_dia: row.primeiro,
    ultimo_dia: row.ultimo,
    por_dia: horariosDoDia(p).length,
    indeterminado: !p.data_fim,
  };
}

async function garantirLimite(db: Db, profissionalId: number, p: Predefinicao, ignorarId: number | null) {
  const { total } = await previa(profissionalId, p, ignorarId, db);
  if (total > HORARIOS_MAX_GERACAO) {
    throw new ErroValidacao(`Essa regra geraria ${total} horários (máximo ${HORARIOS_MAX_GERACAO}). Diminua o período ou aumente a duração.`);
  }
}

// ─── leitura ─────────────────────────────────────────────────────────────────

const CAMPOS_PRED = `
  p.id_predefinicao, p.id_profissional, p.nome, p.dias_semana,
  to_char(p.hora_inicio, 'HH24:MI') AS hora_inicio, to_char(p.hora_fim, 'HH24:MI') AS hora_fim,
  to_char(p.intervalo_inicio, 'HH24:MI') AS intervalo_inicio, to_char(p.intervalo_fim, 'HH24:MI') AS intervalo_fim,
  p.duracao_min, p.vagas, p.servico,
  to_char(p.data_inicio, 'YYYY-MM-DD') AS data_inicio, to_char(p.data_fim, 'YYYY-MM-DD') AS data_fim,
  p.ativa, to_char(p.gerado_ate, 'YYYY-MM-DD') AS gerado_ate`;

// Horário futuro: depois de agora no relógio do banco.
const FUTURO = `(da.data_disponivel > CURRENT_DATE OR (da.data_disponivel = CURRENT_DATE AND da.horario > LOCALTIME))`;

// Agendamento ativo naquele horário (mesmo minuto).
const TEM_PACIENTE = `EXISTS (
  SELECT 1 FROM agendamento a
  WHERE a.id_profissional = da.id_profissional AND a.data_consulta = da.data_disponivel
    AND to_char(a.horario, 'HH24:MI') = to_char(da.horario, 'HH24:MI')
    AND a.status <> 'Cancelado')`;

function normalizar(row: Record<string, unknown>): PredefinicaoSalva {
  return {
    ...(row as unknown as PredefinicaoSalva),
    dias_semana: ((row['dias_semana'] as number[]) || []).map(Number),
  };
}

async function obter(db: Db, id: number, profissionalId: number, travar = false): Promise<PredefinicaoSalva> {
  const r = await db.query(
    `SELECT ${CAMPOS_PRED} FROM agenda_predefinicao p
     WHERE p.id_predefinicao = $1 AND p.id_profissional = $2 ${travar ? 'FOR UPDATE' : ''}`,
    [id, profissionalId]
  );
  if (!r.rows[0]) throw new ErroNaoEncontrado('Predefinição não encontrada');
  return normalizar(r.rows[0]);
}

export async function listar(profissionalId: number) {
  const r = await pool.query(
    `SELECT ${CAMPOS_PRED},
            COUNT(da.id_disponibilidade) FILTER (WHERE ${FUTURO})::int AS horarios_futuros,
            COUNT(da.id_disponibilidade) FILTER (WHERE ${FUTURO} AND ${TEM_PACIENTE})::int AS horarios_com_paciente
     FROM agenda_predefinicao p
     LEFT JOIN disponibilidade_agenda da ON da.id_predefinicao = p.id_predefinicao
     WHERE p.id_profissional = $1
     GROUP BY p.id_predefinicao
     ORDER BY p.ativa DESC, p.nome`,
    [profissionalId]
  );
  return r.rows.map(normalizar);
}

// ─── escrita (sempre em transação, uma profissional por vez) ─────────────────

async function emTransacao<T>(profissionalId: number, fn: (c: PoolClient) => Promise<T>, client?: PoolClient): Promise<T> {
  // Com client recebido (teste), quem chamou controla a transação.
  if (client) {
    await client.query('SELECT pg_advisory_xact_lock(7301, $1)', [profissionalId]);
    return fn(client);
  }
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    // Trava por profissional: duas gerações simultâneas não duplicam horário.
    await c.query('SELECT pg_advisory_xact_lock(7301, $1)', [profissionalId]);
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

export interface HorarioComPaciente {
  data: string;
  horario: string;
  paciente: string;
  status: string;
}

async function horariosComPaciente(db: Db, where: string, values: unknown[]): Promise<HorarioComPaciente[]> {
  const r = await db.query(
    `SELECT to_char(da.data_disponivel, 'YYYY-MM-DD') AS data, to_char(da.horario, 'HH24:MI') AS horario,
            p.nome AS paciente, a.status
     FROM disponibilidade_agenda da
     JOIN agendamento a ON a.id_profissional = da.id_profissional AND a.data_consulta = da.data_disponivel
       AND to_char(a.horario, 'HH24:MI') = to_char(da.horario, 'HH24:MI') AND a.status <> 'Cancelado'
     JOIN paciente p ON p.id_paciente = a.id_paciente
     WHERE ${where} AND ${FUTURO}
     ORDER BY da.data_disponivel, da.horario`,
    values
  );
  return r.rows as HorarioComPaciente[];
}

// Apaga os horários futuros desta predefinição que não têm paciente.
async function removerLivres(db: Db, idPredefinicao: number): Promise<number> {
  const r = await db.query(
    `DELETE FROM disponibilidade_agenda da
     WHERE da.id_predefinicao = $1 AND ${FUTURO} AND NOT ${TEM_PACIENTE}`,
    [idPredefinicao]
  );
  return r.rowCount ?? 0;
}

// Depois de tirar horários de uma regra, as outras ativas preenchem o que lhes cabe.
async function regenerarOutras(db: Db, profissionalId: number, excetoId: number | null) {
  const r = await db.query(
    `SELECT ${CAMPOS_PRED} FROM agenda_predefinicao p
     WHERE p.id_profissional = $1 AND p.ativa AND ($2::int IS NULL OR p.id_predefinicao <> $2)
     ORDER BY p.id_predefinicao`,
    [profissionalId, excetoId]
  );
  for (const row of r.rows) {
    const p = normalizar(row);
    // Só até onde ela já tinha gerado; a rotina diária estende o resto.
    await gerar(db, profissionalId, p.id_predefinicao, p, undefined, p.gerado_ate ?? undefined);
  }
}

function cabeNaRegra(p: Predefinicao, data: string, horario: string): boolean {
  if (!p.ativa || data < p.data_inicio || (p.data_fim && data > p.data_fim)) return false;
  return p.dias_semana.includes(diaDaSemana(data)) && horariosDoDia(p).includes(horario);
}

export async function criar(profissionalId: number, p: Predefinicao, client?: PoolClient) {
  return emTransacao(profissionalId, async c => {
    await garantirLimite(c, profissionalId, p, null);
    const r = await c.query(
      `INSERT INTO agenda_predefinicao
         (id_profissional, nome, dias_semana, hora_inicio, hora_fim, intervalo_inicio, intervalo_fim,
          duracao_min, vagas, servico, data_inicio, data_fim, ativa, gerado_ate)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING id_predefinicao`,
      [profissionalId, p.nome, p.dias_semana, p.hora_inicio, p.hora_fim, p.intervalo_inicio, p.intervalo_fim,
        p.duracao_min, p.vagas, p.servico, p.data_inicio, p.data_fim, p.ativa, p.ativa ? horizonte(p) : null]
    );
    const id = (r.rows[0] as { id_predefinicao: number }).id_predefinicao;
    const gerados = await gerar(c, profissionalId, id, p);
    return { id_predefinicao: id, gerados };
  }, client);
}

export async function atualizar(profissionalId: number, id: number, novo: Predefinicao, client?: PoolClient) {
  return emTransacao(profissionalId, async c => {
    await obter(c, id, profissionalId, true);
    await garantirLimite(c, profissionalId, novo, id);
    const removidos = await removerLivres(c, id);
    const mantidos = await horariosComPaciente(c, 'da.id_predefinicao = $1', [id]);
    await c.query(
      `UPDATE agenda_predefinicao SET
         nome=$3, dias_semana=$4, hora_inicio=$5, hora_fim=$6, intervalo_inicio=$7, intervalo_fim=$8,
         duracao_min=$9, vagas=$10, servico=$11, data_inicio=$12, data_fim=$13, ativa=$14,
         gerado_ate=$15, atualizado_em=NOW()
       WHERE id_predefinicao=$1 AND id_profissional=$2`,
      [id, profissionalId, novo.nome, novo.dias_semana, novo.hora_inicio, novo.hora_fim, novo.intervalo_inicio,
        novo.intervalo_fim, novo.duracao_min, novo.vagas, novo.servico, novo.data_inicio, novo.data_fim, novo.ativa,
        novo.ativa ? horizonte(novo) : null]
    );
    const gerados = await gerar(c, profissionalId, id, novo);
    await regenerarOutras(c, profissionalId, id);
    // Só interessa listar o que ficou fora da regra nova.
    const conflitos = mantidos.filter(h => !cabeNaRegra(novo, h.data, h.horario));
    return { removidos, gerados, conflitos };
  }, client);
}

export async function definirAtiva(profissionalId: number, id: number, ativa: boolean) {
  const a = await obter(pool, id, profissionalId);
  const regra: Predefinicao = {
    nome: a.nome, dias_semana: a.dias_semana, hora_inicio: a.hora_inicio, hora_fim: a.hora_fim,
    intervalo_inicio: a.intervalo_inicio, intervalo_fim: a.intervalo_fim, duracao_min: a.duracao_min,
    vagas: a.vagas, servico: a.servico, data_inicio: a.data_inicio, data_fim: a.data_fim, ativa,
  };
  return atualizar(profissionalId, id, regra);
}

export async function excluir(profissionalId: number, id: number, client?: PoolClient) {
  return emTransacao(profissionalId, async c => {
    await obter(c, id, profissionalId, true);
    const removidos = await removerLivres(c, id);
    const conflitos = await horariosComPaciente(c, 'da.id_predefinicao = $1', [id]);
    // Os horários com paciente ficam; a coluna id_predefinicao vira NULL (avulso).
    await c.query(`DELETE FROM agenda_predefinicao WHERE id_predefinicao = $1 AND id_profissional = $2`, [id, profissionalId]);
    await regenerarOutras(c, profissionalId, null);
    return { removidos, conflitos };
  }, client);
}

// ─── bloqueios ───────────────────────────────────────────────────────────────

export interface DadosBloqueio {
  data: string;            // primeiro dia
  data_fim: string;        // último dia (igual a data quando é um dia só)
  horario: string | null;  // null = dia inteiro
  motivo: string | null;
}

const DIAS_MAX_BLOQUEIO = 366;

export function validarBloqueio(body: unknown): DadosBloqueio {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const data = texto(b['data']);
  if (!dataValida(data)) throw new ErroValidacao('Data inválida');
  if (data < hojeLocal()) throw new ErroValidacao('Não é possível bloquear uma data que já passou');
  const data_fim = texto(b['data_fim']) || data;
  if (!dataValida(data_fim)) throw new ErroValidacao('Data final inválida');
  if (data_fim < data) throw new ErroValidacao('A data final deve ser igual ou depois da data inicial');
  if (diferencaDias(data, data_fim) >= DIAS_MAX_BLOQUEIO) throw new ErroValidacao('O bloqueio pode ter no máximo 1 ano');
  const horario = texto(b['horario']) || null;
  if (horario !== null && !RE_HORA.test(horario)) throw new ErroValidacao('Horário inválido');
  const motivo = texto(b['motivo']) || null;
  if (motivo && motivo.length > 120) throw new ErroValidacao('O motivo pode ter até 120 caracteres');
  return { data, data_fim, horario, motivo };
}

// Cada dia é uma linha; os dias bloqueados juntos têm o mesmo id_lote.
export async function listarBloqueios(profissionalId: number) {
  const r = await pool.query(
    `SELECT id_bloqueio, COALESCE(id_lote, id_bloqueio) AS id_lote,
            to_char(data, 'YYYY-MM-DD') AS data, to_char(horario, 'HH24:MI') AS horario, motivo
     FROM agenda_bloqueio
     WHERE id_profissional = $1 AND data >= CURRENT_DATE
     ORDER BY data, horario NULLS FIRST`,
    [profissionalId]
  );
  return r.rows;
}

export async function bloquear(profissionalId: number, dados: DadosBloqueio, client?: PoolClient) {
  return emTransacao(profissionalId, async c => {
    // Um dia por linha; pula dias que já estão bloqueados por inteiro ou com o mesmo horário.
    const r = await c.query(
      `INSERT INTO agenda_bloqueio (id_profissional, data, horario, motivo)
       SELECT $1, g.dt::date, $4::time, $5
       FROM generate_series($2::date, $3::date, interval '1 day') AS g(dt)
       WHERE NOT EXISTS (
         SELECT 1 FROM agenda_bloqueio b
         WHERE b.id_profissional = $1 AND b.data = g.dt::date AND b.horario IS NULL)
       ON CONFLICT DO NOTHING
       RETURNING id_bloqueio`,
      [profissionalId, dados.data, dados.data_fim, dados.horario, dados.motivo]
    );
    if (!r.rowCount) {
      throw new ErroValidacao(dados.data === dados.data_fim
        ? (dados.horario ? 'Esse horário já está bloqueado' : 'Esse dia inteiro já está bloqueado')
        : 'Todos os dias desse período já estão bloqueados');
    }
    const ids = (r.rows as { id_bloqueio: number }[]).map(x => x.id_bloqueio);
    const id_lote = Math.min(...ids);
    await c.query(`UPDATE agenda_bloqueio SET id_lote = $1 WHERE id_bloqueio = ANY($2::int[])`, [id_lote, ids]);

    // Bloqueio de dia inteiro absorve os bloqueios de horário daqueles dias.
    if (dados.horario === null) {
      await c.query(
        `DELETE FROM agenda_bloqueio
         WHERE id_profissional = $1 AND data BETWEEN $2 AND $3 AND horario IS NOT NULL`,
        [profissionalId, dados.data, dados.data_fim]
      );
    }

    const escopo = `da.id_profissional = $1 AND da.data_disponivel BETWEEN $2::date AND $3::date
      AND ($4::text IS NULL OR to_char(da.horario, 'HH24:MI') = $4::text)`;
    const valores = [profissionalId, dados.data, dados.data_fim, dados.horario];
    // Tira os horários livres (de predefinição ou avulsos); os com paciente ficam e são listados.
    const del = await c.query(`DELETE FROM disponibilidade_agenda da WHERE ${escopo} AND ${FUTURO} AND NOT ${TEM_PACIENTE}`, valores);
    const conflitos = await horariosComPaciente(c, escopo, valores);
    return { id_lote, dias: ids.length, removidos: del.rowCount ?? 0, conflitos };
  }, client);
}

// Agrupa dias em trechos seguidos para gerar com poucas consultas.
function trechosSeguidos(dias: string[]): { de: string; ate: string }[] {
  const ordenados = [...new Set(dias)].sort();
  const trechos: { de: string; ate: string }[] = [];
  for (const d of ordenados) {
    const ultimo = trechos[trechos.length - 1];
    if (ultimo && somarDias(ultimo.ate, 1) === d) ultimo.ate = d;
    else trechos.push({ de: d, ate: d });
  }
  return trechos;
}

// As predefinições ativas voltam a gerar os dias liberados (dentro do que já tinham gerado).
async function regenerarDias(c: PoolClient, profissionalId: number, dias: string[]): Promise<number> {
  if (!dias.length) return 0;
  const preds = await c.query(
    `SELECT ${CAMPOS_PRED} FROM agenda_predefinicao p
     WHERE p.id_profissional = $1 AND p.ativa AND p.gerado_ate IS NOT NULL ORDER BY p.id_predefinicao`,
    [profissionalId]
  );
  let gerados = 0;
  for (const row of preds.rows) {
    const p = normalizar(row);
    for (const t of trechosSeguidos(dias)) {
      if (t.de > p.gerado_ate!) continue;
      gerados += await gerar(c, profissionalId, p.id_predefinicao, p, t.de, t.ate < p.gerado_ate! ? t.ate : p.gerado_ate!);
    }
  }
  return gerados;
}

// Desbloqueia um dia/horário.
export async function desbloquear(profissionalId: number, idBloqueio: number, client?: PoolClient) {
  return emTransacao(profissionalId, async c => {
    const r = await c.query(
      `DELETE FROM agenda_bloqueio WHERE id_bloqueio = $1 AND id_profissional = $2
       RETURNING to_char(data, 'YYYY-MM-DD') AS data`,
      [idBloqueio, profissionalId]
    );
    if (!r.rowCount) throw new ErroNaoEncontrado('Bloqueio não encontrado');
    const gerados = await regenerarDias(c, profissionalId, [(r.rows[0] as { data: string }).data]);
    return { dias: 1, gerados };
 }, client);
}

// Desbloqueia todos os dias de um período bloqueado junto.
export async function desbloquearLote(profissionalId: number, idLote: number, client?: PoolClient) {
  return emTransacao(profissionalId, async c => {
    const r = await c.query(
      `DELETE FROM agenda_bloqueio
       WHERE id_profissional = $2 AND COALESCE(id_lote, id_bloqueio) = $1
       RETURNING to_char(data, 'YYYY-MM-DD') AS data`,
      [idLote, profissionalId]
    );
    if (!r.rowCount) throw new ErroNaoEncontrado('Bloqueio não encontrado');
    const dias = (r.rows as { data: string }[]).map(x => x.data);
    const gerados = await regenerarDias(c, profissionalId, dias);
    return { dias: dias.length, gerados };
 }, client);
}

// Usado pela liberação manual: não deixa liberar horário avulso em data/hora bloqueada.
export async function motivoBloqueio(profissionalId: number, data: string, horario: string): Promise<string | null> {
  const r = await pool.query(
    `SELECT horario IS NULL AS dia_inteiro FROM agenda_bloqueio
     WHERE id_profissional = $1 AND data = $2::date
       AND (horario IS NULL OR to_char(horario, 'HH24:MI') = substring($3::text, 1, 5))
     ORDER BY horario NULLS FIRST LIMIT 1`,
    [profissionalId, data, horario]
  );
  if (!r.rows[0]) return null;
  return (r.rows[0] as { dia_inteiro: boolean }).dia_inteiro
    ? 'Dia bloqueado. Desbloqueie o dia antes de liberar horários.'
    : 'Horário bloqueado. Desbloqueie antes de liberar.';
}

// ─── rotina diária ───────────────────────────────────────────────────────────

// Estende as predefinições sem data de fim para manter 4 semanas à frente.
// Gera só os dias novos (depois de gerado_ate): horário removido à mão não volta.
export async function estenderPredefinicoes(): Promise<number> {
  const alvo = somarDias(hojeLocal(), SEMANAS_INDETERMINADO * 7 - 1);
  const r = await pool.query(
    `SELECT ${CAMPOS_PRED} FROM agenda_predefinicao p
     WHERE p.ativa AND p.data_fim IS NULL AND (p.gerado_ate IS NULL OR p.gerado_ate < $1)
     ORDER BY p.id_profissional, p.id_predefinicao`,
    [alvo]
  );
  let total = 0;
  for (const row of r.rows) {
    const p = normalizar(row);
    const de = p.gerado_ate ? somarDias(p.gerado_ate, 1) : undefined;
    try {
      total += await emTransacao(p.id_profissional, async c => {
        const n = await gerar(c, p.id_profissional, p.id_predefinicao, p, de, alvo);
        await c.query(`UPDATE agenda_predefinicao SET gerado_ate = $2 WHERE id_predefinicao = $1`, [p.id_predefinicao, alvo]);
        return n;
      });
    } catch (err) {
      console.error('[Agenda] Falha ao estender predefinição', p.id_predefinicao, err instanceof Error ? err.message : 'erro');
    }
  }
  return total;
}
