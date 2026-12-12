// Rows (including day dividers) are in vertical order. Avoid measuring every
// preceding message on scroll, especially with thousands of messages loaded.
export function firstRowAfter(rows: HTMLCollection, y: number) {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid].getBoundingClientRect().bottom > y) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}
