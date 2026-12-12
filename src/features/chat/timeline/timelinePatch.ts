import type { Item, TimelinePatch } from "@/types";


/** One ordered channel per open. No spread into function arguments for large resets. */
export function applyPatch(list: Item[], patch: TimelinePatch) {
  const { start, remove, items } = patch;
  if (start === 0 && remove === list.length) return items;
  if (start + remove === list.length || remove === items.length) {
    for (let i = 0; i < items.length; i++) list[start + i] = items[i];
    if (remove > items.length) list.length = start + items.length;
    return list;
  }
  return list.slice(0, start).concat(items, list.slice(start + remove));
}
