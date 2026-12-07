// 「序号冲印的阴阳模稿」办理台账：模次、额度（时段）、交期调换与核验令牌。
// 纯数据 + 确定性校验和，浏览器 UI 与 Node 脚本/测试共用同一份规则。
import { RECORD_SERIAL, RECORD_COMMIT_ISO, RECORD_COMMIT_EPOCH } from './serial.js';

// FNV-1a 32 位确定性校验和（非加密用途；交期调换的核验令牌足够）。
export function fnv1aHex(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export const YIN_ORDER_ID = '试冲阴模';
export const YANG_ORDER_ID = '试冲阳模';
export const OFFICIAL_ORDER_ID = '正式编号';

// 调换前的两个交期：阴模试冲交期 vs 留存试料转正式编号的交期。
export const YIN_DELIVERY_BEFORE = '2026-12-09';
export const OFFICIAL_DELIVERY_BEFORE = '2026-12-11';

export function swapToken({ serial, yinDate, officialDate }) {
  return `MV-${fnv1aHex([
    'yin-delivery-exchange-v1', serial, yinDate, officialDate,
  ].join('|'))}`;
}

// 建账（交期尚未调换的初始态）。额度规则：试冲阴模共 2 个时段，
// 首次试冲（故障出样）已用 1 个且不可返还；决策后最后 1 个用于补打确定阴阳。
export function createMissionLedger(serial = RECORD_SERIAL) {
  return {
    job: '序号冲印的阴阳模稿',
    serial,
    paperReadSerial: null, // 由纸印流水线回填（必须等于 serial）
    orientationCheck: {
      dieFace: '模面为镜像排版（正面预览读到反字）',
      paper: '翻印经接触镜像复原，纸上读到正向序号',
      verified: false,
    },
    assemblyDatum: {
      basis: '仓库零件投影：由两片板交叠的支架（bracket）',
      sourceSample: 'bracket',
      view: { azim: 0.6, elev: 0.35 },
      datumEdgeLabel: '板A-带槽水平板/狭槽轮廓(真槽)',
      origin: [0, 0, 0],
      recordedCommit: 'd67f615389b3560133713787c0a613adb8274526',
      datumEpoch: RECORD_COMMIT_EPOCH,
      datumTimeIso: RECORD_COMMIT_ISO,
      handoverTimeIso: RECORD_COMMIT_ISO, // 插画师副本从装配基准对上交接时刻
    },
    orders: [
      {
        id: YIN_ORDER_ID,
        role: 'yin-凹字模',
        sourceSample: 'bracket',
        material: '仓库旧材料：buildBracket() 两片板支架投影（带旧阴影的首件出样）',
        quotaTotalSlots: 2,
        quotaUsed: 1,
        quotaRemaining: 1,
        quotaRefundable: false, // 用过的额度不能返还
        deliveryDate: YIN_DELIVERY_BEFORE,
        status: '首次试冲已完成；局部换模旧阴影已修正；末时段拟用于确定阴阳补打',
        quotaEvents: [
          { slot: 1, usedBy: '首次试冲阴模出样（局部误换圆柱错件、沿用旧阴影）', refundable: false },
        ],
      },
      {
        id: YANG_ORDER_ID,
        role: 'yang-凸字模',
        sourceSample: 'cylinder',
        material: 'buildCylinderPlate() 圆柱穿正方板投影；可从技术插图视窗 #/cylinder 找到源件',
        quotaTotalSlots: 1,
        quotaUsed: 0,
        quotaRemaining: 1,
        quotaRefundable: true,
        deliveryDate: '2026-12-10',
        status: '源件已可经指纹逆查在视窗定位',
        quotaEvents: [],
      },
      {
        id: OFFICIAL_ORDER_ID,
        role: 'official-正式编号',
        sourceSample: null,
        material: '留存的试冲阴模试料（原件 + 插画师独立副本）',
        quotaTotalSlots: 0,
        quotaUsed: 0,
        quotaRemaining: 0,
        quotaRefundable: false,
        deliveryDate: OFFICIAL_DELIVERY_BEFORE,
        status: '待正式编号；不消耗阴模冲印时段，只接收留存试料',
        quotaEvents: [],
      },
    ],
    clientRequests: [
      {
        id: 'req-definitive-yin-yang',
        text: '补打一枚确定阴阳',
        need: '用最后一个试冲阴模时段补打一枚，凭纸印极性/印向确定凹与凸',
        decision: '占用试冲阴模第 2 个（最后）时段，产物 mold-job/out/paper-final.png',
      },
      {
        id: 'req-retain-trial',
        text: '留下试料给正式编号',
        need: '保留首次试冲阴模的旧材料与出样作为正式编号依据',
        decision: '原件不动，另制独立副本交技术插画师重办；不新增冲印',
      },
    ],
    firstCheck: {
      decision: '先查技术插图视窗的⑥边段身份/指纹回查：从隐线虚线逆查错件，再核对纸上印向；确认前不消耗最后一个阴模时段。',
      entry: '技术插图视窗 #/bracket 的⑥边段身份；模稿视窗 #/mold 的逆查面板',
      order: [
        '1) 对隐线虚线按 fp 从错件逆查，定位误换入阴模的圆柱源件',
        '2) 撤错件、让试冲阴模带 bracket 旧材料重算阴影（修复旧阴影）',
        '3) 渲染纸印并做镜像复原，读出纸上最终序号',
        '4) 用最后一个时段补打确定阴阳（paper-final）',
        '5) 留存试料并制作插画师独立副本，按装配基准时刻对齐交接',
        '6) 调换试冲阴模交期，用纸上序号核验令牌',
      ],
    },
    dateSwap: null,
  };
}

export function getOrder(ledger, id) {
  const o = ledger.orders.find((x) => x.id === id);
  if (!o) throw new Error(`台账中没有工单：${id}`);
  return o;
}

// 执行「试冲阴模」与「正式编号」交期调换；幂等（已调换则不再换）。
export function applyYinDeliverySwap(ledger) {
  const yin = getOrder(ledger, YIN_ORDER_ID);
  const official = getOrder(ledger, OFFICIAL_ORDER_ID);
  if (ledger.dateSwap?.applied) {
    return { changed: false, ledger, token: ledger.dateSwap.token };
  }
  const yinBefore = yin.deliveryDate;
  const officialBefore = official.deliveryDate;
  yin.deliveryDate = officialBefore;
  official.deliveryDate = yinBefore;
  const token = swapToken({
    serial: ledger.serial,
    yinDate: yin.deliveryDate,
    officialDate: official.deliveryDate,
  });
  ledger.dateSwap = {
    applied: true,
    exchangedAtDatumEpoch: ledger.assemblyDatum.datumEpoch,
    aId: YIN_ORDER_ID,
    aBefore: yinBefore,
    aAfter: yin.deliveryDate,
    bId: OFFICIAL_ORDER_ID,
    bBefore: officialBefore,
    bAfter: official.deliveryDate,
    verifiedByPaperSerial: ledger.paperReadSerial ?? ledger.serial,
    token,
  };
  return { changed: true, ledger, token };
}

// 把最后一个阴模时段记为「补打确定阴阳」已用；已用额度不可返还。
export function consumeLastYinSlotForDefinitiveStamp(ledger, artifactPath) {
  const yin = getOrder(ledger, YIN_ORDER_ID);
  if (yin.quotaRemaining <= 0) throw new Error('试冲阴模已无剩余时段');
  yin.quotaUsed += 1;
  yin.quotaRemaining -= 1;
  yin.quotaEvents.push({
    slot: yin.quotaUsed,
    usedBy: '补打一枚确定阴阳（纸印极性核验）',
    artifact: artifactPath,
    refundable: false,
  });
  yin.status = '末时段已用于确定阴阳补打；阴阳极性与纸上印向已核验';
  return yin;
}

// 回填纸读序号并做最终核验：纸读必须等于登记序号，交期令牌必须可复算。
export function finalizeLedgerVerification(ledger, paperReadSerial) {
  ledger.paperReadSerial = paperReadSerial;
  ledger.orientationCheck.verified = paperReadSerial === ledger.serial;
  if (ledger.dateSwap?.applied) {
    const yin = getOrder(ledger, YIN_ORDER_ID);
    const official = getOrder(ledger, OFFICIAL_ORDER_ID);
    const expected = swapToken({
      serial: ledger.serial,
      yinDate: yin.deliveryDate,
      officialDate: official.deliveryDate,
    });
    ledger.dateSwap.tokenMatches = expected === ledger.dateSwap.token;
    ledger.dateSwap.verifyTokenExpected = expected;
  }
  return {
    serialMatches: paperReadSerial === ledger.serial,
    swapTokenOk: ledger.dateSwap ? ledger.dateSwap.tokenMatches !== false : null,
    quota: {
      used: getOrder(ledger, YIN_ORDER_ID).quotaUsed,
      remaining: getOrder(ledger, YIN_ORDER_ID).quotaRemaining,
    },
  };
}
