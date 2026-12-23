// Every game as a folder in one git repository, one commit per saved version, pushed to GitHub when a remote is set.
// It is rebuilt from the store by comparing, so a missed or failed run is simply caught up by the next one.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { assetFile, isAssetId } from './assets.ts';
import { dataDir, readJson, withLock } from './files.ts';
import { cleanText, getGame, listGames, listVersions, readCode, watchGames } from './store.ts';
import type { Game } from './store.ts';

export type GitOptions = { remote?: string; name: string; email: string; waitMs?: number };
type Meta = { id: string; title: string; version: number; seen: number };

/** Runs git in the games folder. The login stays with the GitHub CLI; nothing here ever holds a token. */
function git(cwd: string, args: string[], input = ''): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', [
      // games are written by strangers: no hooks, no line-ending changes, no signing prompts
      '-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'commit.gpgsign=false',
      '-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', ...args,
    ], { cwd, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_DIR: path.join(cwd, '.git'), GIT_WORK_TREE: cwd } });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err = (err + d).slice(-1000); });
    child.stdin.on('error', () => {});
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`git ${args[0]}: ${err.trim()}`))));
    child.stdin.end(input);
  });
}

const slug = (title: string) => title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-$/, '') || 'game';
const plain = (s: string) => s.replace(/[\\`*_[\]<>#|!@]/g, '\\$&'); // titles are text in the README, never markup

export function createGamesRepo(o: GitOptions) {
  const dir = path.join(dataDir(), 'repo');
  const waiting = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let line: Promise<unknown> = Promise.resolve(); // one git at a time
  let ready: Promise<void> | null = null;
  const web = o.remote && /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(o.remote)?.[1];

  function open(): Promise<void> {
    ready ??= setUp().catch((e) => { ready = null; throw e; });
    return ready;
  }
  async function setUp(): Promise<void> {
    await mkdir(dir, { recursive: true });
    if (!existsSync(path.join(dir, '.git'))) await git(dir, ['init', '-q', '-b', 'main']);
    await git(dir, ['config', 'user.name', o.name]);
    await git(dir, ['config', 'user.email', o.email]);
    if (o.remote) {
      await git(dir, ['remote', 'remove', 'origin']).catch(() => {});
      await git(dir, ['remote', 'add', 'origin', o.remote]);
    }
  }
  const folders = async () => (await readdir(dir)).flatMap((name) => { const id = /-([a-z0-9]{10})$/.exec(name)?.[1]; return id ? [{ name, id }] : []; });
  async function commit(message: string, at = Date.now()): Promise<void> {
    await git(dir, ['add', '-A']);
    if (!(await git(dir, ['status', '--porcelain']))) return;
    await git(dir, ['commit', '-q', '--date', new Date(at).toISOString(), '-F', '-'], message);
  }

  // Reads take the game's lock, briefly: Windows cannot move a folder (deleting a game) while a file in it is open.
  const locked = <T>(id: string, read: () => Promise<T>) => withLock(`game:${id}`, read);

  async function write(game: Game, folder: string, version: number, seen: number): Promise<void> {
    const at = path.join(dir, folder);
    const code = await locked(game.id, () => readCode(game.id, version));
    await mkdir(at, { recursive: true });
    await writeFile(path.join(at, 'game.js'), code);
    await writeFile(path.join(at, 'game.json'), `${JSON.stringify({ id: game.id, title: game.title, version, seen } satisfies Meta, null, 2)}\n`);
    await writeFile(path.join(at, 'README.md'), `# ${plain(game.title)}\n\n${game.blurb ? `${plain(game.blurb)}\n\n` : ''}The game is \`game.js\`. It runs on the Genie engine; files it uses from the library are in \`assets\`.\n`);
    await rm(path.join(at, 'assets'), { recursive: true, force: true });
    for (const id of new Set(code.match(/\b[0-9a-f]{32}\.[a-z0-9]{3,4}\b/g) ?? [])) {
      if (!isAssetId(id) || !existsSync(assetFile(id))) continue;
      await mkdir(path.join(at, 'assets'), { recursive: true });
      await copyFile(assetFile(id), path.join(at, 'assets', id));
    }
  }

  async function sync(id: string): Promise<void> {
    const old = (await folders()).find((f) => f.id === id)?.name;
    const [game, versions] = await locked(id, async () => {
      const found = await getGame(id);
      return [found, found ? await listVersions(id) : []] as const;
    });
    if (!game) {
      if (!old) return;
      const { title } = await readJson<Partial<Meta>>(path.join(dir, old, 'game.json'), {});
      await rm(path.join(dir, old), { recursive: true, force: true });
      return commit(`${title ?? old}: deleted`);
    }
    const folder = `${slug(game.title)}-${id}`;
    if (old && old !== folder) await rename(path.join(dir, old), path.join(dir, folder));
    const last = await readJson<Partial<Meta>>(path.join(dir, folder, 'game.json'), {});
    let seen = last.seen ?? 0;
    let shown = last.version ?? 0;
    for (const v of versions.sort((a, b) => a.n - b.n)) {
      if (v.n <= seen) continue;
      seen = shown = v.n;
      await write(game, folder, v.n, seen);
      await commit(`${game.title}: ${cleanText(v.note, 200) || 'saved'} (v${v.n})`, v.at);
    }
    // an older version was brought back, or only the name or blurb changed
    await write(game, folder, game.draft, seen);
    await commit(shown === game.draft ? `${game.title}: details` : `${game.title}: back to v${game.draft}`);
  }

  async function push(): Promise<void> {
    if (!o.remote || !(await git(dir, ['rev-parse', '-q', '--verify', 'HEAD']).catch(() => ''))) return;
    const push = () => git(dir, ['push', '-q', 'origin', 'main']); // never forced: history on GitHub is not ours to erase
    try {
      await push();
    } catch (err) {
      if (!/rejected|fetch first|non-fast-forward/.test((err as Error).message)) throw err;
      // someone edited on GitHub: keep that commit in the history and put ours after it
      try {
        await git(dir, ['pull', '-q', '--rebase', '-X', 'theirs', 'origin', 'main']);
      } catch (e) {
        await git(dir, ['rebase', '--abort']).catch(() => {});
        throw e;
      }
      await push();
    }
  }

  function run(ids: Iterable<string>): Promise<void> {
    const work = line.then(async () => {
      await open();
      for (const id of ids) {
        try { await sync(id); } catch (e) { console.error('games repo:', id, (e as Error).message); }
      }
      await push();
    });
    line = work.catch(() => {});
    return work;
  }
  const report = (e: unknown) => console.error('games repo:', (e as Error).message);
  const unwatch = watchGames((id) => {
    waiting.add(id);
    clearTimeout(timer);
    timer = setTimeout(() => { const ids = [...waiting]; waiting.clear(); run(ids).catch(report); }, o.waitMs ?? 4000);
  });

  return {
    /** Catches up on everything, games deleted meanwhile included. */
    async all(): Promise<void> {
      await line;
      await open();
      await run(new Set([...(await listGames()).reverse().map((g) => g.id), ...(await folders()).map((f) => f.id)]));
    },
    /** Where a game's files are on GitHub, once they have been put there. */
    async link(id: string): Promise<string | null> {
      const name = web && existsSync(dir) ? (await folders()).find((f) => f.id === id)?.name : undefined;
      return name ? `https://github.com/${web}/tree/main/${name}` : null;
    },
    async close(): Promise<void> {
      unwatch();
      clearTimeout(timer);
      if (waiting.size) await run([...waiting]).catch(report);
      await line;
    },
  };
}
export type GamesRepo = ReturnType<typeof createGamesRepo>;

/** On when GAMES_REPO names a repository; off otherwise. */
export function gamesRepoFromEnv(env = process.env): GamesRepo | null {
  if (!env.GAMES_REPO) return null;
  return createGamesRepo({ remote: env.GAMES_REPO, name: env.GAMES_REPO_NAME || 'Genie', email: env.GAMES_REPO_EMAIL || 'genie@localhost' });
}
