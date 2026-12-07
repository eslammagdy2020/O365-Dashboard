import { describe, expect, it } from 'vitest';
import {
  keywordMatches,
  matchesAnyKeyword,
  normalizeKeywordText,
} from '../src/services/keywordMatcher.js';

describe('Unicode-aware keyword matching', () => {
  it('normalizes compatibility forms, case and Arabic diacritics/tatweel', () => {
    expect(normalizeKeywordText('ＡＳＡＰ ـإِجْرَاء')).toBe('asap اجراء');
    expect(keywordMatches('هذا إِجْرَاءٌ عاجل', 'اجراء')).toBe(true);
  });

  it('treats Arabic punctuation as separators and matches attached prefixes/article', () => {
    expect(keywordMatches('أرسلها؛ فالموافقة مهمة؟', 'موافقة')).toBe(true);
    expect(keywordMatches('وبالمراجعة الآن', 'مراجعة')).toBe(true);
    expect(keywordMatches('طلب عاجل، راجعه', 'عاجل')).toBe(true);
  });

  it('supports mixed Arabic and English and avoids ASCII word-boundary failures', () => {
    expect(matchesAnyKeyword('الرسالة ASAP ومهمة', ['asap', 'مهم'])).toBe(true);
    expect(keywordMatches('عاجل', 'عاجل')).toBe(true);
    expect(keywordMatches('رسالةعاجل', 'عاجل')).toBe(false);
  });

  it('does not match English keywords inside larger words', () => {
    expect(keywordMatches('noturgent', 'urgent')).toBe(false);
    expect(keywordMatches('urgent!', 'urgent')).toBe(true);
    expect(keywordMatches('', 'urgent')).toBe(false);
  });
});
