import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { z } from 'zod';
import type { Request, Response } from 'express';
import type Database from 'better-sqlite3';
import { resolveDataPaths } from '../config/paths.js';
import { openDatabase } from '../db/db.js';
import { rescoreAllMessages } from '../db/repositories/scoringRepository.js';
import { readSyncSettings } from '../sync/scheduler.js';
import type { DataPaths } from '../config/paths.js';
import { DEFAULT_RULES, singleRuleSchema } from '../services/rulesEngine.js';
import { DEFAULT_SCORING_KEYWORDS, DEFAULT_SCORING_WEIGHTS } from '../services/priorityService.js';
import { ensureSeedRules } from '../services/categoryService.js';

const vipSchema = z
  .object({
    pattern: z
      .string()
      .trim()
      .min(1)
      .max(320)
      .superRefine((pattern, context) => {
        const domain = pattern.startsWith('*.') ? pattern.slice(2) : pattern;
        if (
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(pattern) &&
          !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain)
        ) {
          context.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid VIP pattern' });
        }
      }),
    kind: z.enum(['address', 'domain']),
    label: z.string().max(200).nullable(),
    groupName: z.string().max(100).nullable(),
  })
  .strict()
  .superRefine((entry, context) => {
    const address = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const domainPattern = entry.pattern.startsWith('*.') ? entry.pattern.slice(2) : entry.pattern;
    const domain = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
    if (
      (entry.kind === 'address' && !address.test(entry.pattern)) ||
      (entry.kind === 'domain' && !domain.test(domainPattern))
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['pattern'],
        message: 'Pattern must match its kind',
      });
    }
  });

const dismissalSchema = z
  .object({
    conversationId: z.string().min(1).max(500),
    dismissedAt: z.string().datetime().nullable(),
    lastMessageId: z.string().min(1).max(500).nullable(),
  })
  .strict();

const syncSettingsSchema = z
  .object({
    syncWindowDays: z
      .union([z.literal(0), z.literal(30), z.literal(90), z.literal(365)])
      .optional(),
    syncIntervalSeconds: z.number().int().min(30).max(3600).optional(),
    folders: z
      .array(z.enum(['inbox', 'sentitems', 'archive', 'deleteditems']))
      .min(1)
      .optional(),
  })
  .strict();

const scoringSettingsSchema = z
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

const portableSettingsSchema = z
  .object({
    sync: syncSettingsSchema.optional(),
    timezone: z
      .string()
      .min(1)
      .max(100)
      .refine(validTimezone, 'Timezone must be a valid IANA timezone')
      .optional(),
    businessHours: z
      .object({
        start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      })
      .strict()
      .optional(),
    scoring: scoringSettingsSchema.optional(),
  })
  .strict();

const portableRuleSchema = singleRuleSchema
  .extend({ position: z.number().int().positive() })
  .strict();
const portableDataSchema = z
  .object({
    vips: z.array(vipSchema),
    rules: z.array(portableRuleSchema).max(500),
    dismissals: z.array(dismissalSchema),
    settings: portableSettingsSchema,
  })
  .strict();

const exportSchema = z
  .object({
    version: z.literal(1),
    exportedAt: z.string().datetime(),
    data: portableDataSchema,
  })
  .strict()
  .superRefine((payload, context) => {
    const patterns = new Set<string>();
    for (const [index, vip] of payload.data.vips.entries()) {
      const key = vip.pattern.toLowerCase();
      if (patterns.has(key))
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['data', 'vips', index, 'pattern'],
          message: 'Duplicate VIP pattern',
        });
      patterns.add(key);
    }
    const ids = new Set<number>();
    const positions = new Set<number>();
    const names = new Set<string>();
    for (const [index, rule] of payload.data.rules.entries()) {
      if (ids.has(rule.id) || positions.has(rule.position) || names.has(rule.name))
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['data', 'rules', index],
          message: 'Duplicate rule id or position',
        });
      ids.add(rule.id);
      positions.add(rule.position);
      names.add(rule.name);
    }
    const conversations = new Set<string>();
    for (const [index, dismissal] of payload.data.dismissals.entries()) {
      if (conversations.has(dismissal.conversationId))
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['data', 'dismissals', index],
          message: 'Duplicate conversation dismissal',
        });
      conversations.add(dismissal.conversationId);
    }
  });

type ImportPayload = z.infer<typeof exportSchema>;
type PurgePaths = DataPaths;

function readJson(database: Database.Database, key: string): unknown {
  const row = database.prepare('SELECT value_json FROM settings WHERE key = ?').get(key) as
    { value_json: string } | undefined;
  if (!row) return undefined;
  try {
    return JSON.parse(row.value_json) as unknown;
  } catch {
    return undefined;
  }
}

function validTimezone(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function exportData(database: Database.Database) {
  ensureSeedRules(database);
  const vips = database
    .prepare('SELECT pattern, kind, label, group_name FROM vip ORDER BY pattern')
    .all()
    .map((row) => {
      const value = row as {
        pattern: string;
        kind: string;
        label: string | null;
        group_name: string | null;
      };
      return {
        pattern: value.pattern,
        kind: value.kind,
        label: value.label,
        groupName: value.group_name,
      };
    });
  const rules = database
    .prepare(
      'SELECT id, name, position, enabled, conditions_json, actions_json FROM rules ORDER BY position, id',
    )
    .all()
    .map((row) => {
      const value = row as {
        id: number;
        name: string | null;
        position: number | null;
        enabled: number | null;
        conditions_json: string | null;
        actions_json: string | null;
      };
      return {
        id: value.id,
        name: value.name ?? '',
        position: value.position ?? 1,
        enabled: value.enabled === 1,
        conditions: JSON.parse(value.conditions_json ?? '[]') as unknown,
        actions: JSON.parse(value.actions_json ?? '[]') as unknown,
      };
    });
  const dismissals = database
    .prepare(
      'SELECT conversation_id, dismissed_at, last_message_id FROM conversation_state WHERE dismissed_waiting = 1 ORDER BY conversation_id',
    )
    .all()
    .map((row) => {
      const value = row as {
        conversation_id: string;
        dismissed_at: string | null;
        last_message_id: string | null;
      };
      return {
        conversationId: value.conversation_id,
        dismissedAt: value.dismissed_at,
        lastMessageId: value.last_message_id,
      };
    });
  const storedScoring = readJson(database, 'scoring');
  const scoringRoot =
    typeof storedScoring === 'object' && storedScoring !== null
      ? (storedScoring as Record<string, unknown>)
      : {};
  const scoring =
    typeof scoringRoot.scoring === 'object' && scoringRoot.scoring !== null
      ? scoringRoot.scoring
      : storedScoring;
  const scoringObject =
    typeof scoring === 'object' && scoring !== null ? (scoring as Record<string, unknown>) : {};
  const weights =
    typeof scoringObject.weights === 'object' && scoringObject.weights !== null
      ? (scoringObject.weights as Record<string, unknown>)
      : {};
  const keywords =
    typeof scoringObject.keywords === 'object' && scoringObject.keywords !== null
      ? (scoringObject.keywords as Record<string, unknown>)
      : {};
  const sync = readSyncSettings(database);
  const hours = readJson(database, 'businessHours');
  const portable = {
    sync,
    timezone: validTimezone(readJson(database, 'timezone'))
      ? readJson(database, 'timezone')
      : 'Africa/Cairo',
    businessHours:
      typeof hours === 'object' && hours !== null ? hours : { start: '09:00', end: '17:00' },
    scoring: {
      weights: { ...DEFAULT_SCORING_WEIGHTS, ...weights },
      keywords: { ...DEFAULT_SCORING_KEYWORDS, ...keywords },
    },
  };
  return portableDataSchema.parse({ vips, rules, dismissals, settings: portable });
}

export function createExportController(getDatabase: () => Database.Database) {
  return (_request: Request, response: Response): void => {
    try {
      response.json({
        version: 1,
        exportedAt: new Date().toISOString(),
        data: exportData(getDatabase()),
      });
    } catch {
      response
        .status(500)
        .json({ error: { code: 'internal_error', message: 'Unable to export local data' } });
    }
  };
}

function saveJson(database: Database.Database, key: string, value: unknown): void {
  database
    .prepare(
      'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
    )
    .run(key, JSON.stringify(value));
}

function applyImport(database: Database.Database, payload: ImportPayload): void {
  const transaction = database.transaction(() => {
    const updateVip = database.prepare(
      'UPDATE vip SET kind = ?, label = ?, group_name = ? WHERE lower(pattern) = lower(?)',
    );
    const insertVip = database.prepare(
      'INSERT INTO vip (pattern, kind, label, group_name) VALUES (?, ?, ?, ?)',
    );
    for (const vip of payload.data.vips) {
      const existing = database
        .prepare('SELECT pattern FROM vip WHERE lower(pattern) = lower(?)')
        .get(vip.pattern);
      if (existing) {
        updateVip.run(vip.kind, vip.label, vip.groupName, vip.pattern);
      } else {
        insertVip.run(vip.pattern, vip.kind, vip.label, vip.groupName);
      }
    }

    database.prepare('DELETE FROM rules').run();
    const insertRule = database.prepare(
      'INSERT INTO rules (id, name, position, enabled, conditions_json, actions_json) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const rule of payload.data.rules)
      insertRule.run(
        rule.id,
        rule.name,
        rule.position,
        rule.enabled ? 1 : 0,
        JSON.stringify(rule.conditions),
        JSON.stringify(rule.actions),
      );
    database.prepare('DELETE FROM settings WHERE key = ?').run('p2_seed_rules_initialized');
    const insertSeedRule = database.prepare(
      'INSERT INTO rules (name, position, enabled, conditions_json, actions_json) VALUES (?, ?, 1, ?, ?)',
    );
    const incomingNames = new Set(payload.data.rules.map((rule) => rule.name));
    const nextPosition = Math.max(0, ...payload.data.rules.map((rule) => rule.position)) + 1;
    DEFAULT_RULES.forEach((rule, index) => {
      if (incomingNames.has(rule.name)) return;
      insertSeedRule.run(
        rule.name,
        nextPosition + index,
        JSON.stringify(rule.conditions),
        JSON.stringify(rule.actions),
      );
    });
    saveJson(database, 'p2_seed_rules_initialized', true);

    const upsertDismissal =
      database.prepare(`INSERT INTO conversation_state (conversation_id, dismissed_waiting, dismissed_at, last_message_id)
      VALUES (?, 1, ?, ?) ON CONFLICT(conversation_id) DO UPDATE SET dismissed_waiting = 1, dismissed_at = excluded.dismissed_at, last_message_id = excluded.last_message_id`);
    for (const dismissal of payload.data.dismissals)
      upsertDismissal.run(dismissal.conversationId, dismissal.dismissedAt, dismissal.lastMessageId);

    const settings = payload.data.settings;
    if (settings.sync)
      saveJson(database, 'sync', { ...readSyncSettings(database), ...settings.sync });
    if (settings.timezone !== undefined) saveJson(database, 'timezone', settings.timezone);
    if (settings.businessHours !== undefined)
      saveJson(database, 'businessHours', settings.businessHours);
    if (settings.scoring !== undefined) {
      const current = readJson(database, 'scoring');
      const currentRoot =
        typeof current === 'object' && current !== null ? (current as Record<string, unknown>) : {};
      const currentScoring =
        typeof currentRoot.scoring === 'object' && currentRoot.scoring !== null
          ? (currentRoot.scoring as Record<string, unknown>)
          : currentRoot;
      const incoming = settings.scoring;
      saveJson(database, 'scoring', {
        scoring: {
          ...currentScoring,
          weights: { ...objectValue(currentScoring.weights), ...incoming.weights },
          keywords: { ...objectValue(currentScoring.keywords), ...incoming.keywords },
        },
      });
    }
    rescoreAllMessages(database);
  });
  transaction();
}

function objectValue(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function createImportController(
  getDatabase: () => Database.Database,
  isSyncRunning: () => boolean,
) {
  return (request: Request, response: Response): void => {
    const parsed = exportSchema.safeParse(request.body);
    if (!parsed.success) {
      response
        .status(400)
        .json({ error: { code: 'validation_error', message: 'Import file is invalid' } });
      return;
    }
    if (isSyncRunning()) {
      response
        .status(409)
        .json({ error: { code: 'conflict', message: 'Stop synchronization before importing' } });
      return;
    }
    try {
      applyImport(getDatabase(), parsed.data);
      response.json({ data: { imported: true } });
    } catch {
      response.status(500).json({
        error: { code: 'internal_error', message: 'Import failed; no changes were applied' },
      });
    }
  };
}

export type PurgeDependencies = {
  getDatabase: () => Database.Database;
  paths?: PurgePaths;
  beforeClose: (homeAccountId?: string) => Promise<void>;
  replaceRuntime: (database: Database.Database) => void;
  removeAccount?: (homeAccountId: string) => Promise<void>;
};

async function removePurgeTarget(target: string, warnings: string[]): Promise<void> {
  try {
    await rm(target, { recursive: true, force: true });
  } catch {
    // The existence check below reports failure without exposing filesystem errors.
  }
  if (existsSync(target)) warnings.push(`Could not remove local file: ${target}`);
}

export function createPurgeController(dependencies: PurgeDependencies) {
  let running = false;
  return async (request: Request, response: Response): Promise<void> => {
    if (running) {
      response
        .status(409)
        .json({ error: { code: 'conflict', message: 'Purge is already running' } });
      return;
    }
    if (request.body?.confirmed !== true) {
      response.status(400).json({
        error: { code: 'validation_error', message: 'Explicit confirmation is required' },
      });
      return;
    }
    running = true;
    const warnings: string[] = [];
    const paths = dependencies.paths ?? resolveDataPaths();
    let databaseClosed = false;
    try {
      await dependencies.beforeClose(request.session?.homeAccountId);
      if (request.session?.homeAccountId && dependencies.removeAccount) {
        try {
          await dependencies.removeAccount(request.session.homeAccountId);
        } catch {
          // Removing the protected cache file below is the fallback if MSAL persistence fails.
        }
      }
      await removePurgeTarget(paths.tokenCache, warnings);
      if (warnings.length) throw new Error('Purge could not remove the token cache');
      const database = dependencies.getDatabase();
      if (request.session) {
        await new Promise<void>((resolve, reject) => {
          request.session.destroy((error) => (error ? reject(error) : resolve()));
        });
      }
      database.prepare('DELETE FROM sessions').run();
      database.close();
      databaseClosed = true;
      const targets = [
        paths.database,
        `${paths.database}-wal`,
        `${paths.database}-shm`,
        paths.logs,
      ];
      for (const target of targets) {
        await removePurgeTarget(target, warnings);
      }
      if (warnings.length) throw new Error('Purge could not remove all local data');
      const freshDatabase = openDatabase(paths);
      dependencies.replaceRuntime(freshDatabase);
      response.clearCookie('occ.sid');
      response.json({ data: { purged: true, authenticated: false, warnings } });
    } catch {
      warnings.push('Purge was interrupted; sign in again and retry local cleanup');
      if (databaseClosed) {
        try {
          const database = openDatabase(paths);
          dependencies.replaceRuntime(database);
        } catch {
          warnings.push('The local database could not be reopened automatically');
        }
      }
      if (databaseClosed) response.clearCookie('occ.sid');
      response
        .status(500)
        .json({ error: { code: 'internal_error', message: 'Purge did not complete', warnings } });
    } finally {
      running = false;
    }
  };
}
