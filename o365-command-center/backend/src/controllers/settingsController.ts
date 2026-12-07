import type { Request, Response } from 'express';
import { z } from 'zod';
import type Database from 'better-sqlite3';
import type { WellKnownFolderName } from '../graph/types.js';
import { readSyncSettings } from '../sync/scheduler.js';
import type { SyncScheduler } from '../sync/scheduler.js';
import { rescoreAllMessages } from '../db/repositories/scoringRepository.js';
import {
  DEFAULT_SCORING_KEYWORDS,
  DEFAULT_SCORING_WEIGHTS,
  type ScoringKeywords,
  type ScoringWeights,
} from '../services/priorityService.js';

const settingsSchema = z
  .object({
    syncWindowDays: z
      .union([z.literal(0), z.literal(30), z.literal(90), z.literal(365)])
      .optional(),
    syncIntervalSeconds: z.number().int().min(30).max(3600).optional(),
    folders: z
      .array(z.enum(['inbox', 'sentitems', 'archive', 'deleteditems']))
      .min(1)
      .optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(isIanaTimezone, 'Timezone must be a valid IANA timezone')
      .optional(),
    businessHours: z
      .object({
        start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      })
      .strict()
      .optional(),
  })
  .strict();

const scoringSchema = z
  .object({
    weights: z
      .object({
        importanceHigh: z.number().int().optional(),
        importanceLow: z.number().int().optional(),
        unread: z.number().int().optional(),
        attachments: z.number().int().optional(),
        vip: z.number().int().optional(),
        urgencySubject: z.number().int().optional(),
        urgencyPreview: z.number().int().optional(),
        approvalSubject: z.number().int().optional(),
        approvalPreview: z.number().int().optional(),
        flagged: z.number().int().optional(),
        unreadOver48Hours: z.number().int().optional(),
        directlyToMe: z.number().int().optional(),
        onlyCc: z.number().int().optional(),
        inferenceOther: z.number().int().optional(),
      })
      .strict(),
    keywords: z
      .object({
        urgency: z.array(z.string().trim().min(1).max(100)).optional(),
        approval: z.array(z.string().trim().min(1).max(100)).optional(),
      })
      .strict(),
  })
  .strict();

function isIanaTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function readStoredJson(database: Database.Database, key: string): unknown {
  const row = database.prepare('SELECT value_json FROM settings WHERE key = ?').get(key) as
    { value_json: string } | undefined;
  if (!row) return undefined;
  try {
    return JSON.parse(row.value_json) as unknown;
  } catch {
    return undefined;
  }
}

function saveJson(database: Database.Database, key: string, value: unknown): void {
  database
    .prepare(
      `INSERT INTO settings (key, value_json) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
    )
    .run(key, JSON.stringify(value));
}

export function createGetSettingsController(database: Database.Database) {
  return (_request: Request, response: Response): void => {
    const sync = readSyncSettings(database);
    const hours = readStoredJson(database, 'businessHours');
    const storedScoring = readStoredJson(database, 'scoring');
    const storedScoringValue =
      typeof storedScoring === 'object' && storedScoring !== null
        ? (storedScoring as Record<string, unknown>)
        : {};
    const scoringValue =
      typeof storedScoringValue.scoring === 'object' && storedScoringValue.scoring !== null
        ? (storedScoringValue.scoring as Record<string, unknown>)
        : storedScoringValue;
    response.json({
      data: {
        ...sync,
        timezone: readStoredJson(database, 'timezone') ?? 'Africa/Cairo',
        businessHours:
          typeof hours === 'object' && hours !== null ? hours : { start: '09:00', end: '17:00' },
        scoring: {
          weights: {
            ...DEFAULT_SCORING_WEIGHTS,
            ...(scoringValue.weights as Partial<ScoringWeights> | undefined),
          },
          keywords: {
            ...DEFAULT_SCORING_KEYWORDS,
            ...(scoringValue.keywords as Partial<ScoringKeywords> | undefined),
          },
        },
      },
    });
  };
}

export function createGetScoringController(database: Database.Database) {
  return (_request: Request, response: Response): void => {
    const stored = readStoredJson(database, 'scoring');
    const storedValue =
      typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};
    const value =
      typeof storedValue.scoring === 'object' && storedValue.scoring !== null
        ? (storedValue.scoring as Record<string, unknown>)
        : storedValue;
    response.json({
      data: {
        weights: {
          ...DEFAULT_SCORING_WEIGHTS,
          ...(value.weights as Partial<ScoringWeights> | undefined),
        },
        keywords: {
          ...DEFAULT_SCORING_KEYWORDS,
          ...(value.keywords as Partial<ScoringKeywords> | undefined),
        },
      },
    });
  };
}

export function createPutScoringController(database: Database.Database) {
  return (request: Request, response: Response): void => {
    const parsed = scoringSchema.safeParse(request.body);
    if (!parsed.success) {
      response
        .status(400)
        .json({ error: { code: 'validation_error', message: 'Scoring values are invalid' } });
      return;
    }
    database.transaction(() => {
      saveJson(database, 'scoring', { scoring: parsed.data });
      rescoreAllMessages(database);
    })();
    response.json({ data: parsed.data });
  };
}

export function createRestoreScoringController(database: Database.Database) {
  return (_request: Request, response: Response): void => {
    database.transaction(() => {
      database.prepare('DELETE FROM settings WHERE key = ?').run('scoring');
      rescoreAllMessages(database);
    })();
    response.json({
      data: { weights: DEFAULT_SCORING_WEIGHTS, keywords: DEFAULT_SCORING_KEYWORDS },
    });
  };
}

export function createPutSettingsController(
  database: Database.Database,
  scheduler?: SyncScheduler,
) {
  return (request: Request, response: Response): void => {
    const parsed = settingsSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({
        error: { code: 'validation_error', message: 'Settings values are invalid' },
      });
      return;
    }

    const existing = readSyncSettings(database);
    const updated = {
      syncWindowDays: parsed.data.syncWindowDays ?? existing.syncWindowDays,
      syncIntervalSeconds: parsed.data.syncIntervalSeconds ?? existing.syncIntervalSeconds,
      folders: (parsed.data.folders ?? existing.folders) as WellKnownFolderName[],
    };
    saveJson(database, 'sync', updated);
    if (parsed.data.timezone !== undefined) saveJson(database, 'timezone', parsed.data.timezone);
    if (parsed.data.businessHours !== undefined)
      saveJson(database, 'businessHours', parsed.data.businessHours);

    const raisedWindow =
      (updated.syncWindowDays === 0 && existing.syncWindowDays !== 0) ||
      (updated.syncWindowDays > existing.syncWindowDays && existing.syncWindowDays !== 0);
    const loweredWindow =
      (existing.syncWindowDays === 0 && updated.syncWindowDays !== 0) ||
      (updated.syncWindowDays < existing.syncWindowDays && updated.syncWindowDays !== 0);
    if (loweredWindow) {
      database
        .prepare('DELETE FROM messages WHERE effective_at < ?')
        .run(new Date(Date.now() - updated.syncWindowDays * 24 * 60 * 60 * 1_000).toISOString());
      database.prepare('UPDATE sync_state SET window_days = ?').run(updated.syncWindowDays);
    }
    if (raisedWindow) {
      database
        .prepare(
          `UPDATE sync_state SET delta_link = NULL, resume_link = NULL, window_days = ?,
         status = 'resyncing', error = NULL`,
        )
        .run(updated.syncWindowDays);
    }
    scheduler?.settingsChanged(raisedWindow);
    const timezone = parsed.data.timezone ?? readStoredJson(database, 'timezone') ?? 'Africa/Cairo';
    const businessHours = parsed.data.businessHours ??
      readStoredJson(database, 'businessHours') ?? { start: '09:00', end: '17:00' };
    response.json({ data: { ...updated, timezone, businessHours } });
  };
}
