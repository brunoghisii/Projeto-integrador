// Perfil da profissional: tudo fica só para leitura até clicar em "Editar Perfil".
// Trocar senha ou e-mail exige a senha atual (o servidor confere de novo).

const FOTO_PADRAO = '../assets/avatar-padrao.svg';
const FOTO_MAX_BYTES = 2 * 1024 * 1024;
const CAMPOS = ['nome', 'email', 'telefone', 'cep', 'rua', 'numero', 'complemento', 'bairro', 'senha-atual', 'nova-senha', 'confirma-senha'];

let perfilAtual = null;
// Autorização de edição (10 min) recebida ao confirmar a senha; some ao sair da edição.
let tokenEdicao = null;
const PROTEGIDO = 'Protegido — clique em Editar Perfil';
const CAMPOS_PRIVADOS = ['email', 'telefone', 'cep', 'rua', 'numero', 'complemento', 'bairro', 'cidade', 'uf'];
let modoEdicao = false;
// undefined = foto não mudou; null = voltar à padrão; string = nova foto
let fotoNova = undefined;

function gerenciarMenuMobile() {
  const openBtn = document.getElementById('open-menu-btn');
  const closeBtn = document.getElementById('close-menu-btn');
  const sidebar = document.getElementById('mobile-sidebar');
  const backdrop = document.getElementById('menu-backdrop');
  if (!openBtn || !sidebar || !backdrop) return;
  openBtn.addEventListener('click', () => { sidebar.classList.add('open'); backdrop.classList.add('active'); });
  const fechar = () => { sidebar.classList.remove('open'); backdrop.classList.remove('active'); };
  if (closeBtn) closeBtn.addEventListener('click', fechar);
  backdrop.addEventListener('click', fechar);
}

function set(id, valor) {
  const el = document.getElementById(id);
  if (el) el.value = valor || '';
}

function get(id) {
  return (document.getElementById(id)?.value || '').trim();
}

function mostrarFoto(src) {
  const img = document.getElementById('perfil-foto');
  if (!img) return;
  img.onerror = () => { img.onerror = null; img.src = FOTO_PADRAO; };
  img.src = src || FOTO_PADRAO;
}

function popularFormulario(p) {
  perfilAtual = p;
  const protegido = !!p.protegido;
  CAMPOS_PRIVADOS.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.dataset.placeholderOriginal === undefined) el.dataset.placeholderOriginal = el.getAttribute('placeholder') || '';
    el.setAttribute('placeholder', protegido ? (id === 'uf' ? '••' : PROTEGIDO) : el.dataset.placeholderOriginal);
  });
  set('nome', p.nome);
  set('email', protegido ? p.email_mascarado : p.email);
  set('telefone', protegido ? p.telefone_mascarado : p.telefone);
  set('cep', p.cep);
  set('rua', p.logradouro);
  set('numero', p.numero);
  set('complemento', p.complemento);
  set('bairro', p.bairro);
  set('cidade', p.cidade);
  set('uf', p.estado);
  ['senha-atual', 'nova-senha', 'confirma-senha'].forEach(id => set(id, ''));
  const nomeEl = document.getElementById('perfil-nome');
  if (nomeEl) nomeEl.textContent = p.nome || '—';
  mostrarFoto(p.foto_base64);
}

function definirModo(edicao) {
  if (edicao && !tokenEdicao) { abrirModalDesbloquear(); return; }
  modoEdicao = edicao;
  CAMPOS.forEach(id => { const el = document.getElementById(id); if (el) el.disabled = !edicao; });
  // Cidade e UF vêm do CEP (readonly no HTML); só ficam com aparência de bloqueadas fora da edição.
  ['cidade', 'uf'].forEach(id => { const el = document.getElementById(id); if (el) el.disabled = !edicao; });
  document.getElementById('secao-senha').hidden = !edicao;
  document.getElementById('btn-editar-perfil').hidden = edicao;
  document.getElementById('btn-cancelar-perfil').hidden = !edicao;
  document.getElementById('btn-salvar-perfil').hidden = !edicao;
  document.getElementById('perfil-foto-badge').hidden = !edicao;
  document.getElementById('perfil-foto-input').disabled = !edicao;
  const img = document.getElementById('perfil-foto');
  document.getElementById('btn-foto-padrao').hidden = !edicao || img.getAttribute('src') === FOTO_PADRAO;
}

// Reduz a foto para no máximo 400 px (JPEG) antes de enviar.
function reduzirFoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
    reader.onload = (e) => {
      const original = e.target.result;
      const img = new Image();
      img.onerror = () => reject(new Error('O arquivo não é uma imagem válida.'));
      img.onload = () => {
        try {
          const escala = Math.min(1, 400 / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * escala);
          canvas.height = Math.round(img.height * escala);
          const ctx = canvas.getContext('2d');
          if (!ctx) { resolve(original); return; }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        } catch { resolve(original); }
      };
      img.src = original;
    };
    reader.readAsDataURL(file);
  });
}

function validarAntesDeSalvar() {
  const nome = get('nome');
  if (nome.length < 3 || nome.length > 100) return 'Informe seu nome (3 a 100 caracteres).';
  const email = get('email');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return 'E-mail inválido.';
  const tel = get('telefone').replace(/\D/g, '');
  if (tel.length < 10 || tel.length > 11) return 'Telefone deve ter DDD e 8 ou 9 dígitos.';
  const cep = get('cep').replace(/\D/g, '');
  if (cep && cep.length !== 8) return 'CEP deve ter 8 dígitos.';

  const atual = document.getElementById('senha-atual').value;
  const nova = document.getElementById('nova-senha').value;
  const conf = document.getElementById('confirma-senha').value;
  if (nova || conf) {
    if (nova !== conf) return 'As senhas não coincidem.';
    if (nova.length < 8 || !/[A-Za-zÀ-ÿ]/.test(nova) || !/\d/.test(nova)) return 'A nova senha precisa de 8 caracteres ou mais, com letras e números.';
    if (!atual) return 'Informe a senha atual para trocar a senha.';
  }
  const trocouEmail = perfilAtual && email.toLowerCase() !== String(perfilAtual.email || '').toLowerCase();
  if (trocouEmail && !atual) return 'Informe a senha atual para trocar o e-mail.';
  return null;
}

// ── Desbloqueio com senha ─────────────────────────────────────

function abrirModalDesbloquear() {
  const input = document.getElementById('senha-desbloquear');
  if (input) { input.value = ''; input.type = 'password'; }
  document.getElementById('modal-desbloquear').hidden = false;
  setTimeout(() => input?.focus(), 50);
}

function fecharModalDesbloquear() {
  document.getElementById('modal-desbloquear').hidden = true;
  const input = document.getElementById('senha-desbloquear');
  if (input) input.value = '';
}

async function confirmarDesbloqueio(profissionalId) {
  const input = document.getElementById('senha-desbloquear');
  const senha = input?.value || '';
  if (!senha) { showNotification('Digite sua senha.', 'error'); return; }
  const btn = document.getElementById('btn-confirmar-desbloquear');
  btn.disabled = true;
  try {
    const dados = await desbloquearPerfilProfissional(profissionalId, senha);
    tokenEdicao = dados?.token_edicao || null;
    if (!tokenEdicao) throw new Error('Não foi possível liberar a edição.');
    fecharModalDesbloquear();
    popularFormulario(dados);
    definirModo(true);
  } catch (err) {
    showNotification(err.message || 'Senha incorreta.', 'error');
    if (input) { input.value = ''; input.focus(); }
  } finally {
    btn.disabled = false;
  }
}

// Sai da edição: descarta a autorização e volta a mostrar os dados protegidos.
async function voltarParaProtegido(profissionalId) {
  tokenEdicao = null;
  fotoNova = undefined;
  try { popularFormulario(await obterProfissional(profissionalId)); } catch { /* mantém a tela */ }
  definirModo(false);
}

window.addEventListener('DOMContentLoaded', async () => {
  if (!verificarAutenticacao()) return;
  gerenciarMenuMobile();

  const bell = document.getElementById('bell-button');
  const notiDropdown = document.getElementById('noti-dropdown');
  if (bell && notiDropdown) {
    bell.addEventListener('click', (e) => { e.stopPropagation(); notiDropdown.classList.toggle('show'); });
    document.addEventListener('click', () => notiDropdown.classList.remove('show'));
  }

  const profissionalId = getUsuario()?.id;

  definirModo(false);
  try {
    popularFormulario(await obterProfissional(profissionalId));
  } catch (err) {
    showNotification(err.message || 'Erro ao carregar perfil.', 'error');
  }

  // Editar Perfil: primeiro confirma a senha de acesso
  document.getElementById('btn-editar-perfil').addEventListener('click', abrirModalDesbloquear);
  document.getElementById('btn-cancelar-desbloquear').addEventListener('click', fecharModalDesbloquear);
  document.getElementById('modal-desbloquear').addEventListener('click', (e) => { if (e.target.id === 'modal-desbloquear') fecharModalDesbloquear(); });
  document.getElementById('senha-desbloquear').addEventListener('keydown', (e) => { if (e.key === 'Enter') confirmarDesbloqueio(profissionalId); });
  document.getElementById('btn-confirmar-desbloquear').addEventListener('click', () => confirmarDesbloqueio(profissionalId));

  document.getElementById('btn-cancelar-perfil').addEventListener('click', () => voltarParaProtegido(profissionalId));

  // Foto (só em edição)
  document.getElementById('perfil-foto-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!modoEdicao || !file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { showNotification('Use uma foto JPG, PNG ou WEBP.', 'error'); return; }
    if (file.size > 8 * 1024 * 1024) { showNotification('A imagem deve ter no máximo 8 MB.', 'error'); return; }
    try {
      const dataUrl = await reduzirFoto(file);
      if (dataUrl.length * 0.75 > FOTO_MAX_BYTES) { showNotification('A foto ficou grande demais. Escolha outra.', 'error'); return; }
      fotoNova = dataUrl;
      mostrarFoto(dataUrl);
      document.getElementById('btn-foto-padrao').hidden = false;
    } catch (err) {
      showNotification(err.message || 'Não foi possível usar esta imagem.', 'error');
    }
  });

  document.getElementById('btn-foto-padrao').addEventListener('click', () => {
    if (!modoEdicao) return;
    fotoNova = null;
    mostrarFoto(null);
    document.getElementById('btn-foto-padrao').hidden = true;
  });

  // Busca automática pelo CEP (ViaCEP)
  document.getElementById('cep')?.addEventListener('blur', async () => {
    if (!modoEdicao) return;
    const cep = get('cep').replace(/\D/g, '');
    if (cep.length !== 8) return;
    try {
      const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const dados = await res.json();
      if (!dados.erro) {
        set('rua', dados.logradouro);
        set('bairro', dados.bairro);
        set('cidade', dados.localidade);
        set('uf', dados.uf);
      }
    } catch { /* sem CEP automático */ }
  });

  // Salvar tudo de uma vez
  document.getElementById('form-perfil-prof').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!modoEdicao) return;
    const erro = validarAntesDeSalvar();
    if (erro) { showNotification(erro, 'error'); return; }

    const btn = document.getElementById('btn-salvar-perfil');
    btn.disabled = true;
    btn.textContent = 'Salvando...';

    const dados = {
      nome: get('nome'),
      email: get('email'),
      telefone: get('telefone').replace(/\D/g, ''),
      cep: get('cep').replace(/\D/g, ''),
      logradouro: get('rua'),
      numero: get('numero'),
      complemento: get('complemento'),
      bairro: get('bairro'),
      cidade: get('cidade'),
      estado: get('uf'),
    };
    const atual = document.getElementById('senha-atual').value;
    const nova = document.getElementById('nova-senha').value;
    if (atual) dados.senha_atual = atual;
    if (nova) dados.nova_senha = nova;
    if (fotoNova !== undefined) dados.foto_base64 = fotoNova || '';
    dados.token_edicao = tokenEdicao;

    try {
      await atualizarProfissional(profissionalId, dados);
      // Mantém o nome do menu/cabeçalho em dia
      const u = getUsuario();
      if (u) setUsuario({ ...u, nome: dados.nome, email: dados.email });
      showNotification('Perfil atualizado com sucesso!');
      await voltarParaProtegido(profissionalId);
    } catch (err) {
      showNotification(err.message || 'Erro ao salvar.', 'error');
      // Autorização vencida: volta a proteger e pede a senha de novo ao editar.
      if (/expirou|Editar Perfil/.test(err.message || '')) await voltarParaProtegido(profissionalId);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Salvar Alterações';
    }
  });

  // Mostrar/ocultar senha
  document.querySelectorAll('.eye-icon').forEach(icon => {
    icon.addEventListener('click', () => {
      const input = icon.previousElementSibling;
      if (!input) return;
      input.type = input.type === 'password' ? 'text' : 'password';
      icon.textContent = input.type === 'password' ? 'visibility' : 'visibility_off';
    });
  });
});
