// Headless Chrome on Windows can fence the real mouse into its hidden window when a page locks the pointer.
// Every test browser that shows a game gets this, so the lock is only pretended.
export const NO_POINTER_LOCK = `{
  // The game is told the lock worked, so it plays as it would for a person; the browser never asks Windows.
  let held = null;
  const change = (element) => { held = element; document.dispatchEvent(new Event('pointerlockchange')); };
  Object.defineProperty(Document.prototype, 'pointerLockElement', { configurable: true, get: () => held });
  Element.prototype.requestPointerLock = function () { return Promise.resolve().then(() => change(this)); };
  Document.prototype.exitPointerLock = () => { if (held) change(null); };
}`;
