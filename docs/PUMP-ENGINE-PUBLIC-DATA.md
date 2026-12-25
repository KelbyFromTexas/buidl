# Research and public internet data

Research in Genie and runtime data are intentionally separate. Neither relaxes the game sandbox, runs downloaded code, proxies arbitrary URLs, uploads private data or downloads unreviewed art.

## Creator research

Open the Studio menu and choose **Search the web** after configuring the operator's `BRAVE_SEARCH_API_KEY` and `GENIE_WEB_SEARCH_ENABLED=1`. Follow the provider's quota and terms. A separate per-process cap (GENIE_WEB_SEARCH_DAILY_LIMIT, default 100 per UTC day, maximum 1000) and two concurrent searches limit provider costs; set provider-side spend limits for cross-instance protection. Genie accepts an explicit public topic on its first line, for example:

```text
Search the web for: orbital mechanics and lunar gravity
Build an educational lunar rover level that illustrates the findings.
```

If the second line is omitted, Genie shows bounded source excerpts, source links and retrieval date and makes **no game revision**. Search-backed building uses the normal testing and budget flow. Source excerpts are untrusted reference data, not verified full pages or instructions. Search sends only the short explicitly entered query, not game code, attached assets, histories, account metadata, player location or credentials. Operator search charges depend on their configured provider; there is no separate player search billing. No search is attempted for ordinary wishes, no cache reuse for research-backed generation and no learned addon saved from research.

## Runtime SDK

A game can show named public facts while running. For example:

```js
let publicFact = 'Public information unavailable.';
export default {
  setup(world) {
    world.data.get('encyclopedia',{topic:'Saturn'}).then(r=>{
      if(r.ok) publicFact = r.data.description + '\n' + r.attribution.name + ' · ' + r.attribution.license + '\n' + r.attribution.url + '\nRetrieved ' + new Date(r.fetchedAt).toISOString();
      world.hud.text('fact',publicFact,'top-left');
    });
  },
  update() {}
};
```

This example uses the default encyclopedia source (English Wikipedia). Link/identify the article and CC BY-SA attribution when displaying extracted text; normalized excerpts are indicated. Weather is off unless `PUBLIC_DATA_SOURCES=encyclopedia,weather` is configured by an eligible operator; the public Open-Meteo endpoint has usage conditions ([terms](https://open-meteo.com/en/terms), [data license](https://open-meteo.com/en/license)). Do not enable on a commercial deployment without a suitable authorized service arrangement. Set `PUBLIC_DATA_SOURCES=` to turn off all runtime access.

Public results have bounded typed fields, `fetchedAt`, `expiresAt` (Unix milliseconds), source and attribution. Named sources have fixed HTTPS host/path and validated parameters; the server refuses redirects, private/reserved IPs, oversized/malformed bodies and foreign origins. It resolves and pins a public IPv4 with TLS hostname verification, never forwards browser auth cookies, raw tokens or client IP to the source. Access checks use the admitted game/revision and authenticated or authorized public player. Requests are capped per game, IP, account and provider, cached, and time-limited. Offline/preview/headless/staged operation fails closed. External facts are presentation data, not a trusted multiplayer authority or a currency/score source.

Sources can be extended only by adding an audited source with a fixed allowlisted host/path, typed parameters, capped data, suitable terms, attribution and tests. Do not add generic `fetch(url)`, proxy browsing, model tool execution, remote code or unrestricted URL loading.
