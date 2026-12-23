// The frame's entry module. An external file on purpose: the frame's CSP has no nonce, so nothing
// game code can read out of the page (or out of a CSP violation event) lets it load other scripts.
import { boot } from './client.js';

const { appOrigin, gameUrl } = document.body.dataset;
boot({ appOrigin, gameUrl }).catch((e) => window.__genie.report(e));
