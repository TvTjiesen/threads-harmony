export const DRAFT_BOX_LIMIT: number = 20;

export interface SavedDraftItem {
  id: string;
  title: string;
  parts: string[];
  updatedAt: number;
}

export function normalizeDraftParts(parts: string[]): string[] {
  const normalized: string[] = [];
  for (const part of parts) {
    if (typeof part === 'string' && part.trim().length > 0) {
      normalized.push(part.trim());
    }
  }
  return normalized;
}

export function draftTitleFromParts(parts: string[]): string {
  const normalized: string[] = normalizeDraftParts(parts);
  return normalized.length > 0 ? normalized[0].replace(/\s+/g, ' ').slice(0, 40) : '';
}

function cleanDraftBox(items: SavedDraftItem[]): SavedDraftItem[] {
  const cleaned: SavedDraftItem[] = [];
  for (const item of items) {
    if (!item || typeof item.id !== 'string' || item.id.trim().length === 0 ||
      !Array.isArray(item.parts) || typeof item.updatedAt !== 'number' || !Number.isFinite(item.updatedAt)) {
      continue;
    }
    const parts: string[] = normalizeDraftParts(item.parts);
    if (parts.length === 0) { continue; }
    const draft: SavedDraftItem = {
      id: item.id, title: draftTitleFromParts(parts), parts: parts, updatedAt: item.updatedAt
    };
    const index: number = cleaned.findIndex((entry: SavedDraftItem): boolean => entry.id === draft.id);
    if (index < 0) {
      cleaned.push(draft);
    } else if (draft.updatedAt > cleaned[index].updatedAt) {
      cleaned[index] = draft;
    }
  }
  return cleaned.sort((left: SavedDraftItem, right: SavedDraftItem): number => right.updatedAt - left.updatedAt)
    .slice(0, DRAFT_BOX_LIMIT);
}

export function encodeDraftBox(items: SavedDraftItem[]): string {
  const cleaned: SavedDraftItem[] = cleanDraftBox(items);
  return JSON.stringify(cleaned);
}

export function decodeDraftBox(raw: string): SavedDraftItem[] {
  try {
    const parsed: SavedDraftItem[] = JSON.parse(raw) as SavedDraftItem[];
    return Array.isArray(parsed) ? cleanDraftBox(parsed) : [];
  } catch (_error) {
    return [];
  }
}

export function upsertDraftItem(items: SavedDraftItem[], id: string, parts: string[], nowMs: number): SavedDraftItem[] {
  if (id.trim().length === 0 || !Number.isFinite(nowMs)) { return cleanDraftBox(items); }
  const normalized: string[] = normalizeDraftParts(parts);
  const remaining: SavedDraftItem[] = items.filter((item: SavedDraftItem): boolean => item.id !== id);
  if (normalized.length > 0) {
    const draft: SavedDraftItem = {
      id: id, title: draftTitleFromParts(normalized), parts: normalized, updatedAt: nowMs
    };
    remaining.push(draft);
  }
  return cleanDraftBox(remaining);
}

export function removeDraftItem(items: SavedDraftItem[], id: string): SavedDraftItem[] {
  return cleanDraftBox(items.filter((item: SavedDraftItem): boolean => item.id !== id));
}
