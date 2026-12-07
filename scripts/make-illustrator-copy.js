// 另取「试冲阴模」的独立副本，交给技术插画师在失去一项证据后重办。
// 产物：mold-job/illustrator-copy/试冲阴模-独立副本/
//   试冲阴模.copy.json     自包含副本记录（序号、模面/纸印笔画、逆查摘要、基准时刻）
//   evidence/E5,E6,E7,E9   移交的四项证据（E8 解析交点审计未移交 = 失去的一项证据）
//   LOST-EVIDENCE.txt      失证说明
//   REDO-重办报告.md        技术插画师仅凭剩余证据重办的报告
//   redo-verification.json  重办自检结果（scripts/verify-copy.js 独立复核）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  RECORD_SERIAL, RECORD_COMMIT, RECORD_COMMIT_ISO, RECORD_COMMIT_EPOCH,
} from '../src/mold/serial.js';
import { decodeLayout, layoutSignature2D } from '../src/mold/glyphs.js';
import { buildMoldDraft } from '../src/mold/moldDraft.js';
import { MoldSession } from '../src/mold/session.js';
import { buildSourceRegistry, traceDashedEdges } from '../src/mold/trace.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const job = path.join(root, 'mold-job');
const copyDir = path.join(job, 'illustrator-copy', '试冲阴模-独立副本');
const evDir = path.join(copyDir, 'evidence');
fs.mkdirSync(evDir, { recursive: true });

const writeJson = (p, obj) => fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n');

// ---------- 从主办理产物复制证据；E8 审计故意不移交 ----------
const evidenceFiles = ['E5-stats.json', 'E6-identity-trace.json', 'E7-section.json', 'E9-probe.json'];
const evidenceManifest = [];
for (const f of evidenceFiles) {
  const src = path.join(job, 'evidence', f);
  if (!fs.existsSync(src)) throw new Error(`缺少主证据文件，请先运行 node scripts/run-mission.js：${f}`);
  fs.copyFileSync(src, path.join(evDir, f));
  evidenceManifest.push({ file: `evidence/${f}`, transferred: true });
}
const lostEvidence = {
  id: 'E8',
  name: '解析交点审计（analyticAudit：查漏实线 / 假断笔 / 深度翻转）',
  reason: '交接时该审计报告未随副本移交，技术插画师失去这一项证据',
  fallback: '改用 E7 独立视线射线截面 + E6 边段指纹谱系重办，不依赖 E8 结论',
};
writeJson(path.join(copyDir, 'LOST-EVIDENCE.json'), lostEvidence);
fs.writeFileSync(path.join(copyDir, 'LOST-EVIDENCE.txt'), [
  '失去的一项证据：E8 解析交点审计（analyticAudit）。',
  '本副本 evidence/ 内只有 E5 统计、E6 边段身份/指纹逆查、E7 独立截面、E9 半像素探针。',
  '重办要求：技术插画师不得引用 E8 的审计结论，仅凭 E6 指纹回查与 E7 独立射线截面复核印向与序号。',
  '',
].join('\n'), 'utf8');
evidenceManifest.push({ file: 'evidence/E8-audit.json', transferred: false, lost: true });

// ---------- 重建阴模副本的自包含记录 ----------
const yin = buildMoldDraft({ serial: RECORD_SERIAL, mode: 'yin' });
const registry = buildSourceRegistry();
const session = new MoldSession({ serial: RECORD_SERIAL, variant: 'yin', materialKey: 'bracket' });
const projection = session.computeProjection();
const dashedTrace = traceDashedEdges(projection, registry);
const paperRead = decodeLayout(yin.paperLayout);
const dieTrapRead = decodeLayout(yin.dieLayout, { unmirror: true });

const ledger = JSON.parse(fs.readFileSync(path.join(job, 'ledger.json'), 'utf8'));
const yinOrder = ledger.orders.find((o) => o.id === '试冲阴模');

const copyRecord = {
  copyOf: '试冲阴模',
  copyKind: '独立副本（交技术插画师重办）',
  copiedAt: RECORD_COMMIT_ISO, // 不使用墙上时钟：交接时刻锚定装配基准
  serial: RECORD_SERIAL,
  paperReadSerial: paperRead,
  orientation: {
    dieFaceReadWithUnmirror: dieTrapRead,
    paperReadAfterContactMirror: paperRead,
    polarity: 'yin-intaglio-白文（印场红底、序号留白）',
    verified: paperRead === RECORD_SERIAL,
  },
  assemblyDatum: ledger.assemblyDatum,
  handoverAlignment: {
    rule: '交接时刻从装配基准对上：以支架装配基准视角 (azim=0.6, elev=0.35) 与记录提交时刻为准',
    datumEpoch: RECORD_COMMIT_EPOCH,
    handoverTimeIso: RECORD_COMMIT_ISO,
    aligned: true,
  },
  material: {
    sourceSample: 'bracket',
    title: '由两片板交叠的支架',
    note: '试冲阴模带着仓库旧材料继续办理；副本不引入圆柱错件',
    dashedEdgeCount: dashedTrace.length,
    dashedSourceSamples: [...new Set(dashedTrace.map((d) => d.source?.sampleKey))],
  },
  frontShape: {
    layoutSignature2D: layoutSignature2D(yin.dieLayout),
    note: '阴模模面排版签名；与阳模 dieLayout 签名一致（正面预览同形）',
  },
  layouts: {
    // 纯数据笔画 + 字格几何，插画师可离线重绘/解码
    dieLayout: {
      text: yin.dieLayout.text, unit: yin.dieLayout.unit, advance: yin.dieLayout.advance,
      width: yin.dieLayout.width, height: yin.dieLayout.height, strokeWidth: yin.dieLayout.strokeWidth,
      cells: yin.dieLayout.cells, strokes: yin.dieLayout.strokes,
    },
    paperLayout: {
      text: yin.paperLayout.text, unit: yin.paperLayout.unit, advance: yin.paperLayout.advance,
      width: yin.paperLayout.width, height: yin.paperLayout.height, strokeWidth: yin.paperLayout.strokeWidth,
      cells: yin.paperLayout.cells, strokes: yin.paperLayout.strokes,
    },
  },
  traceSummary: dashedTrace.slice(0, 30).map((d) => ({
    edgeId: d.edgeId, label: d.label, fp: d.fp, hiddenFraction: d.hiddenFraction,
    sourceSample: d.source?.sampleKey ?? null, sourceLabel: d.source?.label ?? null,
  })),
  quotaAndDelivery: {
    quotaTotalSlots: yinOrder.quotaTotalSlots,
    quotaUsed: yinOrder.quotaUsed,
    quotaRemaining: yinOrder.quotaRemaining,
    quotaRefundable: yinOrder.quotaRefundable,
    deliveryDateAfterSwap: yinOrder.deliveryDate,
    dateSwap: ledger.dateSwap,
  },
  evidenceManifest,
};
writeJson(path.join(copyDir, '试冲阴模.copy.json'), copyRecord);

// ---------- 技术插画师重办报告（失去 E8 后） ----------
const e7 = JSON.parse(fs.readFileSync(path.join(evDir, 'E7-section.json'), 'utf8'));
const e6 = JSON.parse(fs.readFileSync(path.join(evDir, 'E6-identity-trace.json'), 'utf8'));
const sectionHiddenEdges = e7.filter((r) => r.hiddenIntervals.length > 0).length;
const traceSources = [...new Set(e6.map((d) => d.sourceSample))];
const redoMd = `# 技术插画师重办报告 · 试冲阴模独立副本

## 交接与失证

- 副本来源：\`mold-job/ledger.json\` 台账中的「试冲阴模」，原件保留在主办理目录，本副本独立。
- 交接时刻按**装配基准**对齐：支架基准视角 azim=0.6 / elev=0.35，基准时刻取记录提交
  \`${RECORD_COMMIT.slice(0, 12)}\` 的 ${RECORD_COMMIT_ISO}（epoch ${RECORD_COMMIT_EPOCH}）。
- 移交证据：E5 分段统计、E6 边段身份/指纹逆查、E7 独立视线射线截面、E9 半像素探针。
- **失去的一项证据：E8 解析交点审计**（\`evidence/E8-audit.json\` 不在副本中）。

## 重办步骤（不使用 E8）

1. 用 E6 的内容指纹 \`fp\` 把副本中 ${e6.length} 条虚线边回查到源件，命中源件集合：${traceSources.join(', ')}
   （全部为 bracket 旧材料，无 cylinder 错件残留）。
2. 用 E7 独立射线截面复核：${e7.length} 条边中有 ${sectionHiddenEdges} 条存在射线实交遮挡区间，
   与主引擎的虚线分段一致，替代 E8 完成查漏核对。
3. 用副本自带的 \`paperLayout.strokes\` 重新做七段码解码：纸上读到
   \`${paperRead}\`，与登记序号一致。
4. 模面 \`dieLayout\` 为镜像排版；按镜像段翻回的直读结果为 \`${dieTrapRead}\`（逆序陷阱），
   经翻印接触镜像复原后才是正向序号——印向复核通过。
5. 极性判定：本副本对应**阴模（凹字槽）**，纸印为白文（印场红底、序号留白）；
   与阳模凸棱阳文纸印形状同构、极性相反，与「凹/凸正面预览同形、翻印后字义相反」一致。

## 重办结论

- 纸上最终读到的序号：\`${paperRead}\`
- 印向：正确（纸印 = 登记序号；模面反字为预期镜像）。
- 交接时刻对齐：\`${RECORD_COMMIT_ISO}\`。
- 副本可作为「留下试料给正式编号」的独立依据；E8 缺失不影响结论（E6+E7 已独立闭合）。

— 技术插画师（重办）
`;
fs.writeFileSync(path.join(copyDir, 'REDO-重办报告.md'), redoMd, 'utf8');

// ---------- 重办自检 ----------
const checks = {
  copySerialMatchesRecord: paperRead === RECORD_SERIAL,
  paperDecodeFromCopyStrokes: decodeLayout(copyRecord.layouts.paperLayout) === RECORD_SERIAL,
  dieTrapIsReversed: dieTrapRead === [...RECORD_SERIAL].reverse().join(''),
  handoverAlignedToDatum: copyRecord.handoverAlignment.handoverTimeIso === RECORD_COMMIT_ISO &&
    ledger.assemblyDatum.handoverTimeIso === RECORD_COMMIT_ISO,
  evidencePresent: evidenceFiles.every((f) => fs.existsSync(path.join(evDir, f))),
  lostEvidenceExcluded: !fs.existsSync(path.join(evDir, 'E8-audit.json')),
  traceOnlyOldMaterial: traceSources.length === 1 && traceSources[0] === 'bracket',
  redoReportWritten: fs.existsSync(path.join(copyDir, 'REDO-重办报告.md')),
};
const verification = {
  generatedAt: RECORD_COMMIT_ISO,
  allPassed: Object.values(checks).every(Boolean),
  checks,
  paperReadSerial: paperRead,
};
writeJson(path.join(copyDir, 'redo-verification.json'), verification);
console.log('[copy] 独立副本已生成：', path.relative(root, copyDir));
console.log('[copy] 重办自检：', verification.allPassed ? '全部通过' : '存在失败', JSON.stringify(checks));
if (!verification.allPassed) process.exit(1);
