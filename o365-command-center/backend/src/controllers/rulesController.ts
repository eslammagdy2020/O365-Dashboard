import type { Request, Response } from 'express';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import { evaluateRules, rulesSchema } from '../services/rulesEngine.js';
import {
  getVipContext,
  loadRules,
  recomputeAllRuleEffects,
  saveRules,
} from '../services/categoryService.js';

const previewSchema = z
  .object({
    rules: rulesSchema,
    sampleLimit: z.number().int().min(1).max(50).default(10),
  })
  .strict();

export function createGetRulesController(database: Database.Database) {
  return (_request: Request, response: Response): void => {
    response.json({ data: loadRules(database) });
  };
}

export function createPutRulesController(database: Database.Database) {
  return (request: Request, response: Response): void => {
    const parsed = rulesSchema.safeParse(request.body);
    if (!parsed.success) {
      response
        .status(400)
        .json({ error: { code: 'validation_error', message: 'Rules are invalid' } });
      return;
    }
    try {
      const rules = database.transaction(() => {
        const savedRules = saveRules(database, parsed.data);
        recomputeAllRuleEffects(database);
        return savedRules;
      })();
      response.json({ data: rules });
    } catch {
      response
        .status(400)
        .json({ error: { code: 'validation_error', message: 'Rules could not be saved' } });
    }
  };
}

export function createPreviewRulesController(database: Database.Database) {
  return (request: Request, response: Response): void => {
    const parsed = previewSchema.safeParse(request.body);
    if (!parsed.success) {
      response
        .status(400)
        .json({ error: { code: 'validation_error', message: 'Preview values are invalid' } });
      return;
    }
    try {
      const { vipEntries, vipGroups } = getVipContext(database);
      const rows = database
        .prepare(
          `SELECT id, from_address, subject, body_preview, is_read, received_at, has_attachments,
                importance, folder_id, to_json, base_score
         FROM messages ORDER BY received_at DESC, id ASC`,
        )
        .all() as Array<Record<string, unknown> & { id: string; base_score: number | null }>;
      const counts: Record<string, number> = {};
      const sample: Array<{ messageId: string; matchedRuleIds: number[]; categories: string[] }> =
        [];
      const matchCounts = new Map<number, number>();
      for (const row of rows) {
        const result = evaluateRules(row, row.base_score ?? 0, parsed.data.rules, {
          vipEntries,
          vipGroups,
        });
        for (const ruleId of result.matchedRuleIds) {
          matchCounts.set(ruleId, (matchCounts.get(ruleId) ?? 0) + 1);
        }
        if (result.matchedRuleIds.length && sample.length < parsed.data.sampleLimit) {
          sample.push({
            messageId: row.id,
            matchedRuleIds: result.matchedRuleIds,
            categories: result.categories,
          });
        }
      }
      for (const rule of parsed.data.rules) counts[String(rule.id)] = matchCounts.get(rule.id) ?? 0;
      response.json({ data: { matchCounts: counts, sample } });
    } catch {
      response
        .status(500)
        .json({ error: { code: 'internal_error', message: 'Unable to preview rules' } });
    }
  };
}
