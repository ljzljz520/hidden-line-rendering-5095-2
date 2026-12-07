// Technical illustration workbench controller.
import { SAMPLES } from '../geometry/models.js';
import {
  computeHiddenLines, analyticAudit, sectionAlongEdge, projectMesh,
} from '../hiddenline/hiddenline.js';
import { FrameTracker, halfPixelProbe } from '../hiddenline/frameTracker.js';
import { renderScene, renderScale, renderSectionStrip, pickAt, COLORS } from './render.js';
import { initMoldPage } from './moldPage.js';

const $ = (id) => document.getElementById(id);
const state = {
  sampleKey: 'bracket',
  mode: 'analytic',
  azim: 0.6,
  elev: 0.35,
  epsDepth: 1e-7,
  mergeTol: 0,
  halfPx: false,
  showSection: true,
  playing: true,
  mesh: null,
  result: null,
  cam: null,
  selectedFp: null,
  tracker: new FrameTracker(),
  sections: [],
};

const HALF_PX_WORLD = 0.03; // 半像素对应的世界位移（孔口前移量）

function currentOpts() {
  return {
    mode: state.mode,
    epsDepth: state.epsDepth,
    mergeTol: state.mergeTol,
    halfPxWorld: state.halfPx ? HALF_PX_WORLD : 0,
  };
}

function loadSample(key) {
  state.sampleKey = key;
  state.mesh = SAMPLES[key].build();
  state.tracker = new FrameTracker();
  state.selectedFp = null;
  $('sample-title').textContent = SAMPLES[key].title;
  $('sample-note').textContent = SAMPLES[key].note;
  $('sample-select').value = key;
  recompute();
}

function recompute() {
  const opts = currentOpts();
  state.result = computeHiddenLines(
    state.mesh, state.azim, state.elev, opts
  );
  state.tracker.push(state.result, { halfPx: opts.halfPxWorld });
  // 独立截面：对每条边跑视线射线，与 2D 引擎完全独立
  state.sections = state.result.edges.map((e) =>
    sectionAlongEdge(state.mesh, state.azim, state.elev, e.meta, 24)
  );
  renderAll();
}

function renderAll() {
  const main = $('main-canvas');
  state.cam = renderScene(main, state.result);
  renderScale($('scale-1'), state.result, 1);
  renderScale($('scale-2'), state.result, 2);
  if (state.showSection) renderSectionStrip($('section-canvas'), state.sections);
  else {
    const ctx = $('section-canvas').getContext('2d');
    ctx.clearRect(0, 0, 320, 120);
  }
  renderStats();
  renderAudit();
  renderProbe();
  if (state.selectedFp) renderIdentity(state.selectedFp);
}

function renderStats() {
  const s = state.result.stats;
  const slotCount = state.result.edges.filter((e) =>
    e.label.includes('狭槽') || e.label.includes('端面圆')).length;
  $('stats').innerHTML = `
    <div>轮廓边总数<br><b>${s.edgeCount}</b></div>
    <div>含虚线段的边<br><b>${s.dashedEdges}</b></div>
    <div>完全隐藏<br><b>${s.fullyHidden}</b></div>
    <div>多段遮挡边<br><b>${s.splitEdges}</b></div>
    <div>虚线占比<br><b>${(s.hiddenRatio * 100).toFixed(1)}%</b></div>
    <div>槽/截面轮廓<br><b>${slotCount}</b></div>`;
}

function renderAudit() {
  const warns = analyticAudit(
    state.mesh, state.azim, state.elev, state.result, { epsDepth: state.epsDepth }
  );
  const ul = $('audit');
  if (!warns.length) {
    ul.innerHTML = '<li class="ok">✓ 解析交点审计通过：无漏画实线、无共面假断笔</li>';
    return;
  }
  ul.innerHTML = warns.slice(0, 12).map((w) => {
    const icon = w.kind === 'swallowed-slot' ? '吞槽'
      : w.kind === 'false-break' ? '假断笔' : '深度翻转';
    return `<li class="warn">⚠ [${icon}] ${w.label}<br><span class="muted">${w.detail}</span></li>`;
  }).join('');
}

function renderProbe() {
  const probe = halfPixelProbe(
    computeHiddenLines, state.mesh, state.azim, state.elev,
    { ...currentOpts(), halfPxWorld: 0 }, HALF_PX_WORLD
  );
  const box = $('probe');
  if (!probe.changes.length) {
    box.className = 'probe muted';
    box.textContent = '孔口前移半像素后，没有边的实/虚分段发生变化。';
    return;
  }
  box.className = 'probe';
  box.innerHTML = `孔口前移半像素使 <b style="color:${COLORS.warn}">${probe.changes.length}</b> 条边分段变化：<br>` +
    probe.changes.slice(0, 5).map((c) => {
      const d = state.tracker.diff(c.edgeId);
      const reason = d ? d.reason : 'n/a';
      const reasonText = reason === 'depth-flip' ? '深度翻转'
        : reason === 'segmentation' ? '分段变化' : reason;
      return `<span class="muted">${c.label}</span> → <b style="color:${COLORS.hidden}">${reasonText}</b> (Δ=${c.fractionDelta.toFixed(3)})`;
    }).join('<br>');
}

function renderIdentity(fp) {
  const er = state.result.edges.find((e) => e.meta.fp === fp);
  if (!er) return;
  const d = state.tracker.diff(er.edgeId);
  const reasonText = !d ? '首帧，无历史'
    : d.reason === 'depth-flip' ? '深度翻转（孔口/容差类深度扰动）'
    : d.reason === 'segmentation' ? '分段变化（区间边界移动）'
    : '本帧无变化';
  const segList = er.segments.map((s) =>
    `<li>${s.hidden ? '<span class="tag">虚线</span>' : '<span class="tag solid">实线</span>'} t∈[${s.t0.toFixed(3)}, ${s.t1.toFixed(3)}]</li>`
  ).join('');
  $('identity').innerHTML = `
    <b>${er.label}</b><br>
    <span class="muted">指纹 ${er.meta.fp.slice(0, 24)}… · id ${er.edgeId}</span><br>
    遮挡区间：${er.hiddenSet.length ? er.hiddenSet.map((v) => `[${v[0].toFixed(2)},${v[1].toFixed(2)}]`).join(' ') : '无（整条实线）'}<br>
    虚线跳变归因：<b>${reasonText}</b>
    <ul style="margin:6px 0 0;padding-left:16px">${segList}</ul>`;
}

// ---------- 交互 ----------

function bindControls() {
  $('sample-select').addEventListener('change', (e) => {
    location.hash = `#/${e.target.value}`;
  });
  $('mode-select').addEventListener('change', (e) => {
    state.mode = e.target.value;
    recompute();
  });
  $('eps-depth').addEventListener('input', (e) => {
    state.epsDepth = Math.pow(10, parseFloat(e.target.value));
    $('eps-val').textContent = state.epsDepth.toExponential(1);
    recompute();
  });
  $('merge-tol').addEventListener('input', (e) => {
    state.mergeTol = parseFloat(e.target.value);
    $('tol-val').textContent = state.mergeTol.toFixed(3);
    recompute();
  });
  $('half-px').addEventListener('change', (e) => {
    state.halfPx = e.target.checked;
    recompute();
  });
  $('show-section').addEventListener('change', (e) => {
    state.showSection = e.target.checked;
    renderAll();
  });
  $('play-btn').addEventListener('click', () => {
    state.playing = !state.playing;
    $('play-btn').textContent = state.playing ? '暂停转动' : '开始转动';
  });
  $('step-btn').addEventListener('click', () => {
    state.azim += 0.12;
    recompute();
  });
  $('reset-btn').addEventListener('click', () => {
    state.azim = 0.6; state.elev = 0.35;
    recompute();
  });

  // 拖拽旋转正投影模型
  const canvas = $('main-canvas');
  let dragging = false, last = null;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true; last = [e.clientX, e.clientY];
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - last[0], dy = e.clientY - last[1];
    last = [e.clientX, e.clientY];
    state.azim += dx * 0.01;
    state.elev = Math.max(-1.45, Math.min(1.45, state.elev + dy * 0.01));
    recompute();
  });
  canvas.addEventListener('pointerup', () => { dragging = false; });
  canvas.addEventListener('click', (e) => {
    const rect = canvas.getBoundingClientRect();
    const hit = pickAt(canvas, state.result, state.cam,
      e.clientX - rect.left, e.clientY - rect.top);
    if (hit) {
      state.selectedFp = state.result.edges.find((x) => x.edgeId === hit.edgeId).meta.fp;
      renderIdentity(state.selectedFp);
    }
  });
}

function tick() {
  if (state.playing && currentPageIsApp()) {
    state.azim += 0.006;
    recompute();
  }
  requestAnimationFrame(tick);
}

function currentPageIsApp() {
  return !$('page-app').classList.contains('hidden');
}

function route() {
  const hash = location.hash || '#/home';
  const isMold = hash.startsWith('#/mold');
  const isApp = hash.startsWith('#/bracket') || hash.startsWith('#/cylinder');
  $('page-home').classList.toggle('hidden', isApp || isMold);
  $('page-app').classList.toggle('hidden', !isApp);
  $('page-mold').classList.toggle('hidden', !isMold);
  if (isMold) {
    initMoldPage();
  } else if (hash.startsWith('#/cylinder')) {
    loadSample('cylinder');
  } else if (hash.startsWith('#/bracket')) {
    loadSample('bracket');
  }
}

function fillHome() {
  const b = SAMPLES.bracket.build();
  $('home-facts').innerHTML = `
    <li>板A：带矩形通槽的水平薄板，顶点 ${b.vertices.length} 个、三角形 ${b.tris.length / 3} 个、轮廓边 ${b.edges.length} 条</li>
    <li>板B：竖直薄板，宽度比槽窄，两侧各留 0.1 真缝隙；中段穿槽、上段抬起</li>
    <li>三角形部位标签：<code>face 大面</code> · <code>wall 外侧壁</code> · <code>aperture 孔口壁</code> · <code>solid 实体面</code></li>
    <li>所有尺寸为代码内字面量，两次构建的顶点/三角形 JSON 完全一致（见测试第 1 条）</li>`;
  $('home-acceptance').innerHTML = `
    <li><b>① 技术插图视窗</b>：实线=可见边段，橙色虚线=隐藏边段，紫色=狭槽/截面轮廓，同边虚线相位连续</li>
    <li><b>②③ 两种出图比例</b>：同一解析分段在 1× 与 2× 下渲染，分段不随像素比例改变</li>
    <li><b>④ 控制与载入</b>：切换素材、精确/容差/逐交点三种模式、深度容差、孔口半像素前移</li>
    <li><b>⑤ 分段统计</b>：边数、虚线边、完全隐藏、多段遮挡、虚线占比实时量化</li>
    <li><b>⑥ 边段身份</b>：点击任意边段，按指纹回查并把虚线跳变归为深度翻转或分段变化</li>
    <li><b>⑦ 独立截面</b>：视线射线（与 2D 裁剪独立的代码路径）给出的实交区间条带</li>
    <li><b>⑧ 解析交点审计</b>：用独立截面查漏实线、识别被容差吞掉的真槽与共面假断笔</li>
    <li><b>⑨ 半像素探针</b>：孔口前移半像素后，报告分段变化的边及跳变成因</li>
    <li>设定「边中段被薄板挡住」时，成图只把中间遮挡区间画虚，两端保持实线（测试第 9 条）</li>`;
}

window.addEventListener('hashchange', route);
fillHome();
bindControls();
route();
requestAnimationFrame(tick);
