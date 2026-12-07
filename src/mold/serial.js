// 「序号冲印的阴阳模稿」的登记序号来源。
// 该序号是任务快照仓库的记录提交号：`git log -1 --format=%s`
// （solo-manager 建快照时把任务序号写在提交信息里）。
// 模稿把它冲印到纸上；最终交件以纸印复核后的读法为准。
export const RECORD_SERIAL = '6d10d38c-39eb-4d47-abef-318a32be6aeb';
export const RECORD_COMMIT = 'd67f615389b3560133713787c0a613adb8274526';
// 提交作者时间 1796644434 = 2026-12-07T11:53:54Z（+08:00 19:53:54）。
// 这是模稿装配基准的固定时刻，插画师副本以此对齐交接时刻。
export const RECORD_COMMIT_EPOCH = 1796644434;
export const RECORD_COMMIT_ISO = new Date(RECORD_COMMIT_EPOCH * 1000).toISOString();

export const SERIAL_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function assertValidSerial(serial) {
  if (!SERIAL_PATTERN.test(serial)) {
    throw new Error(`序号格式不是 UUIDv4 小写 hex：${serial}`);
  }
  return serial;
}

// 整串逆序：模面直接预览（未经翻印镜像复原）时的陷阱读法原料。
export function reversedSerialString(serial = RECORD_SERIAL) {
  return Array.from(serial).reverse().join('');
}
