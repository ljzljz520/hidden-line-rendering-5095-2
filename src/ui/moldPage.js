// 「序号冲印的阴阳模稿」视窗控制器（路由 #/mold）。
// 复用仓库零件投影：bracket = 试冲阴模旧材料；cylinder = 试冲阳模源件。
// 纯 Canvas 2D 绘制模面/纸印，隐线画布复用主视窗 renderScene 与同一套 fp 逆查。
import { RECORD_SERIAL, RECORD_COMMIT, RECORD_COMMIT_ISO, reversedSerialString } from '../mold/serial.js';
import { decodeLayout } from '../mold/glyphs.js';
import { buildMoldDraft, yinYangFrontParity } from '../mold/moldDraft.js';
import { MoldSession } from '../mold/session.js';
import { buildSourceRegistry, traceDashedEdges, diagnoseProof } from '../mold/trace.js';
import {
  createMissionLedger, applyYinDeliverySwap, finalizeLedgerVerification,
  consumeLastYinSlotForDefinitiveStamp,
} from '../mold/ledger.js';
import { renderScene } from './render.js';

const $ = (id) => document.getElementById(id);

const state = {
  initialized: false,
  variant: 'yin',
  drafts: null,
  registry: null,
  yinSession: null,
  yangSession: null,
  faultSession: null,
  checks: [],
};

const PALETTE = {
  frontPlate: '#1b2430',
  frontPlateLine: '#3a4a60',
  frontGlyph: '#d8e2f0',
  paperCream: '#f4ead6',
  paperInk: '#20242c',
  sealRed: '#9e221c',
  sealRedDeep: '#7d1a15',
  paperWhite: '#f7ecd7',
};

// ---------- 2D 排版画布（模面 / 纸印） ----------

function drawLayoutCanvas(canvas, layout, { background, glyph, plate = false, seal = false }) {
  const ctx = canvas.getContext('2d');
  const dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);
  const cssW = canvas.clientWidth || canvas.width;
  const cssH = canvas.clientHeight || canvas.height;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, cssW, cssH);

  const pad = seal ? 30 : 42;
  const scale = Math.min((cssW - pad * 2) / layout.width, (cssH - pad * 2) / layout.height);
  const X = (x) => cssW / 2 + x * scale; // 排版已 recenter，坐标以版面中心为原点
  const Y = (y) => cssH / 2 - y * scale;

  if (plate) {
    const pw = (layout.width + 0.9) * scale;
    const ph = (layout.height + 1.1) * scale;
    const rx = cssW / 2 - pw / 2, ry = cssH / 2 - ph / 2;
    ctx.fillStyle = PALETTE.frontPlate;
    ctx.strokeStyle = PALETTE.frontPlateLine;
    ctx.lineWidth = 1.5;
    roundRect(ctx, rx, ry, pw, ph, 10);
    ctx.fill();
    ctx.stroke();
  }
  if (seal) {
    const inset = 18;
    const rx = inset, ry = inset, rw = cssW - inset * 2, rh = cssH - inset * 2;
    ctx.fillStyle = PALETTE.sealRed;
    roundRect(ctx, rx, ry, rw, rh, 12);
    ctx.fill();
    ctx.strokeStyle = PALETTE.sealRedDeep;
    ctx.lineWidth = 6;
    roundRect(ctx, rx + 5, ry + 5, rw - 10, rh - 10, 8);
    ctx.stroke();
  }

  ctx.strokeStyle = glyph;
  ctx.lineWidth = Math.max(2.2, layout.strokeWidth * scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of layout.strokes) {
    ctx.beginPath();
    ctx.moveTo(X(s.a[0]), Y(s.a[1]));
    ctx.lineTo(X(s.b[0]), Y(s.b[1]));
    ctx.stroke();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawFront() {
  const draft = state.drafts[state.variant];
  drawLayoutCanvas($('mold-front-canvas'), draft.dieLayout, {
    background: '#0b1017',
    glyph: PALETTE.frontGlyph,
    plate: true,
  });
  const parity = yinYangFrontParity(state.drafts.yin, state.drafts.yang);
  $('mold-parity').innerHTML =
    `阴阳模面正面 2D 投影签名：<b class="${parity.equal ? 'yes' : 'no'}">${parity.equal ? '完全相同' : '不一致'}</b>` +
    `（阴 ${parity.yinEdges} 边 / 阳 ${parity.yangEdges} 边；笔画排版签名同为 ${draft.dieLayout.strokes.length} 段）`;
}

function drawPaper() {
  const isYin = state.variant === 'yin';
  const layout = state.drafts[state.variant].paperLayout;
  drawLayoutCanvas($('mold-paper-canvas'), layout, isYin
    ? { background: PALETTE.paperCream, glyph: PALETTE.paperWhite, seal: true }
    : { background: PALETTE.paperCream, glyph: PALETTE.paperInk });
  const read = decodeLayout(layout);
  const box = $('mold-paper-read');
  box.innerHTML = isYin
    ? `<span class="paper-serial yin-white">${read}</span><div class="paper-caption">阴模翻印 · 白文： seal-red 印场、序号留白（字义为阴）</div>`
    : `<span class="paper-serial yang-dark">${read}</span><div class="paper-caption">阳模翻印 · 阳文：奶油纸面、深色字棱（字义为阳）</div>`;
}

// ---------- 隐线画布 + fp 逆查面板 ----------

function sourceChip(key) {
  const cls = key === 'cylinder' ? 'src-cylinder' : key === 'bracket' ? 'src-bracket' : '';
  return `<span class="chip ${cls}">${key ?? '未命中'}</span>`;
}

function renderTrace(result, diagnosis = null, bannerHtml = '') {
  const rows = traceDashedEdges(result, state.registry);
  const counts = new Map();
  for (const r of rows) {
    const k = r.source?.sampleKey ?? 'unknown';
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let html = `
    <div class="trace-summary">本帧含虚线边 <b>${rows.length}</b> 条；按内容指纹 fp 逆查源件：
      ${[...counts.entries()].map(([k, n]) => `${sourceChip(k)}×${n}`).join('')}
    </div>`;
  if (bannerHtml) html += `<div class="mold-banner ${diagnosis && !diagnosis.ok ? 'warn' : 'ok'}">${bannerHtml}</div>`;
  if (diagnosis) {
    html += `<div class="diagnosis-box ${diagnosis.ok ? 'ok' : 'warn'}">
      <b>故障诊断（manifest 允许源件：${diagnosis.allowedSources.join(', ')}）</b><br>
      ${diagnosis.summary}
      ${diagnosis.wrongSources.length ? `<br>错件源：${diagnosis.wrongSources.map(sourceChip).join('')}` : ''}
    </div>`;
  }
  html += `
    <table class="trace-table">
      <thead><tr><th>#</th><th>边部位标签</th><th>fp（内容指纹）</th><th>隐藏比</th><th>逆查源件</th></tr></thead>
      <tbody>${rows.slice(0, 12).map((r, i) => `
        <tr>
          <td>${i + 1}</td>
          <td>${r.label}</td>
          <td class="fp">${r.fp.slice(0, 18)}…</td>
          <td>${(r.hiddenFraction * 100).toFixed(1)}%</td>
          <td>${r.source ? `${r.source.sampleKey}<br><span class="muted">${r.source.label}</span>` : '<span class="muted">未命中</span>'}</td>
        </tr>`).join('')}
    </tbody></table>`;
  $('mold-trace').innerHTML = html;
}

function setBanner(html, kind = 'ok') {
  $('mold-banner').innerHTML = `<div class="mold-banner ${kind}">${html}</div>`;
}

function showYinSource() {
  const result = state.yinSession.computeProjection();
  renderScene($('mold-engine-canvas'), result);
  renderTrace(result);
  setBanner('当前引擎画布：<b>试冲阴模 · bracket 仓库旧材料</b> 零件投影（azim=0.6 / elev=0.35）。虚线经 ⑥ 同款 fp 逆查，全部回到 bracket。', 'ok');
}

function showYangSource() {
  const result = state.yangSession.computeProjection();
  renderScene($('mold-engine-canvas'), result);
  renderTrace(result);
  setBanner('当前引擎画布：<b>试冲阳模 · cylinder 圆柱穿正方板</b> 源件投影。点击「到技术插图视窗找阳模源件」可在 #/cylinder 打开同一源件。', 'ok');
}

function replayFault() {
  const staleShadow = state.faultSession.computeProjection(); // 换模前的 bracket 旧阴影
  state.faultSession.swapLocalInsert('cylinder');            // 局部换模误换圆柱，但出样沿用旧阴影
  const diagnosis = diagnoseProof({
    currentMesh: state.faultSession.inputMesh(),
    shadowResult: staleShadow,
    manifest: { allowedSources: ['bracket'] },
    registry: state.registry,
  });
  renderScene($('mold-engine-canvas'), staleShadow); // 画布刻意仍画旧阴影
  const banner = `重演故障：当前网格已误换入 <b>cylinder</b>，出样却沿用 bracket 旧阴影——` +
    `旧阴影残留 ${diagnosis.staleShadowCount} 条、换模后未重算 ${diagnosis.missingShadowCount} 条、错件边 ${diagnosis.wrongPartEdges.length} 条。`;
  renderTrace(staleShadow, diagnosis, banner);
  setBanner(banner, 'warn');
}

function fixAndContinue() {
  state.faultSession.revertToOldMaterial();
  const result = state.faultSession.computeProjection();
  const diagnosis = diagnoseProof({
    currentMesh: state.faultSession.cachedMesh,
    shadowResult: result,
    manifest: { allowedSources: ['bracket'] },
    registry: state.registry,
  });
  renderScene($('mold-engine-canvas'), result);
  const banner = diagnosis.ok
    ? '已从错件逆查处撤下 cylinder，<b>试冲阴模带着 bracket 旧材料继续办理</b>；阴影缓存已失效并重算，虚线区间与首次旧材料逐边一致。'
    : diagnosis.summary;
  renderTrace(result, diagnosis, banner);
  setBanner(banner, diagnosis.ok ? 'ok' : 'warn');
}

// ---------- 右侧核验清单与台账 ----------

function collectChecks() {
  const yin = state.drafts.yin;
  const yang = state.drafts.yang;
  const parity = yinYangFrontParity(yin, yang);
  const checks = [];
  const add = (label, ok, detail = '') => checks.push({ label, ok, detail });

  add('登记序号即仓库记录提交 UUID', RECORD_SERIAL === '6d10d38c-39eb-4d47-abef-318a32be6aeb',
    `${RECORD_COMMIT.slice(0, 12)}… · 基准时刻 ${RECORD_COMMIT_ISO}`);
  add('阴阳正面预览 2D 边签名完全相同', parity.equal && parity.yinEdges === 2952, `${parity.yinEdges}/${parity.yangEdges} 边`);
  add('阴模纸印经二次镜像读出登记序号', decodeLayout(yin.paperLayout) === RECORD_SERIAL, decodeLayout(yin.paperLayout));
  add('阳模纸印经二次镜像读出登记序号', decodeLayout(yang.paperLayout) === RECORD_SERIAL, decodeLayout(yang.paperLayout));
  add('模面直读为逆序陷阱（反字预期）', decodeLayout(yin.dieLayout, { unmirror: true }) === reversedSerialString(RECORD_SERIAL),
    reversedSerialString(RECORD_SERIAL));

  const s = new MoldSession({ serial: RECORD_SERIAL, variant: 'yin', materialKey: 'bracket' });
  const r0 = s.computeProjection();
  add('首次计算后阴影缓存命中', !!s.shadowCache);
  s.swapLocalInsert('cylinder');
  add('局部换模瞬间旧阴影缓存被清空', s.shadowCache === null);
  const rSwap = s.computeProjection();
  const hasCylinder = rSwap.edges.some((e) => state.registry.get(e.meta.fp)?.sampleKey === 'cylinder');
  add('换模重算后的阴影包含 cylinder 指纹', hasCylinder);
  s.revertToOldMaterial();
  const rFix = s.computeProjection();
  const shadowSame = JSON.stringify(rFix.edges.map((e) => e.hiddenSet)) ===
    JSON.stringify(r0.edges.map((e) => e.hiddenSet));
  add('撤回错件后旧材料阴影区间逐边一致', shadowSame);

  const f = new MoldSession({ serial: RECORD_SERIAL, variant: 'yin', materialKey: 'bracket' });
  const stale = f.computeProjection();
  f.swapLocalInsert('cylinder');
  const faulty = diagnoseProof({
    currentMesh: f.inputMesh(), shadowResult: stale,
    manifest: { allowedSources: ['bracket'] }, registry: state.registry,
  });
  add('故障诊断从虚线逆查出 cylinder 错件', !faulty.ok && faulty.wrongSources.includes('cylinder') && faulty.missingShadowCount === 240,
    `缺失新阴影 ${faulty.missingShadowCount} 条`);
  f.revertToOldMaterial();
  const fixedResult = f.computeProjection();
  const fixed = diagnoseProof({
    currentMesh: f.cachedMesh, shadowResult: fixedResult,
    manifest: { allowedSources: ['bracket'] }, registry: state.registry,
  });
  add('修复后诊断干净（无旧阴影残留/无错件）', fixed.ok, fixed.summary);

  state.checks = checks;
  const passed = checks.filter((c) => c.ok).length;
  $('mold-checks').innerHTML =
    `<div class="checks-summary">机械核验 <b class="${passed === checks.length ? 'yes' : 'no'}">${passed}/${checks.length}</b> 通过</div>` +
    `<ul class="mold-check-list">${checks.map((c) =>
      `<li><span class="${c.ok ? 'yes' : 'no'}">${c.ok ? '✓' : '✗'}</span> ${c.label}` +
      (c.detail ? `<div class="muted check-detail">${c.detail}</div>` : '') + '</li>').join('')}</ul>`;
}

function renderLedgerPanel() {
  const ledger = createMissionLedger(RECORD_SERIAL);
  applyYinDeliverySwap(ledger);
  consumeLastYinSlotForDefinitiveStamp(ledger, 'mold-job/out/paper-final.png');
  const verification = finalizeLedgerVerification(ledger, RECORD_SERIAL);
  const orderHtml = ledger.orders.map((o) => `
    <div class="order">
      <b>${o.id}</b> <span class="muted">· ${o.role}</span>
      <div>源件：<code>${o.sourceSample ?? '留存试料'}</code></div>
      <div>交期：<b>${o.deliveryDate}</b>${o.quotaTotalSlots ? ` · 时段 ${o.quotaUsed}/${o.quotaTotalSlots}（剩 ${o.quotaRemaining}，已用不可返还：${o.quotaRefundable ? '否' : '是'}）` : ''}</div>
    </div>`).join('');
  $('mold-ledger').innerHTML = `
    <div class="order">
      序号 <code>${ledger.serial}</code><br>
      装配基准交接时刻：<code>${ledger.assemblyDatum.handoverTimeIso}</code>
    </div>
    ${orderHtml}
    <div class="order">
      交期调换令牌：<span class="token">${ledger.dateSwap.token}</span><br>
      纸上序号核验：<span class="${verification.serialMatches ? 'yes' : 'no'}">${verification.serialMatches ? '匹配' : '不匹配'}</span> ·
      令牌复算：<span class="${verification.swapTokenOk ? 'yes' : 'no'}">${verification.swapTokenOk ? '通过' : '失败'}</span> ·
      阴模末时段后额度：${verification.quota.used}/${verification.quota.used + verification.quota.remaining}
    </div>
    <p class="muted" style="font-size:11.5px">权威台账与全部产物由 <code>node scripts/run-mission.js</code> 写入 <code>mold-job/ledger.json</code>；本面板用同一规则模块在浏览器内复算。</p>`;
}

// ---------- 启动与交互 ----------

function setVariantButtons(variant) {
  $('mold-variant-yin').classList.toggle('active', variant === 'yin');
  $('mold-variant-yang').classList.toggle('active', variant === 'yang');
}

function renderAll() {
  drawFront();
  drawPaper();
  collectChecks();
  renderLedgerPanel();
  setVariantButtons(state.variant);
  if (state.variant === 'yin') showYinSource();
  else showYangSource();
}

function bindEvents() {
  $('mold-variant-yin').addEventListener('click', () => {
    state.variant = 'yin';
    setVariantButtons('yin');
    drawFront();
    drawPaper();
    showYinSource();
  });
  $('mold-variant-yang').addEventListener('click', () => {
    state.variant = 'yang';
    setVariantButtons('yang');
    drawFront();
    drawPaper();
    showYangSource();
  });
  $('mold-goto-bracket').addEventListener('click', () => {
    location.hash = '#/bracket';
  });
  $('mold-goto-cylinder').addEventListener('click', () => {
    location.hash = '#/cylinder';
  });
  $('mold-faulty-btn').addEventListener('click', replayFault);
  $('mold-fix-btn').addEventListener('click', fixAndContinue);
}

export function initMoldPage() {
  if (state.initialized) {
    renderAll();
    return;
  }
  state.initialized = true;
  state.drafts = {
    yin: buildMoldDraft({ serial: RECORD_SERIAL, mode: 'yin' }),
    yang: buildMoldDraft({ serial: RECORD_SERIAL, mode: 'yang' }),
  };
  state.registry = buildSourceRegistry();
  state.yinSession = new MoldSession({ serial: RECORD_SERIAL, variant: 'yin', materialKey: 'bracket' });
  state.yangSession = new MoldSession({
    serial: RECORD_SERIAL, variant: 'yang', materialKey: 'cylinder',
    view: { azim: 0.7, elev: 0.4 },
  });
  state.faultSession = new MoldSession({ serial: RECORD_SERIAL, variant: 'yin', materialKey: 'bracket' });

  const line = $('mold-serial-line');
  if (line) {
    line.innerHTML =
      `<span class="tagline">纸上最终读到的序号（最终交件）</span><b>${RECORD_SERIAL}</b>` +
      `<div class="mold-serial-meta">仓库记录提交 <code>${RECORD_COMMIT}</code> · 装配基准交接时刻 <code>${RECORD_COMMIT_ISO}</code></div>`;
  }
  bindEvents();
  renderAll();
}
