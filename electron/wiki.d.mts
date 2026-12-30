export function wikiKey(value: string): string;
export function matchWikiNote<T extends { name: string; path: string; relativePath?: string }>(
  raw: string, currentPath: string, byName: Map<string, T[]>
): { note: T; fragment: string } | { issue: string };
