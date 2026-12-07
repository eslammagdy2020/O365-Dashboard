const ARABIC_DIACRITICS = /[\u064B-\u065F]/gu;
const ARABIC_FOLDING: Record<string, string> = {
  أ: 'ا',
  إ: 'ا',
  آ: 'ا',
  ى: 'ي',
};

export function normalizeKeywordText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ـ/gu, '')
    .replace(ARABIC_DIACRITICS, '')
    .replace(/[أإآى]/gu, (character) => ARABIC_FOLDING[character] ?? character)
    .replace(/[،؛؟]/gu, ' ');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function keywordPattern(keyword: string): RegExp | undefined {
  const normalized = normalizeKeywordText(keyword).trim();
  if (!normalized) return undefined;

  const words = normalized.split(/\s+/u).map(escapeRegExp);
  const expression = words.join('\\s+');
  const hasArabic = /[\u0600-\u06FF]/u.test(normalized);
  const attachedArabicPrefix = hasArabic ? '(?:[وف]?(?:[بل])?(?:ال)?)?' : '';
  return new RegExp(
    `(?<![\\p{L}\\p{N}])${attachedArabicPrefix}${expression}(?![\\p{L}\\p{N}])`,
    'u',
  );
}

export function keywordMatches(text: string | null | undefined, keyword: string): boolean {
  const pattern = keywordPattern(keyword);
  return pattern !== undefined && pattern.test(normalizeKeywordText(text));
}

export function matchesAnyKeyword(
  text: string | null | undefined,
  keywords: readonly string[],
): boolean {
  return keywords.some((keyword) => keywordMatches(text, keyword));
}
