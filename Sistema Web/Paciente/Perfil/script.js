const eyeOpenURL = 'https://api.iconify.design/material-symbols:visibility-outline.svg?color=%239ca3af';
const eyeClosedURL = 'https://api.iconify.design/material-symbols:visibility-off-outline.svg?color=%239ca3af';

const FOTO_PADRAO = '../assets/avatar-padrao.svg';
const FOTO_MAX_BYTES = 2 * 1024 * 1024;

let dadosFormularioTemporarios = null;
// Autorização de edição (10 min) recebida ao confirmar a senha; some ao sair da edição.
let tokenEdicao = null;
const PROTEGIDO = 'Protegido — clique em Editar Perfil';
const CAMPOS_PRIVADOS = ['reg-nascimento', 'contato-email', 'contato-telefone', 'end-cep', 'end-logradouro',
  'end-numero', 'end-bairro', 'end-complemento', 'end-cidade', 'end-uf'];
let modoEdicaoAtivo = false;
// undefined = foto não mudou; null = voltar à padrão; string = nova foto (data URL)
let fotoBase64Nova = undefined;
let pacienteCpfAtual = null;
let cpfMascaradoAtual = null;
let timerCpfPaciente = null;

// ── Campos editáveis (CPF e email são somente leitura) ────────
// Data de nascimento e CPF não são alterados pelo paciente (dados de identificação).
const CAMPOS_EDITAVEIS = [
  'reg-nome',
  'contato-telefone',
  'end-cep', 'end-logradouro', 'end-numero', 'end-bairro',
  'end-complemento', 'end-cidade', 'end-uf',
  'acesso-senha-atual', 'acesso-senha', 'acesso-confirmar',
];

function togglePasswordVisibility(fieldId, imgId) {
  const field = document.getElementById(fieldId);
  const img = document.getElementById(imgId);
  if (field && img) {
    const isPassword = field.getAttribute('type') === 'password';
    field.setAttribute('type', isPassword ? 'text' : 'password');
    img.setAttribute('src', isPassword ? eyeClosedURL : eyeOpenURL);
  }
}

// Reduz a foto para no máximo 400 px (JPEG) antes de enviar: fica leve no banco.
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
          const lado = 400;
          const escala = Math.min(1, lado / Math.max(img.width, img.height));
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

async function previewImage() {
  const fileInput = document.getElementById('upload-photo');
  const profileImg = document.getElementById('profile-img');
  if (!modoEdicaoAtivo || !fileInput || !fileInput.files || !fileInput.files[0]) return;

  const file = fileInput.files[0];
  fileInput.value = '';
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    showNotification('Use uma foto JPG, PNG ou WEBP.', 'error');
    return;
  }
  if (file.size > 8 * 1024 * 1024) {
    showNotification('A imagem deve ter no máximo 8 MB.', 'error');
    return;
  }
  try {
    const dataUrl = await reduzirFoto(file);
    if (dataUrl.length * 0.75 > FOTO_MAX_BYTES) { showNotification('A foto ficou grande demais. Escolha outra.', 'error'); return; }
    if (profileImg) profileImg.src = dataUrl;
    fotoBase64Nova = dataUrl;
    document.getElementById('btn-remover-foto').hidden = false;
  } catch (err) {
    showNotification(err.message || 'Não foi possível usar esta imagem.', 'error');
  }
}

function usarFotoPadrao() {
  if (!modoEdicaoAtivo) return;
  fotoBase64Nova = null;
  const profileImg = document.getElementById('profile-img');
  if (profileImg) profileImg.src = FOTO_PADRAO;
  document.getElementById('btn-remover-foto').hidden = true;
}

// ── Modo visualização / edição ────────────────────────────────

function ativarModoVisualizacao() {
  modoEdicaoAtivo = false;
  CAMPOS_EDITAVEIS.forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.disabled = true; el.classList.add('campo-readonly'); }
  });
  // E-mail sempre somente leitura
  const emailEl = document.getElementById('contato-email');
  if (emailEl) { emailEl.disabled = true; emailEl.classList.add('campo-readonly'); }
  // Limpar senha
  ['acesso-senha-atual', 'acesso-senha', 'acesso-confirmar'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  // Foto só muda em "Editar Perfil"
  const badge = document.getElementById('upload-badge');
  const up = document.getElementById('upload-photo');
  if (badge) badge.hidden = true;
  if (up) up.disabled = true;
  const rem = document.getElementById('btn-remover-foto');
  if (rem) rem.hidden = true;

  document.getElementById('btn-liberar-edicao')?.style && (document.getElementById('btn-liberar-edicao').style.display = 'inline-flex');
  document.getElementById('btn-salvar')?.style && (document.getElementById('btn-salvar').style.display = 'none');
  document.getElementById('btn-cancelar-edicao')?.style && (document.getElementById('btn-cancelar-edicao').style.display = 'none');
  document.getElementById('secao-senha')?.style && (document.getElementById('secao-senha').style.display = 'none');
}

function ativarModoEdicao() {
  if (!tokenEdicao) { abrirModalDesbloquear(); return; }
  modoEdicaoAtivo = true;
  CAMPOS_EDITAVEIS.forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.disabled = false; el.classList.remove('campo-readonly'); }
  });
  // E-mail permanece readonly
  const emailEl2 = document.getElementById('contato-email');
  if (emailEl2) { emailEl2.disabled = true; emailEl2.classList.add('campo-readonly'); }
  // Foto liberada
  const badge = document.getElementById('upload-badge');
  const up = document.getElementById('upload-photo');
  if (badge) badge.hidden = false;
  if (up) up.disabled = false;
  const img = document.getElementById('profile-img');
  const rem = document.getElementById('btn-remover-foto');
  if (rem) rem.hidden = !img || img.getAttribute('src') === FOTO_PADRAO;

  document.getElementById('btn-liberar-edicao')?.style && (document.getElementById('btn-liberar-edicao').style.display = 'none');
  document.getElementById('btn-salvar')?.style && (document.getElementById('btn-salvar').style.display = 'inline-flex');
  document.getElementById('btn-cancelar-edicao')?.style && (document.getElementById('btn-cancelar-edicao').style.display = 'inline-flex');
  document.getElementById('secao-senha')?.style && (document.getElementById('secao-senha').style.display = 'block');
}

// ── Máscaras de input ─────────────────────────────────────────

function aplicarTravasInput() {
  const nascimentoInput = document.getElementById('reg-nascimento');
  const cepInput = document.getElementById('end-cep');
  const telefoneInput = document.getElementById('contato-telefone');

  if (nascimentoInput) {
    nascimentoInput.addEventListener('input', (e) => {
      let v = e.target.value.replace(/\D/g, '').substring(0, 8);
      v = v.replace(/(\d{2})(\d)/, '$1/$2').replace(/(\d{2})(\d)/, '$1/$2');
      e.target.value = v;
    });
  }
  if (cepInput) {
    cepInput.addEventListener('input', (e) => {
      let v = e.target.value.replace(/\D/g, '').substring(0, 8);
      v = v.replace(/^(\d{5})(\d)/, '$1-$2');
      e.target.value = v;
    });
  }
  if (telefoneInput) {
    telefoneInput.addEventListener('input', (e) => {
      let v = e.target.value.replace(/\D/g, '').substring(0, 11);
      v = v.replace(/^(\d{2})(\d)/g, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2');
      e.target.value = v;
    });
  }
}

function buscarCEP() {
  if (!modoEdicaoAtivo) return;
  const cepInput = document.getElementById('end-cep');
  if (!cepInput) return;
  const cep = cepInput.value.replace(/\D/g, '');
  if (cep.length !== 8) { showNotification('O CEP deve conter 8 dígitos.', 'error'); return; }

  fetch(`https://viacep.com.br/ws/${cep}/json/`)
    .then(r => r.json())
    .then(data => {
      if (!data.erro) {
        if (document.getElementById('end-logradouro')) document.getElementById('end-logradouro').value = data.logradouro || '';
        if (document.getElementById('end-bairro')) document.getElementById('end-bairro').value = data.bairro || '';
        if (document.getElementById('end-cidade')) document.getElementById('end-cidade').value = data.localidade || '';
        if (document.getElementById('end-uf')) document.getElementById('end-uf').value = data.uf || '';
        if (document.getElementById('end-numero')) document.getElementById('end-numero').focus();
      } else {
        showNotification('CEP não encontrado.', 'error');
      }
    })
    .catch(() => showNotification('Erro ao buscar o CEP.', 'error'));
}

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

function abrirModalExcluir() {
  const modal = document.getElementById('modal-excluir');
  if (modal) modal.classList.add('active');
}

function fecharModalExcluir() {
  const modal = document.getElementById('modal-excluir');
  if (modal) modal.classList.remove('active');
  const motivoSelect = document.getElementById('motivo-exclusao');
  if (motivoSelect) motivoSelect.value = '';
  const senha = document.getElementById('senha-exclusao');
  if (senha) senha.value = '';
}

async function confirmarExclusao() {
  const motivoSelect = document.getElementById('motivo-exclusao');
  if (!motivoSelect || !motivoSelect.value) {
    showNotification('Selecione o motivo da exclusão.', 'error');
    return;
  }
  const senha = document.getElementById('senha-exclusao')?.value || '';
  if (!senha) { showNotification('Digite sua senha para confirmar.', 'error'); return; }
  const btn = document.getElementById('btn-confirmar-exclusao');
  if (btn) btn.disabled = true;
  try {
    await excluirContaPaciente(motivoSelect.value, senha);
    localStorage.removeItem('paciente_token');
    localStorage.removeItem('paciente');
    showNotification('Conta excluída com sucesso.');
    setTimeout(() => { window.location.href = '../login/index.html'; }, 1000);
  } catch (err) {
    showNotification(err.message || 'Erro ao excluir conta.', 'error');
    if (btn) btn.disabled = false;
    return;
  }
  if (btn) btn.disabled = false;
  fecharModalExcluir();
}

function fecharModalSalvar() {
  const modal = document.getElementById('modal-salvar');
  if (modal) modal.classList.remove('active');
  dadosFormularioTemporarios = null;
}

async function confirmarSalvamento() {
  if (!dadosFormularioTemporarios) return;
  const btn = document.getElementById('btn-confirmar-salvar');
  if (btn) btn.disabled = true;
  try {
    await atualizarPerfilPaciente({ ...dadosFormularioTemporarios, token_edicao: tokenEdicao });
    showNotification('Perfil atualizado com sucesso!');
    await voltarParaProtegido();
  } catch (err) {
    showNotification(err.message || 'Erro ao salvar perfil.', 'error');
    // Autorização vencida: volta a proteger e pede a senha de novo ao editar.
    if (/expirou|Editar Perfil/.test(err.message || '')) await voltarParaProtegido();
  } finally {
    if (btn) btn.disabled = false;
  }
  fecharModalSalvar();
}

// ── Desbloqueio com senha ─────────────────────────────────────

function abrirModalDesbloquear() {
  const modal = document.getElementById('modal-desbloquear');
  const input = document.getElementById('input-senha-desbloquear');
  if (input) input.value = '';
  modal?.classList.add('active');
  setTimeout(() => input?.focus(), 50);
}

function fecharModalDesbloquear() {
  document.getElementById('modal-desbloquear')?.classList.remove('active');
  const input = document.getElementById('input-senha-desbloquear');
  if (input) input.value = '';
}

async function confirmarDesbloqueio() {
  const input = document.getElementById('input-senha-desbloquear');
  const senha = input?.value || '';
  if (!senha) { showNotification('Digite sua senha.', 'error'); return; }
  const btn = document.getElementById('btn-confirmar-desbloquear');
  if (btn) btn.disabled = true;
  try {
    const dados = await desbloquearPerfilPaciente(senha);
    tokenEdicao = dados?.token_edicao || null;
    if (!tokenEdicao) throw new Error('Não foi possível liberar a edição.');
    fecharModalDesbloquear();
    preencherFormulario(dados);
    ativarModoEdicao();
  } catch (err) {
    showNotification(err.message || 'Senha incorreta.', 'error');
    if (input) { input.value = ''; input.focus(); }
  } finally {
    if (btn) btn.disabled = false;
  }
}

// Sai da edição: descarta a autorização e volta a mostrar os dados protegidos.
async function voltarParaProtegido() {
  tokenEdicao = null;
  fotoBase64Nova = undefined;
  try {
    const perfil = await obterPerfilPaciente();
    if (perfil) preencherFormulario(perfil);
  } catch { /* mantém a tela */ }
  ativarModoVisualizacao();
}

function preencherFormulario(dados) {
  const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val || ''; };
  const protegido = !!dados.protegido;
  // Placeholder avisa que o campo está protegido (e some quando os dados completos chegam).
  CAMPOS_PRIVADOS.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (!el.dataset.placeholderOriginal) el.dataset.placeholderOriginal = el.getAttribute('placeholder') || '';
    el.setAttribute('placeholder', protegido ? (id === 'end-uf' ? '••' : PROTEGIDO) : el.dataset.placeholderOriginal);
  });

  let nascimentoFormatado = '';
  if (dados.nascimento) {
    const p = String(dados.nascimento).substring(0, 10).split('-');
    nascimentoFormatado = `${p[2]}/${p[1]}/${p[0]}`;
  }

  set('reg-nome', dados.nome);
  cpfMascaradoAtual = dados.cpf_mascarado || null;
  // CPF: o servidor só manda mascarado; o completo exige a senha.
  pacienteCpfAtual = null;
  mascarCpfPaciente();
  set('reg-nascimento', protegido ? '••/••/••••' : nascimentoFormatado);
  set('contato-email', protegido ? dados.email_mascarado : dados.email);
  set('contato-telefone', protegido ? dados.telefone_mascarado : formatarTelefone(dados.telefone));
  set('end-cep', dados.cep ? dados.cep.replace(/^(\d{5})(\d{3})$/, '$1-$2') : '');
  set('end-logradouro', dados.logradouro);
  set('end-numero', dados.numero);
  set('end-bairro', dados.bairro);
  set('end-complemento', dados.complemento);
  set('end-cidade', dados.cidade);
  set('end-uf', dados.estado);

  // Senha nunca pré-preenchida
  set('acesso-senha', '');
  set('acesso-confirmar', '');

  // Foto de perfil
  // Sem foto salva, mostra a foto padrão.
  const profileImg = document.getElementById('profile-img');
  if (profileImg) {
    profileImg.src = dados.foto_base64 || FOTO_PADRAO;
    profileImg.onerror = () => { profileImg.onerror = null; profileImg.src = FOTO_PADRAO; };
  }

  const headerNome = document.getElementById('txt-nome-header');
  if (headerNome) headerNome.textContent = dados.nome || '';
}

// ── CPF do paciente ───────────────────────────────────────────

function mascarCpfPaciente() {
  const el = document.getElementById('cpf-paciente-display');
  const btn = document.getElementById('btn-reveal-cpf-paciente');
  if (el) el.textContent = cpfMascaradoAtual || '•••.•••.•••-••';
  if (el) el.style.letterSpacing = '2px';
  if (btn) btn.innerHTML = '<span class="material-symbols-outlined" style="font-size:18px;">lock</span>';
  if (timerCpfPaciente) { clearTimeout(timerCpfPaciente); timerCpfPaciente = null; }
}

function revelarCpfDisplay(cpf) {
  const el = document.getElementById('cpf-paciente-display');
  const btn = document.getElementById('btn-reveal-cpf-paciente');
  if (el) { el.textContent = formatarCpf(cpf); el.style.letterSpacing = '0'; }
  if (btn) btn.innerHTML = '<span class="material-symbols-outlined" style="font-size:18px;">lock_open</span>';
  if (timerCpfPaciente) clearTimeout(timerCpfPaciente);
  timerCpfPaciente = setTimeout(mascarCpfPaciente, 30000);
}

function abrirModalCpfPaciente() {
  const modal = document.getElementById('modal-cpf-paciente');
  const input = document.getElementById('input-senha-cpf-paciente');
  if (modal) modal.classList.add('active');
  if (input) { input.value = ''; input.focus(); }
}

function fecharModalCpfPaciente() {
  const modal = document.getElementById('modal-cpf-paciente');
  if (modal) modal.classList.remove('active');
  const input = document.getElementById('input-senha-cpf-paciente');
  if (input) input.value = '';
}

async function confirmarRevealCpfPaciente() {
  const input = document.getElementById('input-senha-cpf-paciente');
  const senha = input?.value?.trim();
  if (!senha) { showNotification('Digite sua senha.', 'error'); return; }
  try {
    const result = await revelarCpfPaciente(senha);
    if (result?.cpf) {
      pacienteCpfAtual = result.cpf;
      revelarCpfDisplay(result.cpf);
      fecharModalCpfPaciente();
      showNotification('CPF revelado. Ocultado em 30 segundos.');
    }
  } catch (err) {
    showNotification(err.message || 'Senha incorreta.', 'error');
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  if (!verificarAutenticacaoPaciente()) return;
  aplicarTravasInput();
  gerenciarMenuMobile();

  try {
    const perfil = await obterPerfilPaciente();
    if (perfil) preencherFormulario(perfil);
  } catch (err) {
    showNotification(err.message || 'Erro ao carregar perfil.', 'error');
  }

  // Inicia em modo visualização
  ativarModoVisualizacao();

  // Botão revelar CPF
  document.getElementById('btn-reveal-cpf-paciente')?.addEventListener('click', () => {
    const display = document.getElementById('cpf-paciente-display');
    if (display && display.textContent !== '•••.•••.•••-••' && pacienteCpfAtual) {
      mascarCpfPaciente();
    } else {
      abrirModalCpfPaciente();
    }
  });

  // Enter no campo de senha do modal CPF
  document.getElementById('input-senha-cpf-paciente')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') confirmarRevealCpfPaciente();
  });

  // Botão liberar edição: primeiro confirma a senha de acesso
  document.getElementById('btn-liberar-edicao')?.addEventListener('click', abrirModalDesbloquear);
  document.getElementById('input-senha-desbloquear')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') confirmarDesbloqueio();
  });

  // Botão cancelar edição
  document.getElementById('btn-remover-foto')?.addEventListener('click', usarFotoPadrao);

  document.getElementById('btn-cancelar-edicao')?.addEventListener('click', voltarParaProtegido);

  // Submissão do formulário
  const formPerf = document.getElementById('form-perfil');
  if (formPerf) {
    formPerf.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!modoEdicaoAtivo) return;

      const telefoneLimpo = document.getElementById('contato-telefone')?.value.replace(/\D/g, '') || '';
      const cepLimpo = document.getElementById('end-cep')?.value.replace(/\D/g, '') || '';

      if (telefoneLimpo.length < 10) { showNotification('Telefone inválido.', 'error'); return; }
      if (cepLimpo.length !== 8) { showNotification('CEP incompleto.', 'error'); return; }

      const nome = (document.getElementById('reg-nome')?.value || '').trim();
      if (nome.length < 3 || nome.length > 100) { showNotification('Informe seu nome completo.', 'error'); return; }

      const senhaAtual = document.getElementById('acesso-senha-atual')?.value || '';
      const senha = document.getElementById('acesso-senha')?.value || '';
      const confirmar = document.getElementById('acesso-confirmar')?.value || '';
      if (senha || confirmar) {
        if (senha !== confirmar) { showNotification('As senhas não coincidem!', 'error'); return; }
        if (senha.length < 8 || !/[A-Za-zÀ-ÿ]/.test(senha) || !/\d/.test(senha)) {
          showNotification('A nova senha precisa de 8 caracteres ou mais, com letras e números.', 'error'); return;
        }
        if (!senhaAtual) { showNotification('Informe sua senha atual para trocar a senha.', 'error'); return; }
      }

      dadosFormularioTemporarios = {
        nome,
        telefone: telefoneLimpo,
        cep: cepLimpo,
        logradouro: document.getElementById('end-logradouro')?.value || '',
        numero: document.getElementById('end-numero')?.value || '',
        bairro: document.getElementById('end-bairro')?.value || '',
        complemento: document.getElementById('end-complemento')?.value || '',
        cidade: document.getElementById('end-cidade')?.value || '',
        estado: document.getElementById('end-uf')?.value || '',
        novaSenha: senha || undefined,
        senhaAtual: senha ? senhaAtual : undefined,
        // null = voltar à foto padrão; undefined = não mexe na foto
        foto_base64: fotoBase64Nova === undefined ? undefined : (fotoBase64Nova || ''),
      };

      const modal = document.getElementById('modal-salvar');
      if (modal) modal.classList.add('active');
    });
  }
});
