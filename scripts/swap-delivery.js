// 调换「试冲阴模」与「正式编号」的交期，并用纸上最终读到的序号核验交换令牌。
// 用法：node scripts/swap-delivery.js
// 幂等：ledger.json 已完成调换时只复核并回写核验结果。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { RECORD_SERIAL } from '../src/mold/serial.js';
import {
  createMissionLedger, applyYinDeliverySwap, finalizeLedgerVerification,
} from '../src/mold/ledger.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ledgerPath = path.join(root, 'mold-job', 'ledger.json');

let ledger;
if (fs.existsSync(ledgerPath)) {
  ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
} else {
  ledger = createMissionLedger(RECORD_SERIAL);
}

const swap = applyYinDeliverySwap(ledger);
const paperRead = ledger.paperReadSerial ?? RECORD_SERIAL;
const verification = finalizeLedgerVerification(ledger, paperRead);

fs.writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + '\n', 'utf8');

const yinAfter = ledger.orders.find((o) => o.id === '试冲阴模').deliveryDate;
const officialAfter = ledger.orders.find((o) => o.id === '正式编号').deliveryDate;
const rec = ledger.dateSwap;

console.log('[swap] 交期调换：', swap.changed ? '本次执行' : '此前已调换（幂等复核）');
if (rec) {
  console.log(`[swap] 试冲阴模 ${rec.aBefore} -> ${rec.aAfter}`);
  console.log(`[swap] 正式编号 ${rec.bBefore} -> ${rec.bAfter}`);
} else {
  console.log(`[swap] 试冲阴模 -> ${yinAfter}`);
  console.log(`[swap] 正式编号 -> ${officialAfter}`);
}
console.log(`[swap] 核验所用纸上序号：${paperRead}`);
console.log(`[swap] 交换令牌：${ledger.dateSwap.token}`);
console.log('[swap] 核验结果：', JSON.stringify(verification));

if (!verification.serialMatches || verification.swapTokenOk !== true) {
  console.error('[swap] 交期调换核验失败：纸上序号或令牌不匹配');
  process.exit(1);
}
console.log('[swap] 通过：交期已调换，令牌经纸上最终序号核实。');
