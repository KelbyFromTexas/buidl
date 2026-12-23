type Layout = Record<string, unknown>;
export function sameLayout(a: Layout, b: Layout): boolean;
export function mergeLayouts(base: Layout, mine: Layout, theirs: Layout): Layout | null;
