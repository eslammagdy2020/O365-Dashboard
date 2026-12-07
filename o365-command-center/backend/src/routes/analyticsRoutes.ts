import { Router } from 'express';
import type Database from 'better-sqlite3';
import {
  createAnalyticsController,
  type AnalyticsChart,
} from '../controllers/analyticsController.js';

const charts: AnalyticsChart[] = [
  'volume',
  'senders',
  'response-time',
  'categories',
  'priority-trend',
  'groups',
];

export function createAnalyticsRoutes(database: Database.Database, now?: Date): Router {
  const router = Router();
  for (const chart of charts)
    router.get(`/${chart}`, createAnalyticsController(database, chart, now));
  return router;
}
