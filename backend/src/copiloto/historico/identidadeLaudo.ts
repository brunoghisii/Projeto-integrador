// Confere se o laudo é do paciente cadastrado.
// A IA devolve, numa linha à parte, a identificação que aparece no documento (nome,
// nascimento, CPF). A comparação é feita aqui no servidor e só o RESULTADO é guardado
// ("confere" / "divergente" + quais campos), nunca os dados lidos do laudo.

export type StatusIdentidade = 'confere' | 'divergente' | 'sem_identificacao';

export interface IdentidadeLaudo {
  nome?: string | null;
  nascimento?: string | null;
  cpf?: string | null;
}

export interface CadastroPaciente {
  nome: string;
  nascimento: Date | string | null;
  cpf: string | null;
}

export interface ResultadoIdentidade {
  status: StatusIdentidade;
  divergencias: string[]; // ex.: ['nome', 'data de nascimento']
}

const MARCADOR = /^\s*IDENTIFICACAO\s*:\s*(\{.*\})\s*$/im;
const CONECTIVOS = new Set(['da', 'de', 'do', 'das', 'dos', 'e', 'di', 'du']);

/** Separa a linha de identificação do resumo clínico (que é o que fica guardado). */
export function separarIdentificacao(textoIA: string): { resumo: string; identidade: IdentidadeLaudo | null } {
  const m = textoIA.match(MARCADOR);
  const resumo = textoIA.replace(MARCADOR, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!m) return { resumo, identidade: null };
  try {
    const j = JSON.parse(m[1]!) as Record<string, unknown>;
    const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    return { resumo, identidade: { nome: s(j['nome']), nascimento: s(j['nascimento']), cpf: s(j['cpf']) } };
  } catch {
    return { resumo, identidade: null };
  }
}

function tokensNome(nome: string): string[] {
  return nome
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s.]/g, ' ')
    .split(/[\s.]+/)
    .filter((t) => t && !CONECTIVOS.has(t));
}

/** true = mesmo nome; false = outro nome; null = não dá para comparar. */
export function nomeConfere(nomeLaudo: string, nomeCadastro: string): boolean | null {
  const l = tokensNome(nomeLaudo);
  const c = tokensNome(nomeCadastro);
  if (!l.length || !c.length) return null;
  // Iniciais (ex.: "M. Silva") contam como a parte correspondente.
  const bate = (t: string) => c.some((x) => x === t || (t.length === 1 && x.startsWith(t)));
  const primeiro = c[0]!;
  const temPrimeiro = l.some((t) => t === primeiro || (t.length === 1 && primeiro.startsWith(t)));
  const iguais = l.filter(bate).length;
  if (l.length === 1) return temPrimeiro;
  // Primeiro nome presente e pelo menos mais uma parte igual (aceita ordem trocada e nome abreviado).
  return temPrimeiro && iguais >= 2;
}

function dataISO(v: Date | string | null | undefined): string | null {
  if (!v) return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return null;
}

export function compararIdentidade(laudo: IdentidadeLaudo | null, cadastro: CadastroPaciente): ResultadoIdentidade {
  if (!laudo) return { status: 'sem_identificacao', divergencias: [] };
  const divergencias: string[] = [];
  let conferidos = 0;

  if (laudo.nome) {
    const r = nomeConfere(laudo.nome, cadastro.nome);
    if (r === false) divergencias.push('nome');
    if (r === true) conferidos++;
  }
  const nascLaudo = dataISO(laudo.nascimento);
  const nascCad = dataISO(cadastro.nascimento);
  if (nascLaudo && nascCad) {
    if (nascLaudo !== nascCad) divergencias.push('data de nascimento');
    else conferidos++;
  }
  const cpfLaudo = (laudo.cpf ?? '').replace(/\D/g, '');
  const cpfCad = (cadastro.cpf ?? '').replace(/\D/g, '');
  if (cpfLaudo.length === 11 && cpfCad.length === 11) {
    if (cpfLaudo !== cpfCad) divergencias.push('CPF');
    else conferidos++;
  }

  if (divergencias.length) return { status: 'divergente', divergencias };
  return { status: conferidos ? 'confere' : 'sem_identificacao', divergencias: [] };
}

/** Texto padrão do alerta mostrado à profissional. */
export function textoAlertaIdentidade(nomeArquivo: string, divergencias: string[]): string {
  const campos = divergencias.length ? divergencias.join(', ') : 'identificação';
  return `O laudo "${nomeArquivo}" traz ${campos} diferente do cadastro do paciente.`;
}

export const CONDUTA_IDENTIDADE =
  'As informações desse laudo devem ser reavaliadas com o paciente antes de serem usadas (confirme se o documento é dele).';
