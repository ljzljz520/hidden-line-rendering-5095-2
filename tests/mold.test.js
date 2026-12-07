// 「序号冲印的阴阳模稿」性质测试：node tests/mold.test.js
// 覆盖：登记序号来源、七段码纸印往返、镜像陷阱、阴阳正面同形、
// 换模旧阴影失效、错件逆查、台账交期调换与额度不可返还、PNG 输出。
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  RECORD_SERIAL, RECORD_COMMIT_EPOCH, assertValidSerial, reversedSerialString,
} from '../src/mold/serial.js';
import { layoutSerial, mirrorLayout, decodeLayout, layoutSignature2D } from '../src/mold/glyphs.js';
import { buildMoldDraft, yinYangFrontParity, frontProjectionSignature } from '../src/mold/moldDraft.js';
import { MoldSession } from '../src/mold/session.js';
import { buildSourceRegistry, traceDashedEdges, diagnoseProof } from '../src/mold/trace.js';
import { buildBracket } from '../src/geometry/models.js';
import { buildCylinderPlate } from '../src/geometry/models.js';
import { combineMeshes } from '../src/geometry/mesh.js';
import { encodePng, Raster } from '../src/mold/png.js';
import {
  createMissionLedger, applyYinDeliverySwap, finalizeLedgerVerification,
  consumeLastYinSlotForDefinitiveStamp, swapToken,
} from '../src/mold/ledger.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok - ${name}`);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('登记序号等于仓库记录提交信息且符合 UUID 格式', () => {
  const gitSubject = execSync('git log -1 --format=%s', { cwd: root }).toString().trim();
  assert.equal(gitSubject, RECORD_SERIAL);
  assert.equal(assertValidSerial(RECORD_SERIAL), RECORD_SERIAL);
  assert.equal(RECORD_COMMIT_EPOCH, 1796644434);
});

test('七段码排版可解码回原序号（纸印往返）', () => {
  const layout = layoutSerial(RECORD_SERIAL);
  assert.equal(decodeLayout(layout), RECORD_SERIAL);
  assert.equal(layout.strokes.length, 163); // 36 字符的七段笔画总数
});

test('模面镜像排版：正向直读失败，按镜像段翻回得到整串逆序陷阱读法', () => {
  const canonical = layoutSerial(RECORD_SERIAL);
  const die = mirrorLayout(canonical);
  assert.throws(() => decodeLayout(die), /无法解码/);
  assert.equal(decodeLayout(die, { unmirror: true }), reversedSerialString(RECORD_SERIAL));
  // 再镜像一次 = 纸印，恢复正向序号
  assert.equal(decodeLayout(mirrorLayout(die)), RECORD_SERIAL);
});

test('阴模与阳模在正面正投影下 2D 边签名完全相同（正面预览同形）', () => {
  const yin = buildMoldDraft({ serial: RECORD_SERIAL, mode: 'yin' });
  const yang = buildMoldDraft({ serial: RECORD_SERIAL, mode: 'yang' });
  const parity = yinYangFrontParity(yin, yang);
  assert.ok(parity.equal, '阴阳正面投影边签名应逐边相等');
  assert.equal(parity.yinEdges, parity.yangEdges);
  assert.equal(
    layoutSignature2D(yin.dieLayout),
    layoutSignature2D(yang.dieLayout),
  );
  assert.equal(frontProjectionSignature(yin.mesh), frontProjectionSignature(yang.mesh));
  // 两版纸印都读出同一序号
  assert.equal(decodeLayout(yin.paperLayout), RECORD_SERIAL);
  assert.equal(decodeLayout(yang.paperLayout), RECORD_SERIAL);
});

test('局部换模后旧阴影缓存必须失效，重算结果跟随当前网格', () => {
  const session = new MoldSession({ serial: RECORD_SERIAL, variant: 'yin', materialKey: 'bracket' });
  const first = session.computeProjection();
  const firstFps = new Set(first.edges.map((e) => e.meta.fp));
  assert.ok(session.shadowCache);

  session.swapLocalInsert('cylinder');
  assert.equal(session.shadowCache, null, '换模瞬间应清空阴影缓存');
  const swapped = session.computeProjection();
  assert.notEqual(swapped, first);
  const registry = buildSourceRegistry();
  const cylinderFps = new Set(buildCylinderPlate().edges.map((e) => e.fp));
  const swappedFps = new Set(swapped.edges.map((e) => e.meta.fp));
  let hasCylinder = false;
  for (const fp of cylinderFps) if (swappedFps.has(fp)) hasCylinder = true;
  assert.ok(hasCylinder, '换入圆柱错件后重算的阴影应包含圆柱边指纹');
  assert.ok(swapped.edges.length > first.edges.length);

  // 处置：撤错件，试冲阴模带旧材料继续 —— 阴影区间与首次旧材料逐区间一致
  session.revertToOldMaterial();
  const continued = session.computeProjection();
  const same = JSON.stringify(continued.edges.map((e) => e.hiddenSet)) ===
    JSON.stringify(first.edges.map((e) => e.hiddenSet));
  assert.ok(same, '回到 bracket 旧材料后阴影必须与原结果一致');
  assert.ok(!continued.edges.some((e) => cylinderFps.has(e.meta.fp)), '旧材料继续时不得残留圆柱件');
  assert.ok(session.events.some((e) => e.type === 'local-insert-swap' && e.staleShadowCleared));
  assert.ok(session.events.some((e) => e.type === 'revert-to-old-material'));
  void firstFps;
});

test('隐线虚线 fp 逆查：阴模命中 bracket 旧材料，阳模命中 cylinder 源件', () => {
  const registry = buildSourceRegistry();
  const yin = new MoldSession({ serial: RECORD_SERIAL, materialKey: 'bracket' });
  const yinResult = yin.computeProjection();
  const yinTrace = traceDashedEdges(yinResult, registry);
  assert.ok(yinTrace.length > 0);
  assert.deepEqual([...new Set(yinTrace.map((d) => d.source?.sampleKey))], ['bracket']);

  const yang = new MoldSession({
    serial: RECORD_SERIAL, variant: 'yang', materialKey: 'cylinder',
    view: { azim: 0.7, elev: 0.4 },
  });
  const yangResult = yang.computeProjection();
  const yangTrace = traceDashedEdges(yangResult, registry);
  assert.ok(yangTrace.length > 0, '圆柱视角应存在虚线边');
  assert.deepEqual([...new Set(yangTrace.map((d) => d.source?.sampleKey))], ['cylinder']);
  assert.ok(yangTrace.some((d) => d.source.label.includes('端面圆')));
});

test('故障出样诊断能从错件逆查出 cylinder 误换，修复后诊断干净', () => {
  const registry = buildSourceRegistry();
  const yin = new MoldSession({ serial: RECORD_SERIAL, materialKey: 'bracket' });
  const staleShadow = yin.computeProjection();
  const faultyMesh = combineMeshes('故障出样', [buildBracket(), buildCylinderPlate()]);
  const faulty = diagnoseProof({
    currentMesh: faultyMesh,
    shadowResult: staleShadow,
    manifest: { allowedSources: ['bracket'] },
    registry,
  });
  assert.equal(faulty.ok, false);
  assert.ok(faulty.wrongSources.includes('cylinder'));
  assert.ok(faulty.wrongPartEdges.length > 0);
  assert.ok(faulty.missingShadowCount > 0, '换模后未重算应表现为缺失新阴影');

  const fixed = new MoldSession({ serial: RECORD_SERIAL, materialKey: 'bracket' });
  fixed.swapLocalInsert('cylinder');
  fixed.computeProjection();
  fixed.revertToOldMaterial();
  const result = fixed.computeProjection();
  const ok = diagnoseProof({
    currentMesh: fixed.cachedMesh,
    shadowResult: result,
    manifest: { allowedSources: ['bracket'] },
    registry,
  });
  assert.equal(ok.ok, true, ok.summary);
});

test('台账：交期调换可复算核验、幂等；阴模额度不可返还，末时段用完即止', () => {
  const ledger = createMissionLedger(RECORD_SERIAL);
  const yin = ledger.orders.find((o) => o.id === '试冲阴模');
  const official = ledger.orders.find((o) => o.id === '正式编号');
  assert.equal(yin.deliveryDate, '2026-12-09');
  assert.equal(official.deliveryDate, '2026-12-11');
  assert.equal(yin.quotaRemaining, 1);
  assert.equal(yin.quotaRefundable, false);

  const r1 = applyYinDeliverySwap(ledger);
  assert.equal(r1.changed, true);
  assert.equal(yin.deliveryDate, '2026-12-11');
  assert.equal(official.deliveryDate, '2026-12-09');
  assert.equal(ledger.dateSwap.token, swapToken({
    serial: RECORD_SERIAL, yinDate: '2026-12-11', officialDate: '2026-12-09',
  }));
  const r2 = applyYinDeliverySwap(ledger);
  assert.equal(r2.changed, false, '重复执行不得再次调换');

  consumeLastYinSlotForDefinitiveStamp(ledger, 'mold-job/out/paper-final.png');
  assert.equal(yin.quotaUsed, 2);
  assert.equal(yin.quotaRemaining, 0);
  assert.throws(() => consumeLastYinSlotForDefinitiveStamp(ledger, 'x'), /无剩余时段/);
  // 已用额度没有返还路径：事件记录保留两条且均 refundable=false
  assert.equal(yin.quotaEvents.length, 2);
  assert.ok(yin.quotaEvents.every((e) => e.refundable === false));

  const verification = finalizeLedgerVerification(ledger, RECORD_SERIAL);
  assert.equal(verification.serialMatches, true);
  assert.equal(verification.swapTokenOk, true);
  assert.equal(verification.quota.remaining, 0);
  assert.equal(ledger.orientationCheck.verified, true);

  assert.equal(ledger.assemblyDatum.handoverTimeIso, '2026-12-07T11:53:54.000Z');
});

test('PNG 编码器产出合法 RGBA PNG，光栅化不报错', () => {
  const raster = new Raster(16, 16, [255, 255, 255, 255]);
  raster.line(2, 8, 14, 8, 3, [20, 24, 31]);
  raster.fillRect(4, 4, 12, 12, [158, 34, 28]);
  const buf = encodePng(16, 16, raster.px);
  assert.ok(buf.length > 8);
  assert.equal(buf.subarray(0, 8).toString('latin1'), '\x89PNG\r\n\x1a\n');
  assert.equal(buf.toString('ascii', 12, 16), 'IHDR');
  assert.ok(buf.includes(Buffer.from('IEND')));
});

console.log(`\n${passed} mold tests passed`);
