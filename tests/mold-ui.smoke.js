// Headless smoke for the #/mold 阴阳模稿视窗：node tests/mold-ui.smoke.js
// 桩 DOM + Proxy 2D context，加载真实 app.js 路由与 moldPage 控制器，
// 驱动阴阳切换、fp 逆查、故障重演/修复、源件跳转与台账面板。
import assert from 'node:assert/strict';
import { RECORD_SERIAL } from '../src/mold/serial.js';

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

const CANVAS_SIZE = {
  'main-canvas': [720, 620],
  'scale-1': [300, 240],
  'scale-2': [300, 240],
  'section-canvas': [320, 120],
  'mold-front-canvas': [760, 250],
  'mold-paper-canvas': [760, 250],
  'mold-engine-canvas': [760, 430],
};

const elements = {};
function el(id) {
  if (!elements[id]) {
    const classes = new Set();
    const [w, h] = CANVAS_SIZE[id] ?? [300, 150];
    const isCanvas = id.includes('canvas');
    elements[id] = {
      id, innerHTML: '', textContent: '', value: '', checked: false,
      className: '', style: {},
      width: isCanvas ? w : undefined,
      height: isCanvas ? h : undefined,
      clientWidth: isCanvas ? w : 0,
      clientHeight: isCanvas ? h : 0,
      classList: {
        toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
        contains: (c) => classes.has(c),
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
      },
      listeners: {},
      addEventListener(_e, fn) { this.listeners[_e] = fn; },
      getContext: () => makeCtx(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: w, height: h }),
      setPointerCapture() {},
    };
  }
  return elements[id];
}

globalThis.document = { getElementById: el };

const winListeners = {};
globalThis.window = {
  devicePixelRatio: 1,
  addEventListener(type, fn) {
    (winListeners[type] ??= []).push(fn);
  },
};
globalThis.location = { hash: '#/mold' };
const rafQueue = [];
globalThis.requestAnimationFrame = (fn) => { rafQueue.push(fn); return 1; };

await import('../src/ui/app.js');

// 路由在导入时已按 #/mold 初始化模稿页
assert.ok(el('page-mold').classList.contains('hidden') === false, '#/mold 应显示模稿页');
assert.ok(el('page-app').classList.contains('hidden'), '#/mold 不应显示旧视窗页');

assert.ok(el('mold-serial-line').innerHTML.includes(RECORD_SERIAL), '序号行写出最终序号');
assert.ok(el('mold-serial-line').innerHTML.includes('2026-12-07T11:53:54.000Z'), '序号行带装配基准时刻');
assert.ok(el('mold-paper-read').innerHTML.includes(RECORD_SERIAL), '纸印读出区显示登记序号');
assert.ok(el('mold-paper-read').innerHTML.includes('白文'), '阴模纸印标注白文极性');

const checksHtml = el('mold-checks').innerHTML;
assert.ok(checksHtml.includes('11/11'), `机械核验应 11/11 通过，实际：${checksHtml.match(/\d+\/\d+/)?.[0]}`);
assert.ok(!checksHtml.includes('✗'), '核验清单不得有失败项');

assert.ok(el('mold-parity').innerHTML.includes('完全相同'), '阴阳正面签名同形');
assert.ok(el('mold-trace').innerHTML.includes('bracket'), '初始阴模逆查命中 bracket');
assert.ok(el('mold-trace').innerHTML.includes('trace-table'), '逆查表格渲染');
assert.ok(el('mold-banner').innerHTML.includes('bracket'), '引擎横幅说明 bracket 旧材料');
assert.ok(el('mold-ledger').innerHTML.includes('MV-'), '台账显示交换令牌');
assert.ok(el('mold-ledger').innerHTML.includes('2026-12-11'), '调换后阴模交期 2026-12-11');
assert.ok(el('mold-ledger').innerHTML.includes('2026-12-09'), '调换后正式编号交期 2026-12-09');
assert.ok(el('mold-ledger').innerHTML.includes('令牌复算'), '台账含令牌复算结论');

// 切到阳模：正面同形、纸印仍读序号，引擎/逆查切到 cylinder 源件
el('mold-variant-yang').listeners.click();
assert.ok(el('mold-variant-yang').classList.contains('active'), '阳模按钮呈激活态');
assert.ok(el('mold-paper-read').innerHTML.includes('阳文'), '阳模纸印标注阳文极性');
assert.ok(el('mold-trace').innerHTML.includes('cylinder'), '阳模逆查命中 cylinder 源件');
assert.ok(el('mold-banner').innerHTML.includes('#/cylinder'), '阳模横幅给出源件路由');

// 切回阴模
el('mold-variant-yin').listeners.click();
assert.ok(el('mold-variant-yin').classList.contains('active'), '阴模按钮呈激活态');
assert.ok(el('mold-trace').innerHTML.includes('bracket'), '切回阴模逆查恢复 bracket');

// 重演错件故障：旧阴影被沿用，诊断出 240 条 cylinder 缺失边
el('mold-faulty-btn').listeners.click();
assert.ok(el('mold-banner').innerHTML.includes('cylinder'), '故障横幅点名 cylinder');
assert.ok(el('mold-banner').innerHTML.includes('240'), '故障横幅给出缺失新阴影边数 240');
assert.ok(el('mold-trace').innerHTML.includes('错件源'), '逆查面板给出错件诊断');
assert.ok(el('mold-trace').innerHTML.includes('cylinder'), '诊断面板含 cylinder 错件源');

// 修复：撤错件，阴模带旧材料继续
el('mold-fix-btn').listeners.click();
assert.ok(el('mold-banner').innerHTML.includes('试冲阴模带着 bracket 旧材料继续'), '修复横幅说明旧材料继续');
assert.ok(el('mold-trace').innerHTML.includes('diagnosis-box ok'), '修复后诊断为干净状态');

// 源件定位按钮改写 hash（真实浏览器会触发 hashchange 进入对应视窗）
el('mold-goto-cylinder').listeners.click();
assert.equal(globalThis.location.hash, '#/cylinder', '阳模源件按钮跳转 #/cylinder');
el('mold-goto-bracket').listeners.click();
assert.equal(globalThis.location.hash, '#/bracket', '阴模旧材料按钮跳转 #/bracket');

// 派发 hashchange，验证 app 路由在三个页面间切换并可回到模稿页（幂等重渲）
for (const fn of winListeners.hashchange ?? []) fn();
assert.ok(el('page-mold').classList.contains('hidden'), '进入 #/bracket 后模稿页隐藏');
assert.ok(!el('page-app').classList.contains('hidden'), '进入 #/bracket 后技术插图视窗显示');

globalThis.location.hash = '#/mold';
for (const fn of winListeners.hashchange ?? []) fn();
assert.ok(!el('page-mold').classList.contains('hidden'), '回到 #/mold 后模稿页显示');
assert.ok(el('mold-serial-line').innerHTML.includes(RECORD_SERIAL), '重复进入模稿页仍渲染序号');

// 驱动几帧 app 动画循环（模稿页下不应触发旧视窗重算）
for (let i = 0; i < 3; i++) {
  const fn = rafQueue.shift();
  if (fn) fn(16 * (i + 1));
}

console.log('mold UI smoke test passed — #/mold 路由、阴阳切换、fp 逆查、故障/修复、源件跳转全部 headless 运行');
