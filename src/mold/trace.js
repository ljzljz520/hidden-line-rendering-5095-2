// 隐线虚线的身份逆查：把每条含虚线段的边按内容指纹 fp 回查到仓库源件
// （SAMPLES 里的支架 / 圆柱穿板），并诊断「局部换模后仍用旧阴影」的出样。
import { SAMPLES } from '../geometry/models.js';

// 源件指纹注册表：fp -> 它来自哪个素材的哪个部位标签。
export function buildSourceRegistry() {
  const registry = new Map();
  for (const sampleKey of Object.keys(SAMPLES)) {
    const sample = SAMPLES[sampleKey];
    const mesh = sample.build();
    for (const e of mesh.edges) {
      registry.set(e.fp, {
        sampleKey,
        sampleTitle: sample.title,
        partName: e.name,
        label: e.label,
      });
    }
  }
  return registry;
}

export function traceEdgeToSource(meta, registry) {
  return registry.get(meta.fp) ?? null;
}

// 对一帧隐线结果里所有含隐藏区间（虚线）的边做逆查。
export function traceDashedEdges(result, registry) {
  return result.edges
    .filter((e) => e.hiddenFraction > 1e-9)
    .map((e) => ({
      edgeId: e.edgeId,
      label: e.label,
      fp: e.meta.fp,
      hiddenFraction: Number(e.hiddenFraction.toFixed(4)),
      hiddenSet: e.hiddenSet.map(([a, b]) => [Number(a.toFixed(4)), Number(b.toFixed(4))]),
      source: traceEdgeToSource(e.meta, registry),
    }));
}

export function meshFpSet(mesh) {
  return new Set(mesh.edges.map((e) => e.fp));
}

// 诊断故障出样：
//  - shadowResult 是换模前算好、被沿用的「旧阴影」；
//  - currentMesh 是局部换模后的当前模稿输入；
//  - manifest.allowedSources 是该模次允许的源件（试冲阴模只许 bracket 旧材料）。
// 返回旧阴影残留 fp、缺失新阴影的 fp、以及混入的错件边。
export function diagnoseProof({ currentMesh, shadowResult, manifest, registry }) {
  const currentFps = meshFpSet(currentMesh);
  const shadowFps = new Set(shadowResult.edges.map((e) => e.meta.fp));

  const staleShadowFps = [...shadowFps].filter((fp) => !currentFps.has(fp));
  const missingShadowFps = [...currentFps].filter((fp) => !shadowFps.has(fp));

  const wrongPartEdges = [];
  const seen = new Set();
  for (const e of currentMesh.edges) {
    const src = registry.get(e.fp);
    if (src && !manifest.allowedSources.includes(src.sampleKey)) {
      const dedupKey = `${src.sampleKey}|${e.label}|${e.fp}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      wrongPartEdges.push({ fp: e.fp, label: e.label, source: src });
    }
  }

  const wrongSources = [...new Set(wrongPartEdges.map((w) => w.source.sampleKey))];
  const ok = staleShadowFps.length === 0 && wrongPartEdges.length === 0;
  return {
    ok,
    allowedSources: manifest.allowedSources,
    staleShadowFps,
    staleShadowCount: staleShadowFps.length,
    missingShadowFps,
    missingShadowCount: missingShadowFps.length,
    wrongPartEdges,
    wrongSources,
    summary: ok
      ? '阴影与当前模稿一致，且无源件错配。'
      : `发现旧阴影残留 ${staleShadowFps.length} 条边指纹、换模后未重算的边 ${missingShadowFps.length} 条、错件源：${wrongSources.join(', ') || '无'}。`,
  };
}

// 把逆查结果压成可写 JSON 的纯数据报告。
export function buildTraceReport({ yinProjection, yangProjection, registry, faulty, fixed }) {
  return {
    generatedBy: 'src/mold/trace.js',
    yinTrial: {
      material: 'bracket（仓库旧材料：两片板交叠支架投影）',
      view: yinProjection ? { azim: yinProjection.azim, elev: yinProjection.elev } : null,
      dashedTrace: yinProjection ? traceDashedEdges(yinProjection, registry).map((d) => ({
        edgeId: d.edgeId, label: d.label, hiddenFraction: d.hiddenFraction,
        sourceSample: d.source?.sampleKey ?? null, sourceLabel: d.source?.label ?? null,
      })) : [],
    },
    yangTrial: {
      material: 'cylinder（圆柱穿正方板投影，可从技术插图视窗 #/cylinder 打开源件）',
      view: yangProjection ? { azim: yangProjection.azim, elev: yangProjection.elev } : null,
      dashedTrace: yangProjection ? traceDashedEdges(yangProjection, registry).map((d) => ({
        edgeId: d.edgeId, label: d.label, hiddenFraction: d.hiddenFraction,
        sourceSample: d.source?.sampleKey ?? null, sourceLabel: d.source?.label ?? null,
      })) : [],
    },
    faultyProof: faulty ?? null,
    fixedProof: fixed ?? null,
  };
}
