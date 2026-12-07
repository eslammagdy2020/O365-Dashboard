import type { Request, Response } from 'express';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  getAnalytics,
  AnalyticsRangeError,
  type AnalyticsRange,
} from '../services/analyticsService.js';

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
const rangeSchema = z.object({ from: dateSchema.optional(), to: dateSchema.optional() }).strict();
export type AnalyticsChart =
  'volume' | 'senders' | 'response-time' | 'categories' | 'priority-trend' | 'groups';

export function createAnalyticsController(
  database: Database.Database,
  chart: AnalyticsChart,
  now?: Date,
) {
  return (request: Request, response: Response): void => {
    const range = rangeSchema.safeParse(request.query);
    if (!range.success) {
      response
        .status(400)
        .json({ error: { code: 'validation_error', message: 'Invalid analytics date range' } });
      return;
    }
    try {
      response.json(getAnalytics(database, chart, range.data as AnalyticsRange, now));
    } catch (error) {
      if (!(error instanceof AnalyticsRangeError)) throw error;
      response
        .status(400)
        .json({ error: { code: 'validation_error', message: 'Invalid analytics date range' } });
    }
  };
}
