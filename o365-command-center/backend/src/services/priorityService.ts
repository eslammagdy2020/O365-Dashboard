import { matchesAnyKeyword } from './keywordMatcher.js';

export type ScoringWeights = {
  importanceHigh: number;
  importanceLow: number;
  unread: number;
  attachments: number;
  vip: number;
  urgencySubject: number;
  urgencyPreview: number;
  approvalSubject: number;
  approvalPreview: number;
  flagged: number;
  unreadOver48Hours: number;
  directlyToMe: number;
  onlyCc: number;
  inferenceOther: number;
};

export type ScoringKeywords = {
  urgency: string[];
  approval: string[];
};

export type ScoringSettings = {
  weights: Partial<ScoringWeights>;
  keywords: Partial<ScoringKeywords>;
};

export type VipEntry = {
  address?: string;
  pattern?: string;
  kind: 'address' | 'domain';
};

export type CachedScoringRow = {
  folder_id?: unknown;
  subject?: unknown;
  from_address?: unknown;
  fromAddress?: unknown;
  body_preview?: unknown;
  preview?: unknown;
  to_json?: unknown;
  cc_json?: unknown;
  received_at?: unknown;
  is_read?: unknown;
  importance?: unknown;
  has_attachments?: unknown;
  flag_status?: unknown;
  flagStatus?: unknown;
  inference_class?: unknown;
  inferenceClass?: unknown;
  is_draft?: unknown;
  toMe?: unknown;
  ccMe?: unknown;
};

export type ScoreBreakdownEntry = { factor: string; points: number };

export type PriorityScore = {
  base_score: number;
  score: number;
  score_breakdown_json: string;
  tier: 'critical' | 'high' | 'medium' | 'low';
};

export type PriorityScoringOptions = {
  settings?: { scoring?: Partial<ScoringSettings> };
  scoring?: Partial<ScoringSettings>;
  vipEntries?: readonly VipEntry[];
  userAddresses?: readonly string[];
  now?: Date | number;
};

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  importanceHigh: 30,
  importanceLow: -10,
  unread: 10,
  attachments: 10,
  vip: 50,
  urgencySubject: 20,
  urgencyPreview: 10,
  approvalSubject: 25,
  approvalPreview: 12,
  flagged: 15,
  unreadOver48Hours: 15,
  directlyToMe: 10,
  onlyCc: -5,
  inferenceOther: -15,
};

export const DEFAULT_SCORING_KEYWORDS: ScoringKeywords = {
  urgency: ['urgent', 'asap', 'critical', 'escalation', 'immediate'],
  approval: ['approval', 'approve', 'review', 'signoff'],
};

const MAX_SCORE = 100;
const MIN_SCORE = 0;
const HOURS_48_MS = 48 * 60 * 60 * 1_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function truthyFlag(value: unknown): boolean {
  return value === true || value === 1 || value === '1';
}

function recipientList(value: unknown): unknown[] {
  let recipients: unknown = value;
  if (typeof recipients === 'string') {
    try {
      recipients = JSON.parse(recipients) as unknown;
    } catch {
      return [];
    }
  }
  return Array.isArray(recipients) ? recipients : [];
}

function parseRecipients(value: unknown): string[] {
  const recipients = recipientList(value);

  return recipients.flatMap((recipient) => {
    if (!isRecord(recipient)) return [];
    const emailAddress = recipient.emailAddress;
    if (!isRecord(emailAddress) || typeof emailAddress.address !== 'string') return [];
    const address = emailAddress.address.trim().toLowerCase();
    return address ? [address] : [];
  });
}

function matchesVip(fromAddress: string, entries: readonly VipEntry[]): boolean {
  const sender = fromAddress.trim().toLowerCase();
  if (!sender) return false;
  const senderDomain = sender.slice(sender.lastIndexOf('@') + 1);
  if (senderDomain === sender) return false;

  return entries.some((entry) => {
    const pattern = (entry.address ?? entry.pattern ?? '').trim().toLowerCase();
    if (!pattern) return false;
    if (entry.kind === 'address') return sender === pattern;
    if (entry.kind !== 'domain') return false;
    if (pattern.startsWith('*.')) {
      const domain = pattern.slice(2);
      return Boolean(domain) && senderDomain.endsWith(`.${domain}`);
    }
    return senderDomain === pattern;
  });
}

function effectiveSettings(options: PriorityScoringOptions) {
  const overrides = options.scoring ?? options.settings?.scoring ?? {};
  const weightOverrides = isRecord(overrides.weights) ? overrides.weights : {};
  const keywordOverrides = isRecord(overrides.keywords) ? overrides.keywords : {};
  const weights = { ...DEFAULT_SCORING_WEIGHTS };
  for (const key of Object.keys(weights) as Array<keyof ScoringWeights>) {
    const candidate = weightOverrides[key];
    if (
      typeof candidate === 'number' &&
      Number.isFinite(candidate) &&
      Number.isInteger(candidate)
    ) {
      weights[key] = candidate;
    }
  }

  const keywords = { ...DEFAULT_SCORING_KEYWORDS };
  for (const key of Object.keys(keywords) as Array<keyof ScoringKeywords>) {
    const candidate = keywordOverrides[key];
    if (Array.isArray(candidate)) {
      keywords[key] = candidate.filter((item): item is string => typeof item === 'string');
    }
  }
  return { weights, keywords };
}

function tierFor(score: number): PriorityScore['tier'] {
  if (score >= 80) return 'critical';
  if (score >= 60) return 'high';
  if (score >= 30) return 'medium';
  return 'low';
}

/** Recompute the raw §10.2 score from cached row data; this function never persists or increments scores. */
export function scorePriority(
  row: CachedScoringRow | null | undefined,
  options: PriorityScoringOptions = {},
): PriorityScore {
  const source = row ?? {};
  const { weights, keywords } = effectiveSettings(options);
  const toRecipients = parseRecipients(source.to_json);
  const ccRecipients = parseRecipients(source.cc_json);
  const toRecipientList = recipientList(source.to_json);
  const userAddresses = new Set(
    (options.userAddresses ?? []).map((address) => address.trim().toLowerCase()),
  );
  const toMe =
    typeof source.toMe === 'boolean'
      ? source.toMe
      : toRecipients.some((address) => userAddresses.has(address));
  const ccMe =
    typeof source.ccMe === 'boolean'
      ? source.ccMe
      : ccRecipients.some((address) => userAddresses.has(address));
  const subject = text(source.subject);
  const preview = text(source.body_preview ?? source.preview);
  const breakdown: ScoreBreakdownEntry[] = [];
  const add = (factor: string, points: number): void => {
    breakdown.push({ factor, points });
  };

  if (!truthyFlag(source.is_draft)) {
    const importance = text(source.importance).toLowerCase();
    if (importance === 'high') add('importance_high', weights.importanceHigh);
    if (importance === 'low') add('importance_low', weights.importanceLow);

    const unread = source.is_read === 0 || source.is_read === false || source.is_read === '0';
    if (unread) add('unread', weights.unread);
    if (truthyFlag(source.has_attachments)) add('attachments', weights.attachments);
    if (matchesVip(text(source.from_address ?? source.fromAddress), options.vipEntries ?? [])) {
      add('vip', weights.vip);
    }

    if (matchesAnyKeyword(subject, keywords.urgency)) {
      add('urgency_subject', weights.urgencySubject);
    } else if (matchesAnyKeyword(preview, keywords.urgency)) {
      add('urgency_preview', weights.urgencyPreview);
    }
    if (matchesAnyKeyword(subject, keywords.approval)) {
      add('approval_subject', weights.approvalSubject);
    } else if (matchesAnyKeyword(preview, keywords.approval)) {
      add('approval_preview', weights.approvalPreview);
    }

    if (text(source.flag_status ?? source.flagStatus).toLowerCase() === 'flagged') {
      add('flagged', weights.flagged);
    }
    const receivedAt = Date.parse(text(source.received_at));
    const now = options.now instanceof Date ? options.now.getTime() : (options.now ?? Date.now());
    if (unread && Number.isFinite(receivedAt) && now - receivedAt > HOURS_48_MS) {
      add('unread_over_48_hours', weights.unreadOver48Hours);
    }
    if (toMe && toRecipientList.length > 0 && toRecipientList.length <= 5) {
      add('directly_to_me', weights.directlyToMe);
    } else if (!toMe && ccMe) {
      add('only_cc', weights.onlyCc);
    }
    if (text(source.inference_class ?? source.inferenceClass).toLowerCase() === 'other') {
      add('inference_other', weights.inferenceOther);
    }
  }

  const sum = breakdown.reduce((total, entry) => total + entry.points, 0);
  const baseScore = Math.min(MAX_SCORE, Math.max(MIN_SCORE, sum));
  return {
    base_score: baseScore,
    score: baseScore,
    score_breakdown_json: JSON.stringify(breakdown),
    tier: tierFor(baseScore),
  };
}
