import { deploymentPolicy, startServers } from './app.ts';
import { gamesRepoFromEnv } from './git.ts';
import { assertNoVulnerableNativeBinding } from './dependency-safety.ts';

let tester: {close():Promise<void>} | undefined;
let s: Awaited<ReturnType<typeof startServers>> | undefined;
try {
  // Validate before the auxiliary PC tester also opens a listener.
  if (deploymentPolicy().protectedDeployment) assertNoVulnerableNativeBinding();
  if (process.env.TESTER_KEY) tester = await (await import('../genie/remote.ts')).startRemote(process.env.TESTER_KEY, Number(process.env.TESTER_PORT || 8790));
  s = await startServers({ gamesRepo: gamesRepoFromEnv() });
  console.log(`Genie app:   ${s.appOrigin}`);
  console.log(`Game origin: ${s.gameOrigin}`);
  const {protectedDeployment, publicFacing, paidProvider, testCredits, requireLoginToWish, guestWishes, emailLogin, restrictedWishers, unlimitedAccounts, freePool} = s.settings;
  console.log(`Startup policy: public=${publicFacing}, paid provider=${paidProvider}, test credits=${testCredits}, login required for wishes=${requireLoginToWish}, wishes before login=${guestWishes}, optional email login=${emailLogin}, restricted wish list=${restrictedWishers}, unlimited accounts=${unlimitedAccounts}, shared wish pool=${freePool}`);
  if (protectedDeployment && (testCredits || !requireLoginToWish))
    console.warn('WARNING: an explicit override enables test credits or guest wishes on a protected deployment. Use disposable data only; verify TEST_CREDITS=0 and GENIE_REQUIRE_LOGIN=1 before going public.');
  if (protectedDeployment && unlimitedAccounts) console.warn('WARNING: explicitly configured unlimited wish accounts bypass the ordinary daily wish count. Verify the list and provider-side spending limits.');
  // A single shutdown path also releases the auxiliary listener and its jobs.
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    const errors = await Promise.allSettled([tester?.close(), s?.close()]);
    if (errors.some(e => e.status === 'rejected')) {
      console.error('Shutdown could not completely close all services');
      process.exitCode = 1;
    }
  };
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
} catch (error) {
  await Promise.allSettled([tester?.close(), s?.close()]);
  // Only our known configuration diagnostics and allowlisted OS/SQLite
  // codes are reported. Third-party exception messages may contain URLs,
  // credentials or private paths, so do not print the raw exception object.
  const message = error instanceof Error ? error.message : '';
  const safe = message.startsWith('Unsafe optional bigint-buffer native binding found.') || message === 'Could not verify the optional bigint-buffer native binding is absent' || /^(?:APP_ORIGIN|GAME_ORIGIN|OLD_APP_ORIGINS|TEST_CREDITS|GENIE_REQUIRE_LOGIN|GENIE_GUEST_WISHES|GENIE_SUBSCRIPTION_USER|PROXY_SECRET|MAIN_TOKEN_GAME|TESTER_KEY|TESTER_PORT|PRICE_MARKUP) (?:must |is |and )/.test(message);
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  console.error('Startup failed:', safe ? message :
    typeof code === 'string' && /^(?:EADDRINUSE|EADDRNOTAVAIL|EACCES|ENOENT|ENOSPC|ERR_SQLITE_ERROR)$/.test(code) ? code : 'Check local configuration, storage and listener settings.');
  process.exitCode = 1;
}
