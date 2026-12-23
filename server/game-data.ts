// Indexed storage for wish boards and the shop. A single server owns a data directory.
// Every transaction is synchronous. Network calls always happen outside the transaction.
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { dataDir, isId } from './files.ts';
import type { Wish } from './board.ts';

export type Order = {
  id: string; kind: 'buy' | 'claim'; user: string; wallet: string; what: string; amount: string; network: string;
  hash: string; lastValid: string; signature?: string; status: 'open' | 'sent' | 'done' | 'failed' | 'expired'; at: number;
  took: string[];
};

const open = new Map<string, DatabaseSync>();

export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = fn();
    db.exec('COMMIT');
    return value;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function insertOrder(db: DatabaseSync, game: string, o: Order) {
  db.prepare(`INSERT INTO orders (game,id,kind,user,wallet,what,amount,network,hash,lastValid,signature,status,at,took)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(game, o.id, o.kind, o.user, o.wallet, o.what, o.amount, o.network,
      o.hash, o.lastValid, o.signature ?? null, o.status, o.at, JSON.stringify(o.took));
}

function importLegacy(db: DatabaseSync, dir: string) {
  // The marker and data commit together. A failed import can be retried without double credits.
  function* files(folder: string, suffix: string) {
    const root = path.join(dir, folder);
    let names: string[];
    try { names = readdirSync(root); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; throw e; }
    for (const name of names) {
      const game = name.slice(0, -suffix.length);
      if (name.endsWith(suffix) && isId(game)) yield { game, json: JSON.parse(readFileSync(path.join(root, name), 'utf8')) };
    }
  }
  const addWish = db.prepare('INSERT INTO wishes (id,gameId,userId,name,text,at,grantedVersion) VALUES (?,?,?,?,?,?,?)');
  const vote = db.prepare('INSERT INTO votes (wish,userId) VALUES (?,?) ON CONFLICT DO NOTHING');
  for (const { game, json } of files('wishes', '.json')) {
    for (const w of json as Wish[]) {
      if (w.gameId !== game || !isId(w.id)) throw new Error(`Invalid legacy wish in ${game}.json`);
      addWish.run(w.id, game, w.userId, w.name, w.text, w.at, w.grantedVersion ?? null);
      for (const user of w.voters) vote.run(w.id, user);
    }
  }
  const own = db.prepare('INSERT INTO inventory (game,user,item,quantity) VALUES (?,?,?,?)');
  for (const { game, json } of files('tokens', '.book.json')) {
    const book = json as { orders: Record<string, Order>; owned: Record<string, Record<string, number>> };
    for (const order of Object.values(book.orders)) insertOrder(db, game, order);
    for (const [user, items] of Object.entries(book.owned)) {
      for (const [item, n] of Object.entries(items)) own.run(game, user, item, n);
    }
  }
}

export function gameData(dir = dataDir()): DatabaseSync {
  const cached = open.get(dir);
  if (cached) return cached;
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'game-data.sqlite'));
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    const version = Number(db.prepare('PRAGMA user_version').get()!.user_version);
    if (version > 1) throw new Error('This version of Genie cannot read the newer game database');
    if (!version) transaction(db, () => {
      db.exec(`
        CREATE TABLE wishes(id TEXT PRIMARY KEY, gameId TEXT NOT NULL, userId TEXT NOT NULL, name TEXT NOT NULL,
          text TEXT NOT NULL, at INTEGER NOT NULL, grantedVersion INTEGER);
        CREATE INDEX wishes_game ON wishes(gameId, userId, grantedVersion);
        CREATE TABLE votes(wish TEXT NOT NULL REFERENCES wishes(id) ON DELETE CASCADE, userId TEXT NOT NULL,
          PRIMARY KEY(wish,userId)) WITHOUT ROWID;
        CREATE TABLE inventory(game TEXT NOT NULL, user TEXT NOT NULL, item TEXT NOT NULL,
          quantity INTEGER NOT NULL CHECK(quantity>0), PRIMARY KEY(game,user,item)) WITHOUT ROWID;
        CREATE TABLE orders(game TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('buy','claim')),
          user TEXT NOT NULL, wallet TEXT NOT NULL, what TEXT NOT NULL, amount TEXT NOT NULL, network TEXT NOT NULL,
          hash TEXT NOT NULL, lastValid TEXT NOT NULL, signature TEXT,
          status TEXT NOT NULL CHECK(status IN ('open','sent','done','failed','expired')),
          at INTEGER NOT NULL, took TEXT NOT NULL CHECK(json_valid(took)), PRIMARY KEY(game,id));
        CREATE INDEX orders_user ON orders(game,user,status,at);
        CREATE INDEX orders_cleanup ON orders(game,status,at);
        CREATE INDEX orders_rewards ON orders(game,at) WHERE kind='claim';
        CREATE INDEX orders_totals ON orders(game,kind,what) WHERE status='done';
      `);
      importLegacy(db, dir);
      db.exec('PRAGMA user_version=1');
    });
    open.set(dir, db);
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

export function closeGameData(dir = dataDir()) {
  open.get(dir)?.close();
  open.delete(dir);
}
