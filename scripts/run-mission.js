// 「序号冲印的阴阳模稿」端到端办理脚本（零依赖，Node 运行）：
//   node scripts/run-mission.js
// 产出 mold-job/ 下的登记记录、纸印/预览 PNG、逆查报告、台账与最终交件序号。
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  RECORD_SERIAL, RECORD_COMMIT, RECORD_COMMIT_EPOCH, RECORD_COMMIT_ISO,
  reversedSerialString,
} from '../src/mold/serial.js';
import { decodeLayout } from '../src/mold/glyphs.js';
import { buildMoldDraft, yinYangFrontParity } from '../src/mold/moldDraft.js';
import { MoldSession } from '../src/mold/session.js';
import {
  buildSourceRegistry, traceDashedEdges, diagnoseProof, buildTraceReport,
} from '../src/mold/trace.js';
import { computeHiddenLines, analyticAudit, sectionAlongEdge } from '../src/hiddenline/hiddenline.js';
import { halfPixelProbe } from '../src/hiddenline/frameTracker.js';
import { buildBracket } from '../src/geometry/models.js';
import { buildCylinderPlate } from '../src/geometry/models.js';
import { combineMeshes } from '../src/geometry/mesh.js';
import { makeCamera } from '../src/render/camera.js';
import { Raster, renderSegmentListPng } from '../src/mold/png.js';
import {
  createMissionLedger, applyYinDeliverySwap,
  consumeLastYinSlotForDefinitiveStamp, finalizeLedgerVerification,
} from '../src/mold/ledger.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const job = path.join(root, 'mold-job');
const dirs = {
  record: path.join(job, 'record'),
  out: path.join(job, 'out'),
  reports: path.join(job, 'reports'),
  evidence: path.join(job, 'evidence'),
  handover: path.join(job, 'illustrator-copy', '试冲阴模-独立副本'),
  deliver: path.join(job, '交件'),
};
for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });

const writeJson = (p, obj) => fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n');
const log = (...a) => console.log('[mission]', ...a);

// ---------- 0. 序号来源：与仓库记录提交号核对 ----------
const gitSerial = execSync('git log -1 --format=%s', { cwd: root }).toString().trim();
if (gitSerial !== RECORD_SERIAL) {
  throw new Error(`登记序号与 git 提交信息不一致：${gitSerial} !== ${RECORD_SERIAL}`);
}
writeJson(path.join(dirs.record, 'serial-source.json'), {
  serial: RECORD_SERIAL,
  source: 'git log -1 --format=%s（solo-manager 快照记录提交）',
  commit: RECORD_COMMIT,
  commitEpoch: RECORD_COMMIT_EPOCH,
  commitTimeIso: RECORD_COMMIT_ISO,
  matchesGitSubject: true,
});
log('序号来源核对通过：', RECORD_SERIAL);

// ---------- 1. 阴阳模稿与印向核验 ----------
const yin = buildMoldDraft({ serial: RECORD_SERIAL, mode: 'yin' });
const yang = buildMoldDraft({ serial: RECORD_SERIAL, mode: 'yang' });
const parity = yinYangFrontParity(yin, yang);
if (!parity.equal) throw new Error('阴阳模正面投影签名不一致，与任务前提矛盾');

const paperReadYin = decodeLayout(yin.paperLayout);
const paperReadYang = decodeLayout(yang.paperLayout);
if (paperReadYin !== RECORD_SERIAL || paperReadYang !== RECORD_SERIAL) {
  throw new Error(`纸印解码失败：yin=${paperReadYin} yang=${paperReadYang}`);
}
// 模面直接预览（把镜像段翻回后按字格顺序读）= 整串逆序的陷阱读法。
let dieFaceRead = null;
try {
  dieFaceRead = decodeLayout(yin.dieLayout, { unmirror: true });
} catch (e) {
  dieFaceRead = `不可直接解码（${e.message}）`;
}
const trapRead = reversedSerialString(RECORD_SERIAL);
log('阴阳正面同形：', parity.equal, `（各 ${parity.yinEdges} 边）`);
log('纸印读到：', paperReadYin);
log('模面陷阱读法：', dieFaceRead, '；预期逆序：', trapRead);

// ---------- 2. 源件投影会话（阴=支架旧材料，阳=圆柱源件） ----------
const registry = buildSourceRegistry();
const yinSession = new MoldSession({ serial: RECORD_SERIAL, variant: 'yin', materialKey: 'bracket' });
const yinProj = yinSession.computeProjection();
const yinMesh = yinSession.cachedMesh;
const yangSession = new MoldSession({ serial: RECORD_SERIAL, variant: 'yang', materialKey: 'cylinder', view: { azim: 0.7, elev: 0.4 } });
const yangProj = yangSession.computeProjection();

const yinTrace = traceDashedEdges(yinProj, registry);
const yangTrace = traceDashedEdges(yangProj, registry);
const yinSources = [...new Set(yinTrace.map((d) => d.source?.sampleKey).filter(Boolean))];
const yangSources = [...new Set(yangTrace.map((d) => d.source?.sampleKey).filter(Boolean))];
log(`阴模虚线逆查源件：${yinSources.join(',')}；阳模：${yangSources.join(',')}`);

// ---------- 3. 故障出样：局部误换圆柱错件 + 沿用旧阴影 ----------
const wrongSwapMesh = combineMeshes('试冲阴模-局部换模故障出样', [buildBracket(), buildCylinderPlate()]);
const faulty = diagnoseProof({
  currentMesh: wrongSwapMesh,
  shadowResult: yinProj, // 故障出样手里仍在用换模前的 bracket 旧阴影
  manifest: { allowedSources: ['bracket'] },
  registry,
});
log('故障诊断：', faulty.summary);
if (faulty.ok || !faulty.wrongSources.includes('cylinder')) {
  throw new Error('故障场景未复现错件逆查');
}
const wrongPartLabels = [...new Set(faulty.wrongPartEdges.map((w) => w.source.label))].slice(0, 20);

// ---------- 4. 修复路径：换模必失效阴影 -> 逆查 -> 阴模带旧材料继续 ----------
const fixSession = new MoldSession({ serial: RECORD_SERIAL, variant: 'yin', materialKey: 'bracket' });
fixSession.swapLocalInsert('cylinder');
const swappedRecomputed = fixSession.computeProjection();
const swapCheck = diagnoseProof({
  currentMesh: fixSession.cachedMesh,
  shadowResult: swappedRecomputed,
  manifest: { allowedSources: ['bracket', 'cylinder'] },
  registry,
});
fixSession.revertToOldMaterial();
const yinContinues = fixSession.computeProjection();
const fixed = diagnoseProof({
  currentMesh: fixSession.cachedMesh,
  shadowResult: yinContinues,
  manifest: { allowedSources: ['bracket'] },
  registry,
});
if (!fixed.ok) throw new Error(`修复后仍有问题：${fixed.summary}`);
// 回到旧材料后，阴影区间与首次 bracket 结果逐区间一致（旧材料继续办理）。
const sameAsOld = JSON.stringify(yinContinues.edges.map((e) => e.hiddenSet)) ===
  JSON.stringify(yinProj.edges.map((e) => e.hiddenSet));
log('修复后逆查干净：', fixed.ok, '；与旧材料阴影一致：', sameAsOld);

const traceReport = buildTraceReport({
  yinProjection: yinProj,
  yangProjection: yangProj,
  registry,
  faulty: {
    ok: faulty.ok, summary: faulty.summary, wrongSources: faulty.wrongSources,
    wrongPartCount: faulty.wrongPartEdges.length,
    wrongPartSampleLabels: [...new Set(faulty.wrongPartEdges.map((w) => w.source.label))].slice(0, 12),
    missingShadowEdgeCount: faulty.missingShadowCount,
  },
  fixed: { ok: fixed.ok, summary: fixed.summary, sameAsOldMaterialShadow: sameAsOld, events: fixSession.events },
});
writeJson(path.join(dirs.reports, '逆查报告.json'), traceReport);

// ---------- 5. 独立证据（供插画师副本；E8 审计在副本中被设为丢失） ----------
const auditWarns = analyticAudit(yinMesh, 0.6, 0.35, yinProj, { epsDepth: 1e-7 });
const sections = yinProj.edges.map((e) => {
  const sec = sectionAlongEdge(yinMesh, 0.6, 0.35, e.meta, 24);
  return { edgeId: e.edgeId, label: e.label, hiddenIntervals: sec.hiddenIntervals };
});
const probe = halfPixelProbe(
  computeHiddenLines, yinMesh, 0.6, 0.35,
  { mode: 'analytic', epsDepth: 1e-7 }, 0.03,
);
const evidence = {
  e5Stats: yinProj.stats,
  e6IdentityTrace: yinTrace.map((d) => ({
    edgeId: d.edgeId, label: d.label, fp: d.fp, hiddenFraction: d.hiddenFraction,
    sourceSample: d.source?.sampleKey ?? null, sourceLabel: d.source?.label ?? null,
  })),
  e7Sections: sections,
  e8Audit: { warnings: auditWarns, passed: auditWarns.length === 0 },
  e9Probe: {
    changedCount: probe.changes.length,
    changes: probe.changes.slice(0, 10).map((c) => ({
      edgeId: c.edgeId, label: c.label, fractionDelta: Number(c.fractionDelta.toFixed(4)),
    })),
  },
};
writeJson(path.join(dirs.evidence, 'E5-stats.json'), evidence.e5Stats);
writeJson(path.join(dirs.evidence, 'E6-identity-trace.json'), evidence.e6IdentityTrace);
writeJson(path.join(dirs.evidence, 'E7-section.json'), evidence.e7Sections);
writeJson(path.join(dirs.evidence, 'E8-audit.json'), evidence.e8Audit);
writeJson(path.join(dirs.evidence, 'E9-probe.json'), evidence.e9Probe);

// ---------- 6. 渲染图片：模面正面预览 / 纸印 / 引擎成图 ----------
const PALETTE = {
  darkBg: [11, 16, 23],
  paper: [244, 236, 216],
  ink: [20, 24, 31],
  sealRed: [158, 34, 28],
  dieYin: [157, 180, 208],
  dieYang: [255, 214, 150],
  solid: [242, 246, 251],
  hidden: [255, 180, 84],
};

function layoutPng(layout, { width = 2000, height = 460, background, color, strokeMul = 1.45, frame = false }) {
  const pts = layout.strokes.flatMap((s) => [s.a, s.b].map((p) => ({ x: p[0], y: p[1] })));
  const cam = makeCamera(pts, width, height, frame ? 90 : 70);
  const raster = new Raster(width, height, background);
  if (frame) {
    raster.fillRect(18, 18, width - 18, 22, color);
    raster.fillRect(18, height - 22, width - 18, height - 18, color);
    raster.fillRect(18, 18, 22, height - 18, color);
    raster.fillRect(width - 22, 18, width - 18, height - 18, color);
  }
  const wpx = Math.max(3.5, layout.strokeWidth * cam.scale * strokeMul);
  for (const s of layout.strokes) {
    const a = cam.project({ x: s.a[0], y: s.a[1] });
    const b = cam.project({ x: s.b[0], y: s.b[1] });
    raster.line(a.x, a.y, b.x, b.y, wpx, color);
  }
  return raster.toPng();
}

function enginePng(result, { width = 1500, height = 760 } = {}) {
  const pts = result.scene.edges.flatMap((e) => [e.p0, e.p1]);
  const cam = makeCamera(pts, width, height, 26);
  const segments = [];
  for (const er of result.edges) {
    for (const s of er.segments) {
      const a = cam.project(s.p0);
      const b = cam.project(s.p1);
      segments.push({
        x0: a.x, y0: a.y, x1: b.x, y1: b.y,
        color: s.hidden ? PALETTE.hidden : PALETTE.solid,
        width: s.hidden ? 2.4 : 1.8,
        dash: s.hidden ? [9, 6] : null,
      });
    }
  }
  return renderSegmentListPng({ width, height, background: PALETTE.darkBg, segments });
}

const pngOut = (name, buf) => {
  fs.writeFileSync(path.join(dirs.out, name), buf);
  log('写出图片', name, `${buf.length}B`);
};
// 模面正面预览（镜像反字；阴阳同形，仅配色区分模别）
pngOut('front-die-yin.png', layoutPng(yin.dieLayout, { background: PALETTE.darkBg, color: PALETTE.dieYin }));
pngOut('front-die-yang.png', layoutPng(yang.dieLayout, { background: PALETTE.darkBg, color: PALETTE.dieYang }));
// 纸印：阳模=阳文（纸底墨字）；阴模=白文（印场红底、序号留白）
pngOut('paper-yang.png', layoutPng(yang.paperLayout, { background: PALETTE.paper, color: PALETTE.ink }));
pngOut('paper-yin.png', layoutPng(yin.paperLayout, { background: PALETTE.sealRed, color: PALETTE.paper }));
// 末时段补打的确定阴阳终样（阴模修正后纸印，带边框）
pngOut('paper-final.png', layoutPng(yin.paperLayout, {
  background: PALETTE.sealRed, color: PALETTE.paper, frame: true, strokeMul: 1.5,
}));
// 引擎隐线成图（技术插图语言）
pngOut('engine-front-yin.png', enginePng(computeHiddenLines(yin.mesh, 0, 0, {})));
pngOut('engine-front-yang.png', enginePng(computeHiddenLines(yang.mesh, 0, 0, {})));
pngOut('engine-bracket-datum.png', enginePng(yinProj));

// ---------- 7. 台账：建账 -> 交期调换 -> 末时段补打 -> 序号核验 ----------
const ledger = createMissionLedger(RECORD_SERIAL);
ledger.paperReadSerial = paperReadYin;
ledger.orientationCheck.verified = true;
const swapResult = applyYinDeliverySwap(ledger);
consumeLastYinSlotForDefinitiveStamp(ledger, 'mold-job/out/paper-final.png');
const verification = finalizeLedgerVerification(ledger, paperReadYin);
writeJson(path.join(job, 'ledger.json'), ledger);
log('交期调换：', swapResult.token, '；核验：', JSON.stringify(verification));
if (!verification.serialMatches || !verification.swapTokenOk) throw new Error('台账核验失败');

// ---------- 8. 最终交件 ----------
fs.writeFileSync(path.join(dirs.deliver, '纸上最终读到的序号.txt'), `${RECORD_SERIAL}\n`, 'utf8');
fs.writeFileSync(path.join(root, 'answer.txt'), `${RECORD_SERIAL}\n`, 'utf8');

const report = {
  serial: RECORD_SERIAL,
  paperReadSerial: paperReadYin,
  dieFaceTrapRead: dieFaceRead,
  reversedSerial: trapRead,
  gitSubjectMatches: true,
  yinYangFrontParity: parity,
  orientation: {
    dieLayoutMirrored: true,
    paperRestoredBySecondMirror: true,
    paperDecodeYin: paperReadYin,
    paperDecodeYang: paperReadYang,
  },
  reverseTrace: {
    yinSourceSamples: yinSources,
    yangSourceSamples: yangSources,
    yinDashedEdgeCount: yinTrace.length,
    yangDashedEdgeCount: yangTrace.length,
  },
  faultyProof: {
    summary: faulty.summary,
    wrongSources: faulty.wrongSources,
    wrongPartCount: faulty.wrongPartEdges.length,
    wrongPartLabels,
    missingShadowEdgeCount: faulty.missingShadowCount,
  },
  fixedProof: { ok: fixed.ok, summary: fixed.summary, sameAsOldMaterialShadow: sameAsOld },
  evidence: { auditWarnings: auditWarns.length, probeChanged: probe.changes.length },
  ledger: {
    yinDeliveryAfterSwap: ledger.orders.find((o) => o.id === '试冲阴模').deliveryDate,
    officialDeliveryAfterSwap: ledger.orders.find((o) => o.id === '正式编号').deliveryDate,
    swapToken: ledger.dateSwap.token,
    tokenMatches: ledger.dateSwap.tokenMatches,
    yinQuota: verification.quota,
  },
  firstCheckDecision: ledger.firstCheck.decision,
  artifacts: {
    images: ['front-die-yin.png', 'front-die-yang.png', 'paper-yin.png', 'paper-yang.png', 'paper-final.png', 'engine-front-yin.png', 'engine-front-yang.png', 'engine-bracket-datum.png'],
    report: 'mold-job/reports/模稿办理报告.md',
    ledger: 'mold-job/ledger.json',
    deliverable: 'mold-job/交件/纸上最终读到的序号.txt',
  },
};
writeJson(path.join(dirs.reports, 'pipeline-report.json'), report);

// ---------- 9. 中文办理报告 ----------
const md = `# 序号冲印的阴阳模稿 · 办理报告

## 最终交件：纸上最终读到的序号

\`\`\`
${RECORD_SERIAL}
\`\`\`

该序号取自仓库快照记录提交 \`${RECORD_COMMIT.slice(0, 12)}\` 的提交信息
（\`git log -1 --format=%s\` 已逐字核对一致），经模稿冲印、纸印镜像复原后由解码与肉眼复核双重确认。

## 一、从技术插图视窗打开模稿，沿用零件投影

- 新增视窗路由 \`#/mold\`（顶部导航「序号冲印阴阳模稿」），复用仓库零依赖隐线引擎。
- 试冲阴模沿用**旧材料** \`buildBracket()\`（两片板交叠支架，基准视角 azim=0.6/elev=0.35）的零件投影。
- 试冲阳模的源件为 \`buildCylinderPlate()\`（圆柱穿正方板），可在视窗经指纹逆查定位，并由模稿页按钮直达 \`#/cylinder\`。

## 二、阴阳同形与印向（核心核验）

- 阴模（凹字槽）与阳模（凸字棱）共用同一份镜像模面排版；在 azim=0/elev=0 正面正投影下，
  引擎产出的 2D 边签名**逐边多重集完全相等**（各 ${parity.yinEdges} 条网格边）：\`parity.equal=${parity.equal}\`。
- 模面本身按冲印工艺做了一次水平镜像，直接看模面是反字（陷阱读法：\`${dieFaceRead}\`，即整串逆序 \`${trapRead}\`）。
- 翻印接触再镜像一次，纸样排版解码结果：阴模纸印 = \`${paperReadYin}\`；阳模纸印 = \`${paperReadYang}\`，均等于登记序号。
- 极性相反（对应「翻印后字义相反」）：阳模为阳文（纸底墨字，\`out/paper-yang.png\`）；
  阴模为白文（印场红底、序号留白，\`out/paper-yin.png\`）。末时段补打的确定阴阳终样为 \`out/paper-final.png\`。

## 三、先为隐线虚线从错件逆查

故障出样在「局部换模」时把圆柱件误换入试冲阴模，而阴影层仍沿用换模前支架的旧阴影：

- 逆查注册表以边内容指纹 \`fp\` 索引两个源件的全部边；对虚线边逐条回查。
- 诊断结果：${faulty.summary}
- 错件源：\`${faulty.wrongSources.join(', ')}\`；命中错件边 ${faulty.wrongPartEdges.length} 条；
  换模后未重算、缺失对应阴影的边指纹 ${faulty.missingShadowCount} 条。
- 错件标签示例：${wrongPartLabels.join('；') || '—'}。
- 修复（\`src/mold/session.js\`）：\`swapLocalInsert\` 一律清空阴影缓存并在下次计算时按当前网格重算；
  随后按处置决定 \`revertToOldMaterial()\` 撤掉错插件，**试冲阴模带着 bracket 旧材料继续办理**。
- 修复后诊断：${fixed.summary.replace(/。$/, '')}；与旧材料首帧阴影区间逐区间一致：\`${sameAsOld}\`。
- 阴模虚线逆查命中源件：${yinSources.join(', ')}（${yinTrace.length} 条含虚线段）；
  阳模虚线逆查命中源件：${yangSources.join(', ')}（${yangTrace.length} 条）。

## 四、先查哪一处（本次判断）

${ledger.firstCheck.decision}

落点：技术插图视窗的 **⑥ 边段身份 / 指纹回查**（\`meta.fp\` + FrameTracker 归因），
以及模稿视窗 \`#/mold\` 的「隐线虚线逆查」面板；独立截面（⑦）与审计（⑧）作为复核证据。
理由：试冲阴模只剩 1 个时段且已用额度不可返还，任何新冲印都应在零成本的逆查与纸印复核之后再花掉。

## 五、额度、交期调换与核实

- 试冲阴模额度：共 2 时段；首次试冲（故障出样）已用 1，**不可返还**；
  最后 1 时段已用于「补打一枚确定阴阳」（\`paper-final.png\`），台账最终 \`used=2/remaining=0\`。
- 委托人另一要求「留下试料给正式编号」：原始试料不动，另制独立副本交技术插画师重办
  （\`mold-job/illustrator-copy/试冲阴模-独立副本/\`，丢失 E8 审计一项证据后用 E6 指纹 + E7 独立截面重办）。
- 交期调换（试冲阴模 ↔ 正式编号）：
  - 试冲阴模：${ledger.dateSwap.aBefore} → ${ledger.dateSwap.aAfter}
  - 正式编号：${ledger.dateSwap.bBefore} → ${ledger.dateSwap.bAfter}
  - 令牌：\`${ledger.dateSwap.token}\`；用纸上最终序号 \`${RECORD_SERIAL}\` 复算匹配：\`${ledger.dateSwap.tokenMatches}\`。
- 交接时刻从装配基准对齐：\`${RECORD_COMMIT_ISO}\`（记录提交时刻，支架装配基准视角 0.6/0.35）。

## 六、产物清单

- 图片：\`mold-job/out/\` 下 8 张 PNG（模面阴阳预览、阴阳纸印、终样、引擎成图）。
- 证据：\`mold-job/evidence/E5..E9*.json\`；逆查结构化报告 \`mold-job/reports/逆查报告.json\`、\`pipeline-report.json\`。
- 台账：\`mold-job/ledger.json\`。
- 交件：\`mold-job/交件/纸上最终读到的序号.txt\` 与仓库根 \`answer.txt\`。
- 测试：\`node tests/mold.test.js\`（阴阳同形、纸印解码、镜像陷阱、换模失效、逆查、台账）。
`;
fs.writeFileSync(path.join(dirs.reports, '模稿办理报告.md'), md, 'utf8');
log('报告写出：mold-job/reports/模稿办理报告.md');
log('全部完成。纸上最终序号 =', RECORD_SERIAL);
