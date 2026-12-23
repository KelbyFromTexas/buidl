// Runs in the live page (see server/live.ts). The studio talks to it by messages; it talks to the room.
// It is given a room and a random member id, never a name, an account or a wallet.
(() => {
  const { app, key, endpoint } = document.body.dataset;
  const tell = (type, data) => parent.postMessage({ live: 1, type, ...data }, app);
  let room = null; // the joined room
  let wanted = 0; // counts joins, so a slow old one is dropped
  let me = {};

  // Everything about a person is one field: the service counts each field as a message.
  const show = () => room?.me.set('s', JSON.stringify(me));
  function people(state) {
    const list = [];
    for (const [id, p] of Object.entries(state?.entities?.players ?? {}).slice(0, 40)) {
      if (id === room?.sessionId) continue;
      try {
        const { m, at, on } = JSON.parse(p.s);
        list.push({ id, member: m, at, on });
      } catch { /* has not said who they are yet */ }
    }
    tell('people', { list });
  }
  async function join(name, member) {
    const turn = ++wanted;
    const old = room;
    room = null;
    me = { m: member, at: me.at, on: me.on };
    old?.leave();
    if (!name) return;
    try {
      const r = await MP.join({ key, room: name, endpoint, apiUrl: endpoint.replace(/^ws/, 'http') });
      if (turn !== wanted) return void r.leave();
      room = r;
      r.onState((s) => { if (r === room) people(s); });
      r.on('say', (d) => r === room && tell('say', { member: d?.m, text: d?.t }));
      r.on('saved', () => r === room && tell('saved', {}));
      r.onDisconnect(() => r === room && tell('status', { on: false }));
      r.onReconnect(() => { if (r === room) { show(); tell('status', { on: true }); } });
      show();
      tell('status', { on: true });
    } catch (e) {
      if (turn === wanted) tell('status', { on: false, failed: true });
      console.warn('live room:', e?.message);
    }
  }
  addEventListener('message', ({ source, origin, data }) => {
    if (source !== parent || origin !== app || data?.live !== 1) return;
    if (data.type === 'join') join(data.room, data.member);
    else if (data.type === 'at') { me = { ...me, at: data.at, on: data.on }; show(); }
    else if (data.type === 'say') room?.send('say', { m: me.m, t: data.text });
    else if (data.type === 'saved') room?.send('saved', {});
  });
  tell(typeof MP === 'undefined' ? 'status' : 'ready', typeof MP === 'undefined' ? { on: false, failed: true } : {});
})();
