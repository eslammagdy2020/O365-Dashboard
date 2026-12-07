import { describe, expect, it } from 'vitest';
import { scorePriority, type CachedScoringRow } from '../src/services/priorityService.js';

const now = new Date('2026-11-25T12:00:00.000Z');
const score = (row: CachedScoringRow = {}, options: Parameters<typeof scorePriority>[1] = {}) =>
  scorePriority(row, { now, ...options });
const breakdown = (row: CachedScoringRow, options: Parameters<typeof scorePriority>[1] = {}) =>
  JSON.parse(score(row, options).score_breakdown_json) as Array<{ factor: string; points: number }>;

describe('priority scoring', () => {
  it('is null-safe and returns empty defaults for a missing cached row', () => {
    expect(score(undefined)).toEqual({
      base_score: 0,
      score: 0,
      score_breakdown_json: '[]',
      tier: 'low',
    });
  });

  it('applies the §10.2 integer weights in deterministic order and clamps at 100', () => {
    const result = score(
      {
        from_address: 'Boss@Example.test',
        subject: 'URGENT approval',
        body_preview: 'asap review',
        is_read: 0,
        importance: 'high',
        has_attachments: 1,
        flag_status: 'flagged',
        received_at: '2026-11-22T11:59:59.999Z',
        inference_class: 'other',
        to_json: JSON.stringify([{ emailAddress: { address: 'me@example.test' } }]),
      },
      {
        userAddresses: ['ME@example.test'],
        vipEntries: [{ kind: 'address', address: 'boss@example.test' }],
      },
    );

    expect(result.base_score).toBe(100);
    expect(result.score).toBe(100);
    expect(result.tier).toBe('critical');
    expect(
      breakdown(
        {
          from_address: 'Boss@Example.test',
          subject: 'URGENT approval',
          body_preview: 'asap review',
          is_read: 0,
          importance: 'high',
          has_attachments: 1,
          flag_status: 'flagged',
          received_at: '2026-11-22T11:59:59.999Z',
          inference_class: 'other',
          to_json: JSON.stringify([{ emailAddress: { address: 'me@example.test' } }]),
        },
        {
          userAddresses: ['ME@example.test'],
          vipEntries: [{ kind: 'address', address: 'boss@example.test' }],
        },
      ),
    ).toEqual([
      { factor: 'importance_high', points: 30 },
      { factor: 'unread', points: 10 },
      { factor: 'attachments', points: 10 },
      { factor: 'vip', points: 50 },
      { factor: 'urgency_subject', points: 20 },
      { factor: 'approval_subject', points: 25 },
      { factor: 'flagged', points: 15 },
      { factor: 'unread_over_48_hours', points: 15 },
      { factor: 'directly_to_me', points: 10 },
      { factor: 'inference_other', points: -15 },
    ]);
  });

  it('counts each keyword family once, preferring subject over preview', () => {
    const entries = breakdown({ subject: 'Urgent', body_preview: 'ASAP approval' });
    expect(entries).toEqual([
      { factor: 'urgency_subject', points: 20 },
      { factor: 'approval_preview', points: 12 },
    ]);
    expect(breakdown({ subject: 'Approval', body_preview: 'approval' })).toEqual([
      { factor: 'approval_subject', points: 25 },
    ]);
  });

  it('matches VIP addresses and exact or explicitly wildcarded domains case-insensitively', () => {
    const entries = [{ kind: 'domain' as const, pattern: 'example.test' }];
    expect(score({ from_address: 'User@EXAMPLE.TEST' }, { vipEntries: entries }).base_score).toBe(
      50,
    );
    expect(
      score({ from_address: 'User@mail.example.test' }, { vipEntries: entries }).base_score,
    ).toBe(0);
    expect(
      score(
        { from_address: 'User@example.test' },
        {
          vipEntries: [{ kind: 'domain', pattern: '*.example.test' }],
        },
      ).base_score,
    ).toBe(0);
    expect(
      score(
        { from_address: 'User@mail.example.test' },
        {
          vipEntries: [{ kind: 'domain', pattern: '*.example.test' }],
        },
      ).base_score,
    ).toBe(50);
    expect(
      score(
        { from_address: 'user@example.test' },
        {
          vipEntries: [{ kind: 'address', address: 'USER@example.test' }],
        },
      ).base_score,
    ).toBe(50);
  });

  it('derives direct-To and Cc-only factors from cached recipient JSON', () => {
    const direct = breakdown(
      {
        to_json: JSON.stringify([{ emailAddress: { address: 'me@example.test' } }]),
      },
      { userAddresses: ['me@example.test'] },
    );
    expect(direct).toEqual([{ factor: 'directly_to_me', points: 10 }]);

    const ccOnly = breakdown(
      {
        cc_json: JSON.stringify([{ emailAddress: { address: 'me@example.test' } }]),
      },
      { userAddresses: ['me@example.test'] },
    );
    expect(ccOnly).toEqual([{ factor: 'only_cc', points: -5 }]);

    const tooManyTo = breakdown(
      {
        to_json: JSON.stringify([
          { emailAddress: { address: 'me@example.test' } },
          { emailAddress: { address: 'a@example.test' } },
          { emailAddress: { address: 'b@example.test' } },
          { emailAddress: { address: 'c@example.test' } },
          { emailAddress: { address: 'd@example.test' } },
          { emailAddress: { address: 'e@example.test' } },
        ]),
      },
      { userAddresses: ['me@example.test'] },
    );
    expect(tooManyTo).toEqual([]);
  });

  it('supports integer weight and keyword overrides via settings.scoring', () => {
    const result = score(
      { subject: 'P1 please' },
      {
        settings: { scoring: { weights: { urgencySubject: 7 }, keywords: { urgency: ['p1'] } } },
      },
    );
    expect(result.base_score).toBe(7);
    expect(
      breakdown(
        { subject: 'P1 please' },
        {
          settings: { scoring: { weights: { urgencySubject: 7 }, keywords: { urgency: ['p1'] } } },
        },
      ),
    ).toEqual([{ factor: 'urgency_subject', points: 7 }]);
    expect(
      score({ subject: 'Urgent' }, { scoring: { weights: { urgencySubject: 1.5 } } }).base_score,
    ).toBe(20);
    expect(
      breakdown({ subject: 'Urgent' }, { scoring: { weights: { urgencySubject: 0 } } }),
    ).toEqual([{ factor: 'urgency_subject', points: 0 }]);
  });

  it('uses strict >48-hour age and injected time at the boundary', () => {
    expect(breakdown({ is_read: 0, received_at: '2026-11-23T12:00:00.000Z' })).toEqual([
      { factor: 'unread', points: 10 },
    ]);
    expect(breakdown({ is_read: 0, received_at: '2026-11-23T11:59:59.999Z' })).toEqual([
      { factor: 'unread', points: 10 },
      { factor: 'unread_over_48_hours', points: 15 },
    ]);
  });

  it('does not score drafts and recomputes idempotently without stored-score increments', () => {
    const row = {
      subject: 'urgent',
      is_read: 0,
      is_draft: 1,
      score: 95,
      base_score: 80,
    } as CachedScoringRow;
    expect(score(row).base_score).toBe(0);
    expect(score({ subject: 'urgent', is_read: 0 })).toEqual(
      score({ subject: 'urgent', is_read: 0 }),
    );
  });

  it('assigns exact tier boundaries and adjacent values', () => {
    const cases = [
      [0, 'low'],
      [29, 'low'],
      [30, 'medium'],
      [59, 'medium'],
      [60, 'high'],
      [79, 'high'],
      [80, 'critical'],
      [100, 'critical'],
    ] as const;
    for (const [points, tier] of cases) {
      const result = score(
        { importance: 'high' },
        {
          settings: { scoring: { weights: { importanceHigh: points } } },
        },
      );
      expect(result.base_score).toBe(points);
      expect(result.tier).toBe(tier);
    }
    expect(
      score(
        { importance: 'high' },
        {
          settings: { scoring: { weights: { importanceHigh: 150 } } },
        },
      ).base_score,
    ).toBe(100);
  });
});
