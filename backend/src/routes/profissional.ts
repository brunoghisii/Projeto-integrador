import { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import * as profissionalController from '../controllers/profissionalController.js';
import { authMiddleware } from '../middleware/auth.js';

const router = Router();

router.use(authMiddleware);

// O :id da URL tem de ser o da profissional logada (id do token). Sem isso, uma
// profissional conseguiria ver, alterar ou excluir a conta de outra (IDOR).
function apenasPropriaConta(req: Request, res: Response, next: NextFunction): void {
  const id = Number(req.params['id']);
  if (!Number.isInteger(id) || id <= 0 || id !== req.profissional!.id) {
    res.status(403).json({ success: false, message: 'Acesso negado', error: 'FORBIDDEN', timestamp: new Date().toISOString() });
    return;
  }
  next();
}

// Rotas que conferem senha (revelar CPF, trocar senha/e-mail, excluir conta): contra força bruta.
const limiteSenha = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Muitas tentativas. Aguarde 15 minutos.', error: 'RATE_LIMIT' },
});

router.get('/:id', apenasPropriaConta, profissionalController.getById);
router.put('/:id', apenasPropriaConta, limiteSenha, profissionalController.updateById);
router.get('/:id/dashboard', apenasPropriaConta, profissionalController.getDashboard);
router.post('/:id/cpf', apenasPropriaConta, limiteSenha, profissionalController.getCpfComSenha);
router.post('/:id/desbloquear', apenasPropriaConta, limiteSenha, profissionalController.desbloquearPerfil);
router.delete('/:id', apenasPropriaConta, limiteSenha, profissionalController.deleteById);

export default router;
