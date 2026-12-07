import { Router } from 'express';
import type Database from 'better-sqlite3';
import {
  createDeleteVipController,
  createGetVipController,
  createPostVipController,
  createPutVipController,
} from '../controllers/vipController.js';

export function createVipRoutes(database: Database.Database): Router {
  const router = Router();
  router.get('/', createGetVipController(database));
  router.post('/', createPostVipController(database));
  router.put('/:pattern', createPutVipController(database));
  router.delete('/:pattern', createDeleteVipController(database));
  return router;
}
