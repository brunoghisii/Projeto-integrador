import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as pacienteAreaController from '../controllers/pacienteAreaController.js';
import * as tramiteController from '../controllers/tramiteController.js';
import * as faturamentoController from '../controllers/faturamentoController.js';
import { authPacienteMiddleware } from '../middleware/authPaciente.js';

const router = Router();

router.use(authPacienteMiddleware);

// Rotas que conferem senha (revelar CPF, trocar senha, excluir conta): contra força bruta.
const limiteSenha = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Muitas tentativas. Aguarde 15 minutos.', error: 'RATE_LIMIT' },
});

router.get('/me', pacienteAreaController.getMe);
router.put('/me', limiteSenha, pacienteAreaController.updateMe);
router.delete('/me', limiteSenha, pacienteAreaController.deleteMe);
router.post('/me/cpf', limiteSenha, pacienteAreaController.getCpfComSenha);
router.post('/me/desbloquear', limiteSenha, pacienteAreaController.desbloquearPerfil);

router.get('/disponibilidade', pacienteAreaController.getDisponibilidade);

router.get('/agendamentos', pacienteAreaController.getAgendamentos);
router.post('/agendamentos', pacienteAreaController.createAgendamento);
router.put('/agendamentos/:id/reenviar', pacienteAreaController.reenviarSolicitacao);
router.post('/agendamentos/:id/encerrar-negada', pacienteAreaController.encerrarNegada);
router.delete('/agendamentos/:id', pacienteAreaController.cancelarAgendamento);

router.get('/historico', pacienteAreaController.getHistorico);
router.get('/tramites', tramiteController.listarDoPaciente);

// Limite próprio para as mensagens do paciente (evita spam na caixa da profissional).
const limiteRespostas = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Muitas mensagens seguidas. Tente novamente em alguns minutos.', error: 'RATE_LIMIT' },
});
router.post('/agendamentos/:id/tramites', limiteRespostas, tramiteController.responderDoPaciente);

router.get('/financeiro', pacienteAreaController.getFinanceiro);
router.get('/faturamentos', faturamentoController.listarDoPaciente);

router.get('/documentos', pacienteAreaController.listarDocumentos);
router.post('/documentos', pacienteAreaController.uploadDocumento);
router.delete('/documentos/:id', pacienteAreaController.deletarDocumento);

router.get('/sessoes', pacienteAreaController.getSessoes);

router.get('/sessoes', pacienteAreaController.getSessoes);
router.get('/clinica', pacienteAreaController.getClinica);
export default router;