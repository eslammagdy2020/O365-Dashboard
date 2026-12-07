import type { Request, Response } from 'express';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import { rescoreAllMessages } from '../db/repositories/scoringRepository.js';

const vipSchema = z
  .object({
    pattern: z
      .string()
      .trim()
      .min(1)
      .max(320)
      .superRefine((pattern, context) => {
        const domain = pattern.startsWith('*.') ? pattern.slice(2) : pattern;
        const validAddress = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(pattern);
        const validDomain =
          /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain);
        if (!validAddress && !validDomain) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Enter an email address, exact domain, or *.domain pattern',
          });
        }
      }),
    kind: z.enum(['address', 'domain']),
    label: z.string().trim().max(200).optional(),
    group_name: z.string().trim().max(100).optional(),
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
        message: 'Pattern must match its selected kind',
      });
    }
  });

type VipRow = {
  pattern: string;
  kind: 'address' | 'domain';
  label: string | null;
  group_name: string | null;
};

function list(database: Database.Database): VipRow[] {
  return database
    .prepare('SELECT pattern, kind, label, group_name FROM vip ORDER BY pattern')
    .all() as VipRow[];
}

function validationError(response: Response): void {
  response
    .status(400)
    .json({ error: { code: 'validation_error', message: 'VIP entry is invalid' } });
}

function isUniquePatternConflict(error: unknown): boolean {
  return error instanceof Error && error.message.includes('VIP pattern already exists');
}

function assertPatternAvailable(
  database: Database.Database,
  pattern: string,
  except?: string,
): void {
  const duplicate = database
    .prepare('SELECT 1 FROM vip WHERE lower(pattern) = lower(?) AND pattern != ?')
    .get(pattern, except ?? '') as { 1: number } | undefined;
  if (duplicate) throw new Error('VIP pattern already exists');
}

export function createGetVipController(database: Database.Database) {
  return (_request: Request, response: Response): void => {
    response.json({ data: list(database) });
  };
}

export function createPostVipController(database: Database.Database) {
  return (request: Request, response: Response): void => {
    const parsed = vipSchema.safeParse(request.body);
    if (!parsed.success) {
      validationError(response);
      return;
    }
    try {
      database.transaction(() => {
        assertPatternAvailable(database, parsed.data.pattern);
        database
          .prepare('INSERT INTO vip (pattern, kind, label, group_name) VALUES (?, ?, ?, ?)')
          .run(
            parsed.data.pattern,
            parsed.data.kind,
            parsed.data.label ?? null,
            parsed.data.group_name ?? null,
          );
        rescoreAllMessages(database);
      })();
      response.status(201).json({ data: list(database) });
    } catch (error) {
      if (isUniquePatternConflict(error)) {
        response
          .status(409)
          .json({ error: { code: 'conflict', message: 'That VIP pattern already exists' } });
        return;
      }
      response
        .status(500)
        .json({ error: { code: 'internal_error', message: 'Unable to save VIP entry' } });
    }
  };
}

export function createPutVipController(database: Database.Database) {
  return (request: Request, response: Response): void => {
    const currentPattern = request.params.pattern;
    if (typeof currentPattern !== 'string') {
      response
        .status(404)
        .json({ error: { code: 'not_found', message: 'VIP entry was not found' } });
      return;
    }
    const parsed = vipSchema.safeParse(request.body);
    if (!parsed.success) {
      validationError(response);
      return;
    }
    try {
      const found = database.prepare('SELECT 1 FROM vip WHERE pattern = ?').get(currentPattern);
      if (!found) {
        response
          .status(404)
          .json({ error: { code: 'not_found', message: 'VIP entry was not found' } });
        return;
      }
      database.transaction(() => {
        assertPatternAvailable(database, parsed.data.pattern, currentPattern);
        database
          .prepare(
            'UPDATE vip SET pattern = ?, kind = ?, label = ?, group_name = ? WHERE pattern = ?',
          )
          .run(
            parsed.data.pattern,
            parsed.data.kind,
            parsed.data.label ?? null,
            parsed.data.group_name ?? null,
            currentPattern,
          );
        rescoreAllMessages(database);
      })();
      response.json({ data: list(database) });
    } catch (error) {
      if (isUniquePatternConflict(error)) {
        response
          .status(409)
          .json({ error: { code: 'conflict', message: 'That VIP pattern already exists' } });
        return;
      }
      response
        .status(500)
        .json({ error: { code: 'internal_error', message: 'Unable to update VIP entry' } });
    }
  };
}

export function createDeleteVipController(database: Database.Database) {
  return (request: Request, response: Response): void => {
    const currentPattern = request.params.pattern;
    if (typeof currentPattern !== 'string') {
      response
        .status(404)
        .json({ error: { code: 'not_found', message: 'VIP entry was not found' } });
      return;
    }
    try {
      const found = database.prepare('SELECT 1 FROM vip WHERE pattern = ?').get(currentPattern);
      if (!found) {
        response
          .status(404)
          .json({ error: { code: 'not_found', message: 'VIP entry was not found' } });
        return;
      }
      database.transaction(() => {
        database.prepare('DELETE FROM vip WHERE pattern = ?').run(currentPattern);
        rescoreAllMessages(database);
      })();
      response.json({ data: list(database) });
    } catch {
      response
        .status(500)
        .json({ error: { code: 'internal_error', message: 'Unable to delete VIP entry' } });
    }
  };
}
