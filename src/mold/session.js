// 模稿办理会话：管理阴/阳模切换、局部换模与零件投影阴影缓存。
//
// 关键修复不变量：任何局部换模 / 换材料 / 换模别都必须令旧阴影缓存失效，
// 下一次 computeProjection 用当前网格重算，绝不沿用上一版出样的隐藏区间。
import { SAMPLES } from '../geometry/models.js';
import { combineMeshes } from '../geometry/mesh.js';
import { computeHiddenLines } from '../hiddenline/hiddenline.js';
import { buildMoldDraft } from './moldDraft.js';

export class MoldSession {
  constructor(options = {}) {
    const {
      serial,
      variant = 'yin',
      materialKey = 'bracket', // 试冲阴模沿用的旧材料源件
      insertKey = null,         // 局部换模插入的源件（故障出样曾误插 cylinder）
      view = { azim: 0.6, elev: 0.35 },
      opts = { mode: 'analytic', epsDepth: 1e-7 },
    } = options;
    if (!serial) throw new Error('MoldSession 需要序号 serial');
    this.serial = serial;
    this.variant = variant;
    this.materialKey = materialKey;
    this.insertKey = insertKey;
    this.view = view;
    this.opts = opts;
    this.events = [];
    this.shadowCache = null;
    this.lastInvalidation = 'init';
    this.draft = buildMoldDraft({ serial, mode: variant });
    this.#record('session-init', { variant, materialKey, insertKey });
  }

  #record(type, detail = {}) {
    this.events.push({ seq: this.events.length + 1, type, ...detail });
  }

  invalidate(reason) {
    this.shadowCache = null;
    this.lastInvalidation = reason;
    this.#record('shadow-invalidated', { reason });
  }

  setVariant(variant) {
    if (variant === this.variant) return;
    this.variant = variant;
    this.draft = buildMoldDraft({ serial: this.serial, mode: variant });
    this.invalidate(`variant-switch:${variant}`);
    this.#record('variant-switch', { variant });
  }

  setMaterial(materialKey) {
    if (materialKey === this.materialKey) return;
    this.materialKey = materialKey;
    this.invalidate(`material-switch:${materialKey}`);
    this.#record('material-switch', { materialKey });
  }

  // 局部换模：更换局部嵌件源件。修复点：换模即作废旧阴影。
  swapLocalInsert(insertKey) {
    this.insertKey = insertKey ?? null;
    this.invalidate(`local-insert-swap:${this.insertKey ?? 'none'}`);
    this.#record('local-insert-swap', { insertKey: this.insertKey, staleShadowCleared: true });
  }

  // 逆查结论后的处置：试冲阴模带着旧材料继续 —— 撤掉错插件，回到 bracket。
  revertToOldMaterial() {
    this.insertKey = null;
    this.invalidate('revert-to-old-material:bracket');
    this.#record('revert-to-old-material', { materialKey: this.materialKey });
  }

  // 当前输入投影网格：主材料 + 可选局部嵌件（坐标均为源件原始坐标，fp 可回查）。
  inputMesh() {
    const parts = [SAMPLES[this.materialKey].build()];
    if (this.insertKey) parts.push(SAMPLES[this.insertKey].build());
    if (parts.length === 1) return parts[0];
    return combineMeshes(
      `模稿输入投影-${this.materialKey}+${this.insertKey}`,
      parts,
    );
  }

  cacheKey() {
    return JSON.stringify({
      material: this.materialKey,
      insert: this.insertKey,
      variant: this.variant,
      azim: this.view.azim,
      elev: this.view.elev,
      opts: this.opts,
    });
  }

  // 计算（或命中未失效缓存）当前零件投影的隐线结果。
  computeProjection() {
    const key = this.cacheKey();
    if (this.shadowCache && this.shadowCache.key === key) {
      return this.shadowCache.result;
    }
    const mesh = this.inputMesh();
    const result = computeHiddenLines(mesh, this.view.azim, this.view.elev, this.opts);
    this.shadowCache = { key, result, mesh };
    this.#record('shadow-recomputed', {
      edges: result.edges.length,
      dashedEdges: result.stats.dashedEdges,
    });
    return result;
  }

  get cachedMesh() {
    return this.shadowCache ? this.shadowCache.mesh : null;
  }
}
