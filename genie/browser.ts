import { existsSync } from 'node:fs';
import { chromium, type LaunchOptions } from 'playwright-core';

/** Prefer the installed Chrome channel, but also support Linux distributions
 * that ship Chromium or a locally selected Chrome-compatible executable.
 * This changes only the executable, never the caller's sandbox or other flags.
 */
export function chromeSelection(
  override = process.env.GENIE_CHROME_PATH,
  platform = process.platform,
  exists: (path: string) => boolean = existsSync,
): Pick<LaunchOptions, 'channel' | 'executablePath'> {
  if (override) return { executablePath: override };
  if (platform === 'linux' && !exists('/opt/google/chrome/chrome')) {
    const executablePath = [
      '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome',
      '/usr/bin/chromium', '/usr/bin/chromium-browser',
    ].find(exists);
    if (executablePath) return { executablePath };
  }
  return { channel: 'chrome' };
}

export function launchChrome(options: Omit<LaunchOptions, 'channel' | 'executablePath'> = {}) {
  return chromium.launch({ ...options, ...chromeSelection() });
}
