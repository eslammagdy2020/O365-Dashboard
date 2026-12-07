import { Router } from 'express';
import {
  createExportController,
  createImportController,
  createPurgeController,
  type PurgeDependencies,
} from '../controllers/dataController.js';

export function createDataRoutes(
  dependencies: PurgeDependencies & {
    isSyncRunning: () => boolean;
  },
): Router {
  const router = Router();
  router.get('/export', createExportController(dependencies.getDatabase));
  router.post(
    '/import',
    createImportController(dependencies.getDatabase, dependencies.isSyncRunning),
  );
  router.post('/purge', createPurgeController(dependencies));
  return router;
}
