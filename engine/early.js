// Runs before anything else in the frame, and so before any game code.
// WebRTC is not covered by the CSP (connect-src 'none' does not stop it), so its constructors are removed for
// good. A child frame cannot hand them back: it is another opaque origin, and Trusted Types (see server/csp.ts)
// stops game code from writing a srcdoc frame of its own. XSLT is removed because it can build elements from
// attributes without passing Trusted Types.
['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCIceTransport', 'RTCIceGatherer', 'XSLTProcessor'].forEach(function (name) {
  Object.defineProperty(window, name, { value: undefined, configurable: false, writable: false });
});
// Collects errors until the engine can report them.
window.__genie = { status: 'loading', errors: [], frames: 0, ready: false, early: [] };
(function () {
  function catcher(e) {
    var g = window.__genie;
    if (g.report) g.report(e);
    else { g.early.push(e); g.status = 'error'; g.errors.push(('' + ((e && e.message) || e)).slice(0, 500)); }
  }
  window.addEventListener('error', function (e) { catcher(e.error || e.message || 'script failed to load'); });
  window.addEventListener('unhandledrejection', function (e) { catcher(e.reason || 'unhandled rejection'); });
})();
