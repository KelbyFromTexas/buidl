// Building together: news from our own server (asked every few seconds, and at once when somebody says they saved),
// and the live layer in its own frame. The live layer is only ever a hint: names, saves and rights come from our server.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type News, type Team } from './api.ts';

const POLL = 8000;
const PLACES = ['play', 'world', 'code'] as const;
export type Place = (typeof PLACES)[number];
export type Here = { id: string; name: string; at: Place; on: string };
export type Said = { key: number; name: string; text: string; mine: boolean };
export type LiveIn = { type: 'ready' } | { type: 'status'; on: boolean } | { type: 'saved' } | { type: 'say'; member: string; text: string }
  | { type: 'people'; list: { member: string; at: Place; on: string }[] };

export const MAX_SAY = 300;
const word = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim().slice(0, max) : '');

/** What comes out of the live frame was written by other people's browsers: only known shapes get through. */
export function parseLive(d: any): LiveIn | null {
  if (typeof d !== 'object' || d === null || d.live !== 1) return null;
  if (d.type === 'ready' || d.type === 'saved') return { type: d.type };
  if (d.type === 'status') return { type: 'status', on: d.on === true };
  if (d.type === 'say') {
    const text = word(d.text, MAX_SAY), member = word(d.member, 10);
    return text && member ? { type: 'say', member, text } : null;
  }
  if (d.type !== 'people' || !Array.isArray(d.list)) return null;
  return { type: 'people', list: d.list.slice(0, 40).flatMap((p: any) => {
    const member = word(p?.member, 10);
    return member ? [{ member, at: PLACES.includes(p.at) ? p.at : 'play', on: word(p.on, 20) }] : [];
  }) };
}

export function useTeam(gameId: string, team: Team | null, shown: number | undefined, finished: number, refresh: () => Promise<void>) {
  const [news, setNews] = useState<(News & { from: number }) | null>(null);
  const [list, setList] = useState<{ member: string; at: Place; on: string }[]>([]);
  const [said, setSaid] = useState<Said[]>([]);
  const [on, setOn] = useState(false);
  const [up, setUp] = useState(0); // counts times the frame came up
  const frame = useRef<HTMLIFrameElement>(null);
  const now = useRef({ team, shown, refresh, key: 0 });
  Object.assign(now.current, { team, shown, refresh });
  const together = !!team && (team.people.length > 1 || !!team.inviteEnds);

  const ask = useCallback(async () => {
    const { shown: from, team: t } = now.current;
    if (from === undefined || !t) return;
    try {
      const n = await api.news(gameId, from);
      setNews({ ...n, from });
      if (n.rev !== now.current.team?.rev) await now.current.refresh();
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) await now.current.refresh(); // no longer a builder
    }
  }, [gameId]);
  useEffect(() => {
    if (!together) return;
    void ask();
    const timer = setInterval(() => { if (!document.hidden) void ask(); }, POLL);
    return () => clearInterval(timer);
  }, [ask, together, shown, finished]);

  const send = useCallback((data: Record<string, unknown>) => frame.current?.contentWindow?.postMessage({ live: 1, ...data }, '*'), []);
  useEffect(() => {
    let wait = 0;
    const hear = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = parseLive(e.data);
      if (m?.type === 'ready') setUp((n) => n + 1);
      else if (m?.type === 'status') { setOn(m.on); if (!m.on) setList([]); }
      else if (m?.type === 'people') setList(m.list);
      else if (m?.type === 'saved') { clearTimeout(wait); wait = window.setTimeout(() => void ask(), 300); }
      else if (m?.type === 'say') {
        const who = now.current.team?.people.find((p) => p.id === m.member);
        if (who) setSaid((old) => [...old, { key: ++now.current.key, name: who.name, text: m.text, mine: false }].slice(-50));
      }
    };
    window.addEventListener('message', hear);
    return () => { clearTimeout(wait); window.removeEventListener('message', hear); };
  }, [ask]);
  const room = team?.room ?? null, me = team?.me;
  useEffect(() => { if (up && room) send({ type: 'join', room, member: me }); }, [up, room, me, send]);

  const here: Here[] = [];
  for (const p of list) {
    const who = team?.people.find((x) => x.id === p.member);
    if (who && who.id !== me && !here.some((h) => h.id === who.id)) here.push({ id: who.id, name: who.name, at: p.at, on: p.on });
  }
  return {
    frame, room, on: on && !!room, here, said, up,
    busy: !!news?.busy,
    /** Set when the server holds another version than the one on screen. */
    news: news && news.from === shown && news.draft !== shown ? news : null,
    at: useCallback((at: Place, key: string) => send({ type: 'at', at, on: key }), [send]),
    saved: useCallback(() => send({ type: 'saved' }), [send]),
    say(text: string) {
      send({ type: 'say', text });
      setSaid((old) => [...old, { key: ++now.current.key, name: 'You', text, mine: true }].slice(-50));
    },
  };
}
export type Together = ReturnType<typeof useTeam>;
