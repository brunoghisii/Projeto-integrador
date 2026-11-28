import { Router } from 'express';
import * as financeiroController from '../controllers/financeiroController.js';
import * as faturamentoController from '../controllers/faturamentoController.js';
import { authMiddleware } from '../middleware/auth.js';

const router = Router();

router.use(authMiddleware);

router.get('/', financeiroController.getResumo);
router.get('/receitas', financeiroController.getReceitas);
router.get('/despesas', financeiroController.getDespesas);
router.get('/saldo', financeiroController.getSaldo);
router.post('/registrar', financeiroController.registrar);

// Cobranças por agendamento (pagamento presencial, só registrado aqui)
router.get('/faturamentos', faturamentoController.listarDoProfissional);
router.put('/faturamentos/:id/valor', faturamentoController.definirValor);
router.post('/faturamentos/:id/recebimento', faturamentoController.confirmarRecebimento);
router.post('/faturamentos/:id/reabrir', faturamentoController.reabrir);

export default router;
