import type { Request, Response } from 'express';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import { getDashboardSummary } from '../services/dashboardService.js';

const querySchema = z.object({ tz: z.unknown().optional() });

function readCachedUserAddresses(database: Database.Database): string[] {
  const rows = database
    .prepare(
      'SELECT DISTINCT from_address FROM messages WHERE is_from_me = 1 AND from_address IS NOT NULL',
    )
    .all() as Array<{ from_address: string }>;
  return rows.map(({ from_address }) => from_address.trim().toLowerCase()).filter(Boolean);
}

export function createDashboardSummaryController(database: Database.Database) {
  return async (request: Request, response: Response): Promise<void> => {
    const query = querySchema.safeParse(request.query);
    if (!query.success) {
      response.status(400).json({
        error: { code: 'validation_error', message: 'Invalid dashboard parameters' },
      });
      return;
    }
    try {
      response.json(
        await getDashboardSummary(database, {
          timezone: query.data.tz,
          userAddresses: readCachedUserAddresses(database),
        }),
      );
    } catch {
      response.status(500).json({
        error: { code: 'internal_error', message: 'Unable to load the dashboard summary' },
      });
    }
  };
}
