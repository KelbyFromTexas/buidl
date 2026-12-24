import type { Page } from 'playwright-core';

/** The studio keeps every tool behind its one menu button. Opens it if needed; picking a tool closes it again. */
export async function openMenu(page: Page) {
  const more = page.getByRole('button', { name: 'Studio menu' });
  await more.waitFor({ timeout: 60_000 });
  if (await more.getAttribute('aria-expanded') !== 'true') await more.click();
  return page.getByRole('region', { name: 'Studio menu' });
}
export async function pick(page: Page, name: string | RegExp) {
  await (await openMenu(page)).getByRole('button', typeof name === 'string' ? { name, exact: true } : { name }).first().click();
}
