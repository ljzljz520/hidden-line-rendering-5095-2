// Headless smoke test: stub DOM + Canvas, load the UI controller and verify
// the full render/audit/probe path runs without throwing. Run with:
//   node tests/ui.smoke.js
import { SAMPLES } from '../src/geometry/models.js';

function makeCtx() {
  return new Proxy({}, {
    get(t, prop) {
      if (prop === 'measureText') return () => ({ width: 10 });
      if (prop === 'getContext') return () => makeCtx();
      return typeof prop === 'string' ? (..._args) => {} : undefined;
    },
    set() { return true; },
  });
}
function makeCanvas() {
  return {
    width: 720, height: 620, clientWidth: 720, clientHeight: 620,
    style: {}, getContext: () => makeCtx(),
    addEventListener() {}, setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  };
}
const elements = {};
function el(id) {
  if (!elements[id]) {
    const classes = new Set();
    elements[id] = {
      id, innerHTML: '', textContent: '', value: '', checked: false,
      className: '', style: {}, canvas: id.includes('canvas') ? makeCanvas() : null,
      classList: {
        toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
        contains: (c) => classes.has(c),
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
      },
      listeners: {},
      addEventListener(_e, fn) { this.listeners[_e] = fn; },
      getContext: () => makeCtx(),
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
      setPointerCapture() {},
    };
  }
  return elements[id];
}
globalThis.document = {
  getElementById: el,
};
globalThis.window = {
  addEventListener() {}, devicePixelRatio: 1,
};
globalThis.location = { hash: '#/bracket' };
const rafQueue = [];
globalThis.requestAnimationFrame = (fn) => { rafQueue.push(fn); return 1; };

await import('../src/ui/app.js');

// Drive a few frames and sample switches
for (let i = 0; i < 5; i++) {
  const fn = rafQueue.shift();
  if (fn) fn(16 * (i + 1));
}
// switch to cylinder via hash
globalThis.location.hash = '#/cylinder';
globalThis.window.addEventListener; // hashchange handled by app listener
// directly invoke route by dispatching through stored listener is not exposed;
// instead re-import path is cached — exercise recompute via controls
const modeSel = el('mode-select');
modeSel.value = 'tolerance';
modeSel.listeners.change({ target: { value: 'tolerance' } });
modeSel.value = 'naive';
modeSel.listeners.change({ target: { value: 'naive' } });
const eps = el('eps-depth');
eps.listeners.input({ target: { value: '-2' } });
const half = el('half-px');
half.checked = true;
half.listeners.change({ target: { checked: true } });
el('step-btn').listeners.click();
el('reset-btn').listeners.click();

const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
assert(el('stats').innerHTML.includes('轮廓边总数'), 'stats rendered');
assert(el('audit').innerHTML.length > 0, 'audit rendered');
assert(el('probe').innerHTML.length > 0, 'probe rendered');
assert(SAMPLES.cylinder.build().edges.length > 0, 'cylinder sample builds');
console.log('UI smoke test passed — render/audit/probe/controls all ran headless');
