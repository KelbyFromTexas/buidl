export type Addon = { name: string; title: string; block: string };
export function findAddons(code: string): Addon[];
export function installAddon(code: string, addon: Addon): string;
export function removeAddon(code: string, name: string): string;
export function withAddons(game: any, mod: Record<string, any>, report: (e: unknown) => void): any;
