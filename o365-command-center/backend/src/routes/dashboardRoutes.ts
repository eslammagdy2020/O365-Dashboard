import { Router } from 'express';
import type Database from 'better-sqlite3';
import { createDashboardSummaryController } from '../controllers/dashboardController.js';

export function createDashboardRoutes(database: Database.Database): Router {
  const router = Router();
  router.get('/summary', createDashboardSummaryController(database));
  return router;
}
