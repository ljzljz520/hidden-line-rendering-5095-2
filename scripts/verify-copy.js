// 独立复核「试冲阴模」插画师副本：node scripts/verify-copy.js
// 不依赖 make-illustrator-copy 的自检结论，重新读副本产物并解码笔画。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { RECORD_SERIAL, RECORD_COMMIT_ISO } from '../src/mold/serial.js';
import { decodeLayout } from '../src/mold/glyphs.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const copyDir = path.join(root, 'mold-job', 'illustrator-copy', '试冲阴模-独立副本');

const failures = [];
const check = (name, cond, detail = '') => {
  console.log(`  ${cond ? 'PASS' : 'FAIL'} - ${name}${detail ? `（${detail}）` : ''}`);
  if (!cond) failures.push(name);
};

const recordPath = path.join(copyDir, '试冲阴模.copy.json');
check('副本记录存在', fs.existsSync(recordPath));
if (!fs.existsSync(recordPath)) {
  console.error('请先运行 node scripts/make-illustrator-copy.js');
  process.exit(1);
}
const record = JSON.parse(fs.readFileSync(recordPath, 'utf8'));

check('副本登记序号 = 仓库记录序号', record.serial === RECORD_SERIAL, record.serial);
check('副本 paperReadSerial = 记录序号', record.paperReadSerial === RECORD_SERIAL, record.paperReadSerial);

// 重新用副本内纯数据笔画解码，不信任副本自检
const decoded = decodeLayout(record.layouts.paperLayout);
check('从副本 paperLayout 笔画独立解码得到最终序号', decoded === RECORD_SERIAL, decoded);

const dieBack = decodeLayout(record.layouts.dieLayout, { unmirror: true });
check('副本模面镜像陷阱读法为整串逆序', dieBack === [...RECORD_SERIAL].reverse().join(''), dieBack);

check('交接时刻对齐装配基准提交时刻',
  record.handoverAlignment?.handoverTimeIso === RECORD_COMMIT_ISO,
  record.handoverAlignment?.handoverTimeIso);
check('台账 assemblyDatum 交接时刻一致',
  record.assemblyDatum?.handoverTimeIso === RECORD_COMMIT_ISO);

for (const f of ['E5-stats.json', 'E6-identity-trace.json', 'E7-section.json', 'E9-probe.json']) {
  check(`移交证据存在：${f}`, fs.existsSync(path.join(copyDir, 'evidence', f)));
}
check('失去的 E8 审计不在副本中', !fs.existsSync(path.join(copyDir, 'evidence', 'E8-audit.json')));
check('失证说明 LOST-EVIDENCE.txt 存在且点名 E8',
  fs.existsSync(path.join(copyDir, 'LOST-EVIDENCE.txt')) &&
  fs.readFileSync(path.join(copyDir, 'LOST-EVIDENCE.txt'), 'utf8').includes('E8'));
check('重办报告存在且写出最终序号',
  fs.existsSync(path.join(copyDir, 'REDO-重办报告.md')) &&
  fs.readFileSync(path.join(copyDir, 'REDO-重办报告.md'), 'utf8').includes(RECORD_SERIAL));

const e6 = JSON.parse(fs.readFileSync(path.join(copyDir, 'evidence', 'E6-identity-trace.json'), 'utf8'));
const sources = [...new Set(e6.map((d) => d.sourceSample))];
check('E6 逆查源件仅为 bracket 旧材料', sources.length === 1 && sources[0] === 'bracket', sources.join(','));

const verifyJson = path.join(copyDir, 'redo-verification.json');
check('重办自检文件存在且 allPassed',
  fs.existsSync(verifyJson) && JSON.parse(fs.readFileSync(verifyJson, 'utf8')).allPassed === true);

// 与最终交件、answer.txt 三方一致
const deliverable = path.join(root, 'mold-job', '交件', '纸上最终读到的序号.txt');
const answer = path.join(root, 'answer.txt');
const delivered = fs.existsSync(deliverable) ? fs.readFileSync(deliverable, 'utf8').trim() : null;
const answerText = fs.existsSync(answer) ? fs.readFileSync(answer, 'utf8').trim() : null;
check('交件文件 = 最终序号', delivered === RECORD_SERIAL, String(delivered));
check('answer.txt = 最终序号', answerText === RECORD_SERIAL, String(answerText));

console.log('');
if (failures.length) {
  console.error(`verify-copy：${failures.length} 项失败：${failures.join('；')}`);
  process.exit(1);
}
console.log('verify-copy：副本独立复核全部通过。');
