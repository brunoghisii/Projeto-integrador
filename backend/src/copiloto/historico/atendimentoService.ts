import { createHash } from 'node:crypto';
import pool from '../../config/database.js';
import { anonimizar, configIA, ErroIA, gerarResposta } from '../ia/geminiClient.js';
import { analisarConsulta } from '../raciocinio/raciocinioEngine.js';
import { alertasIdentidade, garantirExtracoes, paraResumo, type LaudoResumo, type LinhaLaudo } from './laudoService.js';
import { CONDUTA_IDENTIDADE } from './identidadeLaudo.js';

// Copiloto do atendimento: ao abrir uma consulta no Histórico, revisa AQUELA consulta
// (trâmites, documentos enviados, sessões e conclusão) e devolve:
//  - pendências calculadas por regras (sempre, mesmo sem IA);
//  - alertas das regras de segurança (red flags);
//  - um parecer da IA (quando habilitada).
// Cada consulta tem a sua análise, guardada com uma "assinatura" do conteúdo: se nada mudou,
// devolve a mesma análise; se entrou trâmite, documento ou sessão nova, gera outra.

export class AtendimentoNaoEncontrado extends Error {}

const MAX_TEXTO = 600;
const MAX_TRAMITES = 30;

const INSTRUCAO = `Você é o Copiloto da fisioterapeuta, revisando UM atendimento (uma consulta) do histórico.
Você recebe: a situação da consulta, os trâmites (mensagens entre a fisioterapeuta e o paciente, em ordem), os achados dos documentos enviados, as sessões registradas, as pendências que o sistema já detectou e os alertas das regras de segurança.

Responda em português do Brasil, em Markdown simples, com exatamente estas seções:
### Como está o atendimento
2 a 4 tópicos: em que etapa está, o que já foi feito e o que já foi comunicado ao paciente.
### Documentos — análise técnica
Para cada documento: o que traz de relevante para a fisioterapia e se é coerente com a queixa e com as condutas registradas. Se não houver documento, escreva apenas "Nenhum documento neste atendimento."
### Próximos passos
3 a 5 ações objetivas para a fisioterapeuta (ex.: responder a dúvida do paciente, pedir exame ou liberação médica, registrar a sessão, reavaliar).
### Atenção
Só inclua se houver red flag, restrição médica, contradição entre documento e conduta, ou paciente sem resposta; caso contrário, omita a seção.

Regras: não dê diagnóstico médico nem prescreva medicamentos; não invente dados; os alertas das regras de segurança têm prioridade e devem aparecer em "Atenção"; não cite nomes nem dados pessoais. A decisão final é da fisioterapeuta. No máximo 260 palavras.`;

const ROTULO_TRAMITE: Record<string, { autor: string; rotulo: string }> = {
  em_analise: { autor: 'Fisioterapeuta', rotulo: 'Em análise (paciente vê)' },
  mais_informacoes: { autor: 'Fisioterapeuta', rotulo: 'Pediu mais informações (paciente vê)' },
  concluido: { autor: 'Fisioterapeuta', rotulo: 'Atendimento concluído (paciente vê)' },
  interna: { autor: 'Fisioterapeuta', rotulo: 'Análise interna' },
  resposta_paciente: { autor: 'Paciente', rotulo: 'Mensagem do paciente' },
  documento: { autor: 'Sistema', rotulo: 'Documento recebido' },
  sistema: { autor: 'Sistema', rotulo: 'Sistema' },
  informacao: { autor: 'Fisioterapeuta', rotulo: 'Informação' },
  solucao: { autor: 'Fisioterapeuta', rotulo: 'Solução' },
};
const TIPOS_PROFISSIONAL = new Set(['em_analise', 'mais_informacoes', 'concluido', 'interna', 'informacao', 'solucao']);

export interface Pendencia {
  nivel: 'alta' | 'media' | 'info';
  texto: string;
}

export interface AnaliseAtendimento {
  idAgendamento: number;
  geradoEm: string;
  iaHabilitada: boolean;
  pendencias: Pendencia[];
  alertas: { severidade: string; descricao: string; conduta: string }[];
  documentos: LaudoResumo[];
  resumo: { tramites: number; mensagensPaciente: number; documentos: number; sessoes: number };
  analise?: string;
  modelo?: string;
  erro?: string;
}

interface Dados {
  ag: {
    id_agendamento: number; id_paciente: number; data_consulta: string; horario: string; status: string;
    observacoes: string | null; motivo_pendencia: string | null; nome: string; nascimento: string | null;
  };
  tramites: { id_tramite: number; numero_tramite: number; tipo: string; descricao: string; criado_em: string }[];
  docs: LinhaLaudo[];
  sessoes: Record<string, unknown>[];
  conclusao: Record<string, unknown> | null;
}

// ─── utilitários ─────────────────────────────────────────────────────────────

const iso = (d: unknown) => {
  if (!d) return '';
  const dt = d instanceof Date ? d : new Date(String(d));
  return Number.isNaN(dt.getTime()) ? String(d).slice(0, 10) : dt.toISOString();
};

/** Data local da consulta (coluna DATE chega como Date à meia-noite local). */
function diaLocal(d: unknown): string {
  if (d instanceof Date) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  return String(d ?? '').slice(0, 10);
}

function hojeLocal(): string {
  return diaLocal(new Date());
}

function diasEntre(deIso: string, ateIso: string): number {
  return Math.round((Date.parse(`${ateIso.slice(0, 10)}T00:00:00Z`) - Date.parse(`${deIso.slice(0, 10)}T00:00:00Z`)) / 86400000);
}

/** Tempo relativo em vez de data: não identifica e a IA entende a ordem dos fatos. */
function quando(dataIso: string): string {
  if (!dataIso) return 'data desconhecida';
  const d = diasEntre(dataIso.length > 10 ? diaLocal(new Date(dataIso)) : dataIso, hojeLocal());
  if (d === 0) return 'hoje';
  if (d === 1) return 'ontem';
  if (d > 1) return `há ${d} dias`;
  if (d === -1) return 'amanhã';
  return `daqui a ${-d} dias`;
}

const dataBR = (dataIso: string) => {
  const d = dataIso.length > 10 ? diaLocal(new Date(dataIso)) : dataIso.slice(0, 10);
  return `${d.slice(8, 10)}/${d.slice(5, 7)}`;
};

function escaparRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Tira o nome do paciente (inteiro e cada parte) antes de mandar texto para a IA. */
function semNomes(texto: string, nome: string): string {
  let t = texto;
  const partes = [nome.trim(), ...nome.trim().split(/\s+/)].filter((p) => p.length >= 3);
  for (const p of partes.sort((a, b) => b.length - a.length)) {
    t = t.replace(new RegExp(`\\b${escaparRegex(p)}\\b`, 'gi'), '[PACIENTE]');
  }
  return anonimizar(t);
}

const corta = (t: unknown, max = MAX_TEXTO) => {
  const s = String(t ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

// ─── leitura ─────────────────────────────────────────────────────────────────

async function carregar(idProfissional: number, idAgendamento: number): Promise<Dados> {
  const a = await pool.query(
    `SELECT a.id_agendamento, a.id_paciente, a.data_consulta, a.horario, a.status, a.observacoes, a.motivo_pendencia,
            p.nome, p.nascimento
       FROM agendamento a
       JOIN paciente p ON p.id_paciente = a.id_paciente
      WHERE a.id_agendamento = $1 AND a.id_profissional = $2`,
    [idAgendamento, idProfissional],
  );
  const ag = a.rows[0] as Dados['ag'] | undefined;
  if (!ag) throw new AtendimentoNaoEncontrado('Atendimento nao encontrado');

  const [tramites, docs, sessoes, conclusao] = await Promise.all([
    pool.query(
      `SELECT id_tramite, numero_tramite, tipo, descricao, criado_em
         FROM tramite WHERE id_agendamento = $1 ORDER BY numero_tramite`,
      [idAgendamento],
    ),
    pool.query(
      `SELECT d.id_documento, d.nome_arquivo, d.tipo_arquivo, d.data_upload,
              e.resumo, e.erro, (e.id_documento IS NOT NULL) AS extraido,
              e.identidade_status, e.identidade_divergencias
         FROM documento d
         LEFT JOIN copiloto_laudo_extracao e ON e.id_documento = d.id_documento
        WHERE d.id_agendamento = $1 AND d.id_paciente = $2
        ORDER BY d.id_documento`,
      [idAgendamento, ag.id_paciente],
    ),
    pool.query(
      `SELECT id_sessao, numero_sessao, data_sessao, descricao_realizada, observacoes_internas, prescricao_texto,
              medicamentos, orientacoes_paciente, proxima_sessao_data, status
         FROM sessao_consulta WHERE id_agendamento = $1 AND id_profissional = $2 ORDER BY id_sessao`,
      [idAgendamento, idProfissional],
    ),
    pool.query(
      `SELECT diagnostico, prescricao, observacoes, plano_proximo
         FROM consulta WHERE id_agendamento = $1 ORDER BY id_consulta DESC LIMIT 1`,
      [idAgendamento],
    ),
  ]);

  return {
    ag,
    tramites: tramites.rows,
    docs: docs.rows as LinhaLaudo[],
    sessoes: sessoes.rows,
    conclusao: (conclusao.rows[0] as Record<string, unknown> | undefined) ?? null,
  };
}

function assinatura(d: Dados): string {
  const base = JSON.stringify({
    s: d.ag.status,
    dia: diaLocal(d.ag.data_consulta),
    h: String(d.ag.horario).slice(0, 5),
    t: d.tramites.map((t) => [t.id_tramite, String(t.descricao).length]),
    d: d.docs.map((x) => [x.id_documento, x.resumo?.length ?? 0, x.erro ? 1 : 0, x.identidade_status ?? '']),
    se: d.sessoes.map((x) => [x['id_sessao'], String(x['descricao_realizada'] ?? '').length]),
    c: d.conclusao ? Object.values(d.conclusao).map((v) => String(v ?? '').length) : null,
    // Pendências de prazo mudam com o dia mesmo sem dado novo.
    hoje: hojeLocal(),
  });
  return createHash('sha256').update(base).digest('hex');
}

// ─── pendências por regras (não dependem da IA) ──────────────────────────────

function calcularPendencias(d: Dados): Pendencia[] {
  const p: Pendencia[] = [];
  const hoje = hojeLocal();
  const dia = diaLocal(d.ag.data_consulta);
  const status = d.ag.status;

  if (status === 'Agendado') p.push({ nivel: 'media', texto: 'Solicitação ainda não confirmada. Confirme, peça mais informações ou recuse.' });
  if (status === 'Pendente') p.push({ nivel: 'info', texto: 'Aguardando o paciente completar a solicitação (pedido de ajuste).' });
  if (status === 'Confirmado' && dia < hoje && !d.sessoes.length) {
    p.push({ nivel: 'alta', texto: `A consulta de ${dataBR(dia)} já passou e não tem sessão registrada nem foi finalizada.` });
  }
  if (status === 'Finalizado' && !d.sessoes.length && !d.conclusao) {
    p.push({ nivel: 'media', texto: 'Atendimento finalizado sem sessão nem conclusão registradas.' });
  }

  // Conversa com o paciente: quem falou por último?
  const conversa = d.tramites.filter((t) => t.tipo === 'resposta_paciente' || t.tipo === 'mais_informacoes' || t.tipo === 'em_analise' || t.tipo === 'concluido');
  const ultima = conversa[conversa.length - 1];
  if (ultima?.tipo === 'resposta_paciente') {
    p.push({ nivel: 'alta', texto: `O paciente mandou mensagem ${quando(iso(ultima.criado_em))} e ainda não teve resposta.` });
  } else if (ultima?.tipo === 'mais_informacoes' && status !== 'Cancelado') {
    p.push({ nivel: 'info', texto: `Aguardando o paciente responder ao pedido de mais informações (enviado ${quando(iso(ultima.criado_em))}).` });
  }

  // Documento recebido sem nenhum trâmite da profissional depois dele.
  for (const doc of d.docs) {
    if (doc.identidade_status === 'divergente') {
      const campos = (doc.identidade_divergencias ?? []).join(', ') || 'identificação';
      p.push({ nivel: 'alta', texto: `O documento "${doc.nome_arquivo}" traz ${campos} diferente do cadastro. ${CONDUTA_IDENTIDADE}` });
    }
    const enviado = iso(doc.data_upload);
    const analisado = d.tramites.some((t) => TIPOS_PROFISSIONAL.has(t.tipo) && iso(t.criado_em) >= enviado);
    if (!analisado) p.push({ nivel: 'media', texto: `Documento "${doc.nome_arquivo}" recebido ${quando(enviado)} sem trâmite seu depois dele.` });
    if (doc.erro && !doc.resumo) p.push({ nivel: 'info', texto: `Não foi possível ler "${doc.nome_arquivo}" automaticamente; abra e confira.` });
  }

  if (status === 'Finalizado' && !d.tramites.some((t) => t.tipo === 'concluido')) {
    p.push({ nivel: 'info', texto: 'Para o paciente ver o encerramento, registre o trâmite "Atendimento concluído".' });
  }

  const ordem = { alta: 0, media: 1, info: 2 };
  return p.sort((a, b) => ordem[a.nivel] - ordem[b.nivel]);
}

// ─── prompt para a IA (sem identificação) ────────────────────────────────────

function idade(nascimento: string | null): number | undefined {
  if (!nascimento) return undefined;
  const n = new Date(nascimento);
  if (Number.isNaN(n.getTime())) return undefined;
  const h = new Date();
  let i = h.getFullYear() - n.getFullYear();
  if (h.getMonth() < n.getMonth() || (h.getMonth() === n.getMonth() && h.getDate() < n.getDate())) i--;
  return i >= 0 && i < 130 ? i : undefined;
}

function montarPrompt(d: Dados, pendencias: Pendencia[], alertas: AnaliseAtendimento['alertas']): string {
  const limpa = (t: unknown) => semNomes(corta(t), d.ag.nome);
  const i = idade(d.ag.nascimento);
  const linhas: string[] = [];

  linhas.push(`CONSULTA: status "${d.ag.status}", marcada para ${quando(diaLocal(d.ag.data_consulta))}.${i !== undefined ? ` Paciente de ${i} anos.` : ''}`);
  const obs = (d.ag.observacoes ?? '').replace(/^\[Atendimento:\s*([^\]]*)\]\s*/, 'Tipo de atendimento: $1. ').trim();
  if (obs) linhas.push(`PEDIDO DO PACIENTE: ${limpa(obs)}`);
  if (d.ag.motivo_pendencia) linhas.push(`MOTIVO DO PEDIDO DE AJUSTE: ${limpa(d.ag.motivo_pendencia)}`);

  const trs = d.tramites.slice(-MAX_TRAMITES);
  linhas.push(`\nTRÂMITES (${d.tramites.length}, do mais antigo ao mais recente):`);
  if (!trs.length) linhas.push('- nenhum');
  for (const t of trs) {
    const r = ROTULO_TRAMITE[t.tipo] ?? { autor: 'Sistema', rotulo: t.tipo };
    linhas.push(`- Nº${t.numero_tramite} [${r.autor} · ${r.rotulo} · ${quando(iso(t.criado_em))}] ${limpa(t.descricao)}`);
  }

  linhas.push(`\nDOCUMENTOS ENVIADOS NESTA CONSULTA (${d.docs.length}):`);
  if (!d.docs.length) linhas.push('- nenhum');
  d.docs.forEach((doc, idx) => {
    const tipo = (doc.tipo_arquivo || '').split('/').pop() || 'arquivo';
    const conteudo = doc.resumo ? semNomes(doc.resumo.replace(/\s+/g, ' ').slice(0, 1500), d.ag.nome) : (doc.erro ? 'não foi possível ler' : 'ainda não lido');
    const aviso = doc.identidade_status === 'divergente'
      ? ` [ATENÇÃO: a identificação deste documento (${(doc.identidade_divergencias ?? []).join(', ')}) NÃO confere com o cadastro do paciente; os achados não estão confirmados e devem ser reavaliados com o paciente]`
      : '';
    linhas.push(`- Documento ${idx + 1} (${tipo}, enviado ${quando(iso(doc.data_upload))})${aviso}: ${conteudo}`);
  });

  linhas.push(`\nSESSÕES REGISTRADAS NESTA CONSULTA (${d.sessoes.length}):`);
  for (const s of d.sessoes) {
    const partes = [
      s['descricao_realizada'] && `realizado: ${limpa(s['descricao_realizada'])}`,
      s['observacoes_internas'] && `obs.: ${limpa(s['observacoes_internas'])}`,
      s['prescricao_texto'] && `prescrição: ${limpa(s['prescricao_texto'])}`,
      s['medicamentos'] && `medicamentos citados: ${limpa(s['medicamentos'])}`,
      s['orientacoes_paciente'] && `orientações: ${limpa(s['orientacoes_paciente'])}`,
      s['proxima_sessao_data'] && `próxima sessão ${quando(diaLocal(s['proxima_sessao_data']))}`,
    ].filter(Boolean);
    linhas.push(`- Sessão ${s['numero_sessao'] ?? ''}: ${partes.join('; ') || 'sem detalhes'}`);
  }
  if (d.conclusao) {
    const c = d.conclusao;
    const partes = [
      c['diagnostico'] && `diagnóstico fisioterapêutico: ${limpa(c['diagnostico'])}`,
      c['prescricao'] && `prescrição: ${limpa(c['prescricao'])}`,
      c['plano_proximo'] && `plano: ${limpa(c['plano_proximo'])}`,
      c['observacoes'] && `obs.: ${limpa(c['observacoes'])}`,
    ].filter(Boolean);
    if (partes.length) linhas.push(`\nCONCLUSÃO REGISTRADA: ${partes.join('; ')}`);
  }

  linhas.push(`\nPENDÊNCIAS DETECTADAS PELO SISTEMA: ${pendencias.length ? pendencias.map((p) => `[${p.nivel}] ${semNomes(p.texto, d.ag.nome)}`).join('; ') : 'nenhuma'}`);
  linhas.push(`ALERTAS DAS REGRAS DE SEGURANÇA: ${alertas.length ? alertas.map((a) => `[${a.severidade}] ${a.descricao} — ${a.conduta}`).join('; ') : 'nenhum'}`);
  return linhas.join('\n');
}

// ─── análise ─────────────────────────────────────────────────────────────────

/**
 * Revisa uma consulta. Se nada mudou desde a última revisão e `forcar` for falso,
 * devolve a revisão guardada (sem chamar a IA de novo).
 */
export async function analisarAtendimento(idProfissional: number, idAgendamento: number, forcar = false): Promise<AnaliseAtendimento & { doCache: boolean }> {
  const dados = await carregar(idProfissional, idAgendamento);
  const ia = configIA();

  // Lê (uma vez só, com cache em tabela) os documentos ainda não lidos.
  if (ia.habilitada && dados.docs.length) await garantirExtracoes(dados.docs);

  const sig = assinatura(dados);
  if (!forcar) {
    const c = await pool.query(
      `SELECT resultado FROM copiloto_analise_atendimento
        WHERE id_agendamento = $1 AND id_profissional = $2 AND assinatura = $3`,
      [idAgendamento, idProfissional, sig],
    );
    const salvo = c.rows[0]?.resultado as AnaliseAtendimento | undefined;
    // Reaproveita se a IA respondeu (ou está desligada); se falhou, tenta de novo.
    if (salvo && (salvo.analise || !ia.habilitada)) return { ...salvo, doCache: true };
  }

  const pendencias = calcularPendencias(dados);

  const textoPaciente = [
    dados.ag.observacoes ?? '',
    ...dados.tramites.filter((t) => t.tipo === 'resposta_paciente').map((t) => t.descricao),
  ].join('\n').trim();
  const textoClinico = [
    ...dados.docs.map((x) => x.resumo ?? '').filter((r) => r && !/^Sem conteúdo clínico legível/i.test(r)),
    ...dados.sessoes.map((s) => [s['descricao_realizada'], s['observacoes_internas']].filter(Boolean).join(' ')),
  ].join('\n').trim();
  const regras = await analisarConsulta({
    ...(textoPaciente ? { hfa: textoPaciente } : {}),
    ...(textoClinico ? { hfp: textoClinico } : {}),
  });
  const alertas = [
    ...alertasIdentidade(dados.docs),
    ...regras.triagem.alertas.map((a) => ({ severidade: a.severidade as string, descricao: a.descricao, conduta: a.conduta })),
  ];

  const resultado: AnaliseAtendimento = {
    idAgendamento,
    geradoEm: new Date().toISOString(),
    iaHabilitada: ia.habilitada,
    pendencias,
    alertas,
    documentos: paraResumo(dados.docs),
    resumo: {
      tramites: dados.tramites.length,
      mensagensPaciente: dados.tramites.filter((t) => t.tipo === 'resposta_paciente').length,
      documentos: dados.docs.length,
      sessoes: dados.sessoes.length,
    },
  };

  if (ia.habilitada) {
    try {
      const r = await gerarResposta(INSTRUCAO, [{ role: 'user', parts: [{ text: montarPrompt(dados, pendencias, alertas) }] }]);
      resultado.analise = r.texto;
      resultado.modelo = r.modelo;
    } catch (err) {
      resultado.erro = err instanceof ErroIA ? err.message : 'Falha ao gerar a análise.';
      if (!(err instanceof ErroIA)) console.error('[Copiloto atendimento]', err instanceof Error ? err.message : 'erro');
    }
  }

  await pool.query(
    `INSERT INTO copiloto_analise_atendimento (id_agendamento, id_profissional, assinatura, resultado, gerado_em)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (id_agendamento) DO UPDATE SET
       id_profissional = EXCLUDED.id_profissional, assinatura = EXCLUDED.assinatura,
       resultado = EXCLUDED.resultado, gerado_em = NOW()`,
    [idAgendamento, idProfissional, sig, JSON.stringify(resultado)],
  );
  return { ...resultado, doCache: false };
}

// ─── documentos da consulta (para o visualizador do Histórico) ───────────────

/** Lista os documentos da consulta e os demais do mesmo paciente, sem o conteúdo. */
export async function listarDocumentosAtendimento(idProfissional: number, idAgendamento: number) {
  const a = await pool.query(
    'SELECT id_paciente FROM agendamento WHERE id_agendamento = $1 AND id_profissional = $2',
    [idAgendamento, idProfissional],
  );
  const idPaciente = (a.rows[0] as { id_paciente: number } | undefined)?.id_paciente;
  if (!idPaciente) throw new AtendimentoNaoEncontrado('Atendimento nao encontrado');
  const r = await pool.query(
    `SELECT d.id_documento, d.id_agendamento, d.nome_arquivo, d.tipo_arquivo, d.tamanho_bytes, d.data_upload,
            e.identidade_status, e.identidade_divergencias
       FROM documento d
       LEFT JOIN copiloto_laudo_extracao e ON e.id_documento = d.id_documento
      WHERE d.id_paciente = $1
      ORDER BY (d.id_agendamento = $2) DESC NULLS LAST, d.data_upload DESC NULLS LAST, d.id_documento DESC`,
    [idPaciente, idAgendamento],
  );
  const docs = r.rows as { id_agendamento: number | null }[];
  return {
    desteAtendimento: docs.filter((d) => d.id_agendamento === idAgendamento),
    outrosDoPaciente: docs.filter((d) => d.id_agendamento !== idAgendamento),
  };
}

/** Conteúdo de um documento, só se o paciente dele tem consulta com esta profissional. */
export async function obterDocumentoAtendimento(idProfissional: number, idAgendamento: number, idDocumento: number) {
  const r = await pool.query(
    `SELECT d.id_documento, d.nome_arquivo, d.tipo_arquivo, d.tamanho_bytes, d.conteudo_base64
       FROM documento d
       JOIN agendamento a ON a.id_paciente = d.id_paciente
      WHERE d.id_documento = $1 AND a.id_agendamento = $2 AND a.id_profissional = $3`,
    [idDocumento, idAgendamento, idProfissional],
  );
  if (!r.rows[0]) throw new AtendimentoNaoEncontrado('Documento nao encontrado');
  return r.rows[0];
}
