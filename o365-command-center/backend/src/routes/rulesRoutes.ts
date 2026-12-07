import { Router } from 'express';
import type Database from 'better-sqlite3';
import {
  createGetRulesController,
  createPreviewRulesController,
  createPutRulesController,
} from '../controllers/rulesController.js';

export function createRulesRoutes(database: Database.Database): Router {
  const router = Router();
  router.get('/', createGetRulesController(database));
  router.put('/', createPutRulesController(database));
  router.post('/preview', createPreviewRulesController(database));
  return router;
}
