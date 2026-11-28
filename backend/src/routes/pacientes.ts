import rateLimit from 'express-rate-limit';
import { Router } from 'express';
import * as pacientesController from '../controllers/pacientesController.js';
import { authMiddleware } from '../middleware/auth.js';

const router = Router();

router.use(authMiddleware);

// Revelar CPF do paciente exige a senha da profissional: limite contra força bruta.
const limiteSenha = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Muitas tentativas. Aguarde 15 minutos.', error: 'RATE_LIMIT' },
});

router.get('/', pacientesController.getAll);
router.post('/', pacientesController.create);
router.get('/:id', pacientesController.getById);
router.post('/:id/cpf', limiteSenha, pacientesController.revelarCpf);
router.put('/:id', pacientesController.updateById);
router.delete('/:id', pacientesController.deleteById);
router.get('/:id/historico', pacientesController.getHistorico);

export default router;
