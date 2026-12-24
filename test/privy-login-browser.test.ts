// The whole Google round trip in a real browser: our page and server are real, Privy's own service is played by this file.
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { BrowserContext, Page } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';

const APP = 'cmtestapp0000000000000000';
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(sub: string) {
  const now = Math.floor(Date.now() / 1000), body = `${part({ alg: 'ES256', typ: 'JWT' })}.${part({ sub, sid: 's1', iss: 'privy.io', aud: APP, iat: now, exp: now + 3600 })}`;
  return `${body}.${sign('sha256', Buffer.from(body), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

/** Privy's service: Google says yes at once, or no when `deny` is set. */
async function playPrivy(context: BrowserContext, sub: string, seen: string[], opts: { deny?: boolean } = {}) {
  const cors = (origin: string) => ({ 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': '*, authorization, content-type, privy-app-id, privy-client, privy-ca-id, privy-client-id, privy-ui', 'access-control-allow-methods': 'GET, POST, OPTIONS' });
  await context.route((url) => !['127.0.0.1', 'localhost'].includes(url.hostname), async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.hostname !== 'auth.privy.io') return route.abort();
    const headers = cors(req.headers().origin ?? '*');
    const send = (json: unknown) => route.fulfill({ status: 200, headers, json });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (url.pathname === `/api/v1/apps/${APP}`) return send({
      id: APP, name: 'BUIDL', logo_url: null, accent_color: null, show_wallet_login_first: false, allowed_domains: [], allowed_native_app_ids: [], allowed_native_app_url_schemes: [],
      wallet_auth: true, email_auth: true, sms_auth: false, solana_wallet_auth: false, google_oauth: true, custom_oauth_providers: [], captcha_enabled: false, mfa_methods: [],
      embedded_wallet_config: { create_on_login: 'off', ethereum: { create_on_login: 'off' }, solana: { create_on_login: 'off' }, user_owned_recovery_options: ['user-passcode'], require_user_password_on_create: false },
      enforce_wallet_uis: true, legacy_wallet_ui_config: false, telegram_auth_configuration: null, funding_config: null, allowlist_config: { error_title: null, error_detail: null, cta_text: null, cta_link: null }, smart_wallet_config: { enabled: false },
    });
    if (url.pathname === '/api/v1/oauth/init') {
      const ask = req.postDataJSON();
      seen.push(`init ${ask.provider}`);
      const back = new URL(ask.redirect_to);
      back.searchParams.set('privy_oauth_code', opts.deny ? 'error' : 'code-from-google');
      back.searchParams.set('privy_oauth_state', ask.state_code);
      back.searchParams.set('privy_oauth_provider', 'google');
      return send({ url: back.href });
    }
    if (url.pathname === '/api/v1/oauth/authenticate') {
      seen.push('authenticate');
      if (opts.deny) return route.fulfill({ status: 401, headers, json: { error: 'denied', code: 'oauth_user_denied' } });
      const t = token(sub), at = Math.floor(Date.now() / 1000);
      return send({ token: t, privy_access_token: null, refresh_token: 'refresh', identity_token: null, is_new_user: false, session_update_action: 'set',
        user: { id: sub, created_at: at, has_accepted_terms: true, is_guest: false, mfa_methods: [], linked_accounts: [
          { type: 'google_oauth', subject: '1', email: 'someone@example.com', name: 'Someone', verified_at: at, first_verified_at: at, latest_verified_at: at },
          { type: 'wallet', id: 'w1', address: '11111111111111111111111111111111', chain_type: 'solana', wallet_client: 'privy', wallet_client_type: 'privy', connector_type: 'embedded', recovery_method: 'privy', wallet_index: 0, imported: false, delegated: false, verified_at: at, first_verified_at: at, latest_verified_at: at },
        ] } });
    }
    return send({});
  });
}

test('Google sign-in: there and back, added to a guest, refused, and closed', { timeout: 150_000 }, async (t) => {
  if (!existsSync(new URL('../web/dist/index.html', import.meta.url))) return t.skip('Build web first');
  let browser;
  try { browser = await launchChrome({ args: ['--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chromium unavailable'); }
  const old = process.env.DATA_DIR, dataDir = process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), 'genie-privy-'));
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: APP, privyKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(), loadGenie: async () => ({ genieMode: () => 'off', async grantWish() { throw Error('no paid calls'); } }) });
  const visit = async (sub: string, seen: string[], opts = {}): Promise<Page> => {
    const context = await browser.newContext({ viewport: { width: 1200, height: 820 } });
    await playPrivy(context, sub, seen, opts);
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    return page;
  };
  const google = (page: Page) => page.getByRole('button', { name: /^Google/ });
  const who = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('genie.session') ?? 'null'));
  try {
    // signed out, on a page with filters in its address: comes back to it signed in
    const seen: string[] = [];
    const page = await visit('did:privy:one', seen);
    await page.goto(`${s.appOrigin}/?q=fixture`);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('button', { name: 'Sign in with Google or email' }).click();
    await page.getByPlaceholder('your@email.com').waitFor();
    // closing Privy's window gives our own back
    await page.getByRole('button', { name: /close modal/i }).click();
    await page.getByRole('button', { name: 'Play as guest' }).waitFor();
    await page.getByRole('button', { name: 'Sign in with Google or email' }).click();
    await google(page).click();
    await page.locator('header .who').waitFor();
    assert.deepEqual(seen, ['init google', 'authenticate']);
    assert.deepEqual(await who(page), { mode: 'privy' });
    assert.equal(new URL(page.url()).searchParams.get('q'), 'fixture');
    assert.ok(!page.url().includes('privy_oauth'), 'the answer does not stay in the address');

    // a guest adds Google and keeps the account
    const guest = await visit('did:privy:two', []);
    await guest.goto(s.appOrigin);
    await guest.getByRole('button', { name: 'Sign in', exact: true }).click();
    await guest.getByLabel('Your name').fill('Keeps Games');
    await guest.getByRole('button', { name: 'Play as guest' }).click();
    await guest.locator('header .who').waitFor();
    const before = await who(guest);
    await guest.goto(`${s.appOrigin}/me`);
    await guest.getByRole('button', { name: 'Add Google or email' }).click();
    await google(guest).click();
    await guest.getByText('Your login opens this account, from any browser.').waitFor();
    assert.deepEqual(await who(guest), { mode: 'privy' });
    assert.equal(await guest.locator('header .who').innerText(), 'Keeps Games');
    // and that login opens the same account in another browser
    const res = await fetch(`${s.appOrigin}/api/email`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: token('did:privy:two') }) });
    assert.equal((await res.json()).user.id, before.user.id);

    // Google says no: nobody is signed in, and it can be tried again
    const refused = await visit('did:privy:three', [], { deny: true });
    await refused.goto(s.appOrigin);
    await refused.getByRole('button', { name: 'Sign in', exact: true }).click();
    await refused.getByRole('button', { name: 'Sign in with Google or email' }).click();
    const answered = refused.waitForURL(/privy_oauth_code=error/, { waitUntil: 'load' });
    await google(refused).click();
    await answered;
    await refused.waitForTimeout(1500); // Privy reads the answer
    assert.equal(await who(refused), null);
    await refused.reload();
    await refused.getByRole('button', { name: 'Sign in', exact: true }).click();
    await refused.getByRole('button', { name: 'Sign in with Google or email' }).waitFor();
  } finally {
    await browser.close();
    await s.close();
    if (old === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = old;
    await rm(dataDir, { recursive: true, force: true });
  }
});
