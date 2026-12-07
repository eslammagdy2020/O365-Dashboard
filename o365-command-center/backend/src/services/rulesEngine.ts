import { z } from 'zod';
import { matchesAnyKeyword } from './keywordMatcher.js';
import {
  DEFAULT_SCORING_KEYWORDS,
  type ScoreBreakdownEntry,
  type VipEntry,
} from './priorityService.js';

export const MANAGED_CATEGORIES = [
  'Action Required',
  'Waiting For Response',
  'Urgent',
  'Finance',
  'HR',
  'IT',
  'Management',
  'Customer',
  'Vendor',
  'Personal',
  'Archive',
] as const;

const categorySchema = z.enum(MANAGED_CATEGORIES);
const conditionSchema = z.discriminatedUnion('type', [
  z
    .object({ type: z.literal('senderIsVip'), group: z.string().trim().min(1).max(100).optional() })
    .strict(),
  z
    .object({
      type: z.literal('senderMatches'),
      kind: z.enum(['address', 'domain']),
      value: z.string().trim().min(1).max(320),
    })
    .strict(),
  z
    .object({
      type: z.literal('textContains'),
      keywords: z.array(z.string().trim().min(1).max(100)).min(1).max(50),
    })
    .strict(),
  z
    .object({
      type: z.literal('unreadOlderThanHours'),
      hours: z
        .number()
        .finite()
        .positive()
        .max(24 * 365),
    })
    .strict(),
  z.object({ type: z.literal('hasAttachments'), value: z.boolean() }).strict(),
  z.object({ type: z.literal('importance'), value: z.enum(['low', 'normal', 'high']) }).strict(),
  z.object({ type: z.literal('folder'), value: z.string().trim().min(1).max(500) }).strict(),
  z.object({ type: z.literal('toMeDirectly'), value: z.boolean() }).strict(),
]);

const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('addCategory'), category: categorySchema }).strict(),
  z.object({ type: z.literal('setMinScore'), score: z.number().int().min(0).max(100) }).strict(),
  z.object({ type: z.literal('addScoreBonus'), points: z.number().int().min(0).max(100) }).strict(),
]);

export const ruleSchema = z
  .object({
    id: z.number().int(),
    name: z.string().trim().min(1).max(200),
    enabled: z.boolean().default(true),
    conditions: z.array(conditionSchema).min(1).max(20),
    actions: z.array(actionSchema).min(1).max(20),
  })
  .strict();

export const rulesSchema = z
  .array(ruleSchema)
  .max(500)
  .superRefine((rules, context) => {
    const ids = new Set<number>();
    const names = new Set<string>();
    rules.forEach((rule, index) => {
      if (ids.has(rule.id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index, 'id'],
          message: 'Rule IDs must be unique',
        });
      }
      if (names.has(rule.name)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index, 'name'],
          message: 'Rule names must be unique',
        });
      }
      ids.add(rule.id);
      names.add(rule.name);
    });
  });

export const singleRuleSchema = ruleSchema;

export type RuleCondition = z.infer<typeof conditionSchema>;
export type RuleAction = z.infer<typeof actionSchema>;
export type Rule = z.infer<typeof ruleSchema>;

export type RuleMessage = {
  [key: string]: unknown;
  id?: string;
  from_address?: unknown;
  subject?: unknown;
  body_preview?: unknown;
  is_read?: unknown;
  received_at?: unknown;
  has_attachments?: unknown;
  importance?: unknown;
  folder_id?: unknown;
  to_json?: unknown;
  toMeDirectly?: unknown;
};

export type RuleEvaluation = {
  matchedRuleIds: number[];
  categories: string[];
  score: number;
  breakdown: ScoreBreakdownEntry[];
};

export const DEFAULT_RULES: Rule[] = [
  {
    id: -1,
    name: 'VIP Manager category and score floor',
    enabled: true,
    conditions: [{ type: 'senderIsVip', group: 'Manager' }],
    actions: [
      { type: 'addCategory', category: 'Management' },
      { type: 'setMinScore', score: 60 },
    ],
  },
  {
    id: -2,
    name: 'Urgency keywords',
    enabled: true,
    conditions: [{ type: 'textContains', keywords: DEFAULT_SCORING_KEYWORDS.urgency }],
    actions: [{ type: 'addCategory', category: 'Urgent' }],
  },
  {
    id: -3,
    name: 'Unread over 48 hours',
    enabled: true,
    conditions: [{ type: 'unreadOlderThanHours', hours: 48 }],
    actions: [{ type: 'addCategory', category: 'Action Required' }],
  },
  {
    id: -4,
    name: 'Approval keywords',
    enabled: true,
    conditions: [{ type: 'textContains', keywords: DEFAULT_SCORING_KEYWORDS.approval }],
    actions: [{ type: 'addCategory', category: 'Action Required' }],
  },
];

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function isTrue(value: unknown): boolean {
  return value === true || value === 1 || value === '1';
}

function parseToMe(value: unknown, userAddresses: readonly string[]): boolean {
  if (typeof value === 'boolean') return value;
  let recipients: unknown = value;
  if (typeof recipients === 'string') {
    try {
      recipients = JSON.parse(recipients) as unknown;
    } catch {
      return false;
    }
  }
  if (!Array.isArray(recipients)) return false;
  const addresses = new Set(userAddresses.map((address) => address.toLowerCase()));
  return recipients.some((recipient: unknown) => {
    if (typeof recipient !== 'object' || recipient === null || Array.isArray(recipient))
      return false;
    const emailAddress = (recipient as { emailAddress?: unknown }).emailAddress;
    if (typeof emailAddress !== 'object' || emailAddress === null || Array.isArray(emailAddress))
      return false;
    const address = (emailAddress as { address?: unknown }).address;
    return typeof address === 'string' && addresses.has(address.trim().toLowerCase());
  });
}

function senderMatches(
  senderValue: unknown,
  kind: 'address' | 'domain',
  patternValue: string,
): boolean {
  const sender = stringValue(senderValue).trim().toLowerCase();
  const pattern = patternValue.trim().toLowerCase();
  const at = sender.lastIndexOf('@');
  if (!sender || at <= 0 || at === sender.length - 1) return false;
  if (kind === 'address') return sender === pattern;
  const senderDomain = sender.slice(at + 1);
  if (pattern.startsWith('*.')) return senderDomain.endsWith(`.${pattern.slice(2)}`);
  return senderDomain === pattern;
}

function matchesCondition(
  condition: RuleCondition,
  message: RuleMessage,
  vipEntries: readonly VipEntry[],
  vipGroups: ReadonlyMap<string, string>,
  userAddresses: readonly string[],
  now: number,
): boolean {
  switch (condition.type) {
    case 'senderIsVip':
      return vipEntries.some((entry) => {
        if (
          condition.group &&
          vipGroups.get((entry.address ?? entry.pattern ?? '').toLowerCase()) !== condition.group
        )
          return false;
        return senderMatches(
          message.from_address,
          entry.kind,
          entry.address ?? entry.pattern ?? '',
        );
      });
    case 'senderMatches':
      return senderMatches(message.from_address, condition.kind, condition.value);
    case 'textContains':
      return (
        matchesAnyKeyword(stringValue(message.subject), condition.keywords) ||
        matchesAnyKeyword(stringValue(message.body_preview), condition.keywords)
      );
    case 'unreadOlderThanHours': {
      if (!(message.is_read === 0 || message.is_read === false || message.is_read === '0'))
        return false;
      const receivedAt = Date.parse(stringValue(message.received_at));
      return Number.isFinite(receivedAt) && now - receivedAt > condition.hours * 60 * 60 * 1_000;
    }
    case 'hasAttachments':
      return isTrue(message.has_attachments) === condition.value;
    case 'importance':
      return stringValue(message.importance).toLowerCase() === condition.value;
    case 'folder':
      return stringValue(message.folder_id) === condition.value;
    case 'toMeDirectly':
      return parseToMe(message.toMeDirectly ?? message.to_json, userAddresses) === condition.value;
  }
}

export function evaluateRules(
  message: RuleMessage | null | undefined,
  baseScore: number,
  rules: readonly Rule[],
  options: {
    vipEntries?: readonly VipEntry[];
    vipGroups?: ReadonlyMap<string, string>;
    userAddresses?: readonly string[];
    now?: Date | number;
    baseBreakdown?: readonly ScoreBreakdownEntry[];
  } = {},
): RuleEvaluation {
  const source = message ?? {};
  const now = options.now instanceof Date ? options.now.getTime() : (options.now ?? Date.now());
  const matched = rules.filter(
    (rule) =>
      rule.enabled &&
      rule.conditions.every((condition) =>
        matchesCondition(
          condition,
          source,
          options.vipEntries ?? [],
          options.vipGroups ?? new Map(),
          options.userAddresses ?? [],
          now,
        ),
      ),
  );
  const categories = [
    ...new Set(
      matched.flatMap((rule) =>
        rule.actions.flatMap((action) => (action.type === 'addCategory' ? [action.category] : [])),
      ),
    ),
  ];
  const bonusEntries: ScoreBreakdownEntry[] = [];
  let bonuses = 0;
  let highestFloor: { score: number; ruleId: number } | undefined;
  for (const rule of matched) {
    for (const action of rule.actions) {
      if (action.type === 'addScoreBonus' && action.points > 0) {
        bonuses += action.points;
        bonusEntries.push({ factor: `rule:${rule.id}:addScoreBonus`, points: action.points });
      }
      if (action.type === 'setMinScore' && (!highestFloor || action.score > highestFloor.score)) {
        highestFloor = { score: action.score, ruleId: rule.id };
      }
    }
  }
  const safeBaseScore = Number.isFinite(baseScore) ? baseScore : 0;
  const beforeFloor = safeBaseScore + bonuses;
  const floorPoints = highestFloor ? Math.max(0, highestFloor.score - beforeFloor) : 0;
  const breakdown = [...(options.baseBreakdown ?? []), ...bonusEntries];
  if (highestFloor && floorPoints > 0) {
    breakdown.push({ factor: `rule:${highestFloor.ruleId}:setMinScore`, points: floorPoints });
  }
  const score = Math.min(100, Math.max(0, beforeFloor, highestFloor?.score ?? 0));
  return { matchedRuleIds: matched.map(({ id }) => id), categories, score, breakdown };
}
