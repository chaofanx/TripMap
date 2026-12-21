import type { ChecklistSuggestion } from '../services/llmService';
import type { TripChecklistGroup } from '../types/trip';

const key = (text: string) => text.normalize('NFKC').replace(/\s+/g, '').toLowerCase();

export function checklistAdditions(groups: TripChecklistGroup[], suggestions: ChecklistSuggestion[]) {
  const seen = new Set(groups.flatMap(g => g.items.map(item => key(item.text))));
  const additions = new Map<string, ChecklistSuggestion & { targetId?: string }>();
  let room = 100 - groups.length;
  for (const suggestion of suggestions) {
    const id = key(suggestion.title);
    const existing = groups.find(g => key(g.title) === id);
    const group = additions.get(id) ?? { ...suggestion, targetId: existing?.id, items: [] as string[] };
    if (!existing && !additions.has(id) && room <= 0) continue;
    for (const text of suggestion.items) {
      if ((existing?.items.length ?? 0) + group.items.length >= 500) break;
      if (seen.has(key(text))) continue;
      seen.add(key(text));
      group.items.push(text);
    }
    if (!group.items.length) continue;
    if (!existing && !additions.has(id)) room--;
    additions.set(id, group);
  }
  return [...additions.values()];
}

export function additionItemKey(groupTitle: string, itemText: string) {
  return `${key(groupTitle)}\0${key(itemText)}`;
}

export function filterChecklistAdditions(
  additions: ReturnType<typeof checklistAdditions>,
  deselected: ReadonlySet<string>
) {
  return additions
    .map(group => ({
      ...group,
      items: group.items.filter(item => !deselected.has(additionItemKey(group.title, item))),
    }))
    .filter(group => group.items.length > 0);
}

export function appendChecklist(groups: TripChecklistGroup[], additions: ReturnType<typeof checklistAdditions>) {
  const next = [...groups];
  for (const { title, icon, items, targetId } of additions) {
    const rows = items.map(text => ({ id: crypto.randomUUID(), text, done: false }));
    const index = next.findIndex(g => g.id === targetId);
    if (index < 0) next.push({ id: crypto.randomUUID(), title, icon, items: rows });
    else next[index] = { ...next[index], items: [...next[index].items, ...rows] };
  }
  return next;
}
