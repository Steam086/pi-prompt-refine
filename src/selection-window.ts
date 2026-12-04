export interface SelectionWindow {
  start: number;
  end: number;
  /** Entry indices and optional group headings/spacers, in physical row order. */
  rows: (number | string)[];
}

/** Stable selection scrolling with one selectable neighbour on either side.
 * Group chrome counts against the budget, but is never a selection target.
 * When cramped, prefer the neighbour in the navigation direction; selection wins.
 */
export function selectionWindow(
  count: number, selected: number, height: number, previousStart = 0,
  group?: (index: number) => string, gap = 0, direction = 1,
): SelectionWindow {
  if (count <= 0 || height <= 0) return { start: 0, end: 0, rows: [] };
  // One physical row must show the actionable entry, not just its heading.
  const heading = group && height > 1 ? group : undefined;
  const { start, end } = selectionRange(count, selected, height, previousStart, direction, {
    first: () => heading ? 2 : 1,
    next: (index) => 1 + (heading && heading(index - 1) !== heading(index) ? 1 + gap : 0),
  });
  const rows: (number | string)[] = [];
  for (let i = start; i < end; i++) {
    if (heading && (i === start || heading(i - 1) !== heading(i))) {
      if (i !== start) for (let j = 0; j < gap; j++) rows.push("");
      rows.push(heading(i));
    }
    rows.push(i);
  }
  return { start, end, rows };
}

/** Measure each entry alone at the top or following its predecessor, including any chrome. */
export function selectionRange(count: number, selected: number, height: number, previousStart: number, direction: number,
  { first: firstCost, next: nextCost, preserveStart }: {
    first(index: number): number;
    next(index: number): number;
    preserveStart?: boolean;
  }): { start: number; end: number } {
  if (count <= 0 || height <= 0) return { start: 0, end: 0 };
  selected = Math.max(0, Math.min(selected, count - 1));
  const fits = (start: number, end: number) => {
    let used = firstCost(start);
    for (let i = start + 1; i <= end; i++) used += nextCost(i);
    return used <= height;
  };
  const fill = (start: number) => {
    let end = start + 1;
    let used = firstCost(start);
    while (end < count) {
      const cost = nextCost(end);
      if (used + cost > height) break;
      used += cost;
      end++;
    }
    return { end, used };
  };
  const prependCost = (start: number) => firstCost(start - 1) + nextCost(start) - firstCost(start);
  if (preserveStart && previousStart <= selected) {
    const { end, used } = fill(previousStart);
    const canBackfill = end === count && previousStart > 0 && used + prependCost(previousStart) <= height;
    if (selected < end && !canBackfill) return { start: previousStart, end };
  }
  let first = Math.max(0, selected - 1);
  let last = Math.min(count - 1, selected + 1);
  if (!fits(first, last)) {
    if (direction < 0) last = selected;
    else first = selected;
  }
  if (!fits(first, last)) { first = selected; last = selected; }
  // Find the earliest top that can include the desired trailing neighbour.
  // Work backwards only one viewport, even for Home/End or large lists.
  let earliest = last;
  let needed = firstCost(last);
  while (earliest > 0 && needed + prependCost(earliest) <= height) {
    needed += prependCost(earliest);
    earliest--;
  }
  let start = Math.max(earliest, Math.min(previousStart, first));
  let { end, used } = fill(start);
  // Resize and end-of-list navigation should not leave avoidable blank space.
  while (end === count && start > 0 && used + prependCost(start) <= height) {
    used += prependCost(start);
    start--;
  }
  return { start, end };
}
