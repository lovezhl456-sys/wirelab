import { buildGraph } from '../workflow/graph.js';
import { checkExits } from '../workflow/subgraphs.js';
import { childExample } from '../workflow/examples.js';
import { refundGraph, refundSamples } from '../workflow/refund/flow.js';

const prefix = 'wirelab.subflow.versions.';
export function workspaceOf(graph) {
  if (graph.nodes.some(n => n.config?.refundTask === 'entry')) return 'refund';
  const sample = graph.nodes.find(n => n.id === 'sample');
  return sample ? 'lab/' + sample.type : 'canvas';
}

// Rete 装配前后会补齐端口和转向点。比较版本时忽略对象键的顺序，保留节点和边的编排顺序。
export function graphSignature(graph) {
  const canonical = (_, value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map(key => [key, value[key]])
      );
    }
    return value;
  };
  return JSON.stringify(graph, canonical);
}
async function validateRelease(owner, child) {
  if (owner.releaseError) throw Error(owner.releaseError);
  if (!child.nodes.length) throw Error('空子流程不能发布，请先添加步骤。');
  await buildGraph(child);
  checkExits(owner, child);
  for (const n of child.nodes) if (n.type === 'subflow') await validateRelease(n, n.child);
}
function ownerAt(tree, ids) {
  let graph = tree,
    target;
  for (const id of ids) {
    target = graph?.nodes.find(n => n.id === id);
    graph = target?.child;
  }
  return target;
}
export class SubflowVersions {
  constructor(storage = () => globalThis.localStorage, locks = globalThis.navigator?.locks) {
    this.storage = storage;
    this.locks = locks;
    this.cache = new Map();
    this.previews = new WeakMap();
  }
  read(path) {
    const key = prefix + JSON.stringify(path);
    let raw;
    try {
      raw = this.storage().getItem(key);
    } catch {
      return { versions: [] };
    }
    if (!raw) {
      this.cache.delete(key);
      return { versions: [] };
    }
    const cached = this.cache.get(key);
    if (cached?.raw === raw) return cached.entry;
    try {
      const entry = JSON.parse(raw);
      const graph = g => Array.isArray(g?.nodes) && Array.isArray(g?.edges);
      if (
        Array.isArray(entry.versions) &&
        (!entry.draft || graph(entry.draft)) &&
        entry.versions.every((v, i) => v.number === i + 1 && Number.isFinite(v.at) && graph(v.graph))
      ) {
        this.cache.set(key, { raw, entry });
        return entry;
      }
    } catch {}
    throw Error('此子流程的本地版本记录格式异常，无法读取。');
  }
  async change(path, update) {
    const key = prefix + JSON.stringify(path);
    const apply = () => {
      const previous = this.read(path),
        entry = { ...previous, versions: [...previous.versions] },
        result = update(entry);
      try {
        this.storage().setItem(key, JSON.stringify(entry));
      } catch {
        throw Error('浏览器未能保存子流程，请检查本地存储空间或权限。');
      }
      this.cache.delete(key);
      return result;
    };
    return this.locks ? this.locks.request(key, apply) : apply();
  }
  saveDraft(path, graph) {
    return this.change(path, entry => {
      entry.draft = graph;
      entry.draftRevision = (entry.draftRevision || 0) + 1;
    });
  }
  restore(graph, path) {
    for (const node of graph.nodes.filter(n => n.type === 'subflow')) {
      const key = [...path, node.id];
      let saved;
      try {
        saved = this.read(key);
      } catch {
        continue;
      }
      if (saved.draft) node.child = structuredClone(saved.draft);
      if (node.child) this.restore(node.child, key);
    }
    return graph;
  }
  // 在父流程启动或发布时固定整棵调用树。已发布的祖先连同当时的子版本一起使用。
  resolve(graph, path, mobile = false, editing = []) {
    for (const node of graph.nodes.filter(n => n.type === 'subflow')) {
      const key = [...path, node.id];
      let latest;
      const editingChild = node.id === editing[0];
      try {
        if (!editingChild) latest = this.read(key).versions.at(-1);
      } catch (error) {
        node.releaseError = error.message;
        continue;
      }
      node.releaseVersion = latest?.number ?? 0;
      node.child = latest
        ? structuredClone(latest.graph)
        : this.resolve(node.child || childExample(mobile), key, mobile, editingChild ? editing.slice(1) : []);
    }
    return graph;
  }
  releaseTree(path, draft, owner, mobile, root) {
    const ids = root ? path.slice(1) : ['receipt'];
    const tree = root ? this.resolve(structuredClone(root), [path[0]], mobile, ids) : refundGraph();
    const target = ownerAt(tree, ids);
    if (target?.type !== 'subflow') throw Error('当前画布中找不到要发布的子流程。');
    // 独立调用发布接口时，使用同一笔退款的回执入口为草稿提供真实入参。
    Object.assign(target, {
      config: structuredClone(owner.config || {}),
      child: this.resolve(structuredClone(draft), path, mobile),
    });
    return { tree, target, ids };
  }
  previewAncestors(tree, ids, path) {
    let parent = tree;
    const ancestors = [];
    for (const [i, id] of ids.slice(0, -1).entries()) {
      const node = parent.nodes.find(n => n.id === id),
        active = this.read(path.slice(0, i + 2)).versions.at(-1);
      if (active) ancestors.unshift((node.label || id) + ' v' + active.number);
      parent = node.child;
    }
    return ancestors;
  }
  /** @param {{root?:object, text?:string}} [options] */
  async preview(path, draft, owner, mobile = false, options = {}) {
    const { root, text = refundSamples.evidence } = options;
    const base = this.read(path).versions.length;
    const { tree, target, ids } = this.releaseTree(path, draft, owner, mobile, root);
    const ancestors = this.previewAncestors(tree, ids, path);
    await validateRelease(owner, target.child);
    const { previewSample } = await import('./release/preview.js');
    const result = await previewSample(tree, ids, text, mobile);
    result.ancestors = ancestors;
    if (result.ok)
      this.previews.set(result, { signature: graphSignature(tree), path: JSON.stringify(path), base, text });
    return result;
  }
  /** @param {{root?:object}} [options] */
  async compare(path, draft, owner, mobile = false, options = {}) {
    const { root } = options;
    const latest = this.read(path).versions.at(-1),
      base = latest?.number || 0;
    const { tree, target, ids } = this.releaseTree(path, draft, owner, mobile, root);
    const ancestors = this.previewAncestors(tree, ids, path);
    // 两边共享同一份上游条件；已发布的一侧使用当时固化的整棵子图。
    const baseline = latest ? structuredClone(tree) : null;
    if (baseline)
      Object.assign(ownerAt(baseline, ids), { child: structuredClone(latest.graph), releaseVersion: base });
    let invalid = '';
    try {
      await validateRelease(owner, target.child);
    } catch (error) {
      invalid = error.message;
    }
    const { compareSamples } = await import('./release/comparison.js');
    const rows = await compareSamples(tree, baseline, ids, mobile, invalid);
    const failed = rows.filter(r => r.after.runError).length,
      covered = rows.some(r => r.after.reached);
    const error = failed
      ? '草稿有 ' + failed + ' 笔运行失败。'
      : rows.some(r => !r.after.ok)
        ? '草稿模板还有字段未通过校验。'
        : !covered
          ? '这些样本均未经过当前子流程，请改用能进入该分支的单笔样本。'
          : '';
    const result = {
      ok: !error,
      error,
      base,
      rows,
      ancestors,
      same: !!latest && graphSignature(target.child) === graphSignature(latest.graph),
    };
    if (result.ok)
      this.previews.set(result, {
        signature: graphSignature(tree),
        path: JSON.stringify(path),
        base,
        batch: true,
      });
    return result;
  }
  async publish(path, draft, owner, mobile = false, options = {}) {
    const draftRevision = this.read(path).draftRevision || 0;
    const preview = options.preview ?? (await this.preview(path, draft, owner, mobile, options));
    const proof = this.previews.get(preview),
      text = options.text ?? refundSamples.evidence;
    if (!proof || proof.path !== JSON.stringify(path) || (!proof.batch && proof.text !== text))
      throw Error(preview.error || '请先用当前样本完成发布预览。');
    return this.change(path, entry => {
      const { tree, target } = this.releaseTree(path, draft, owner, mobile, options.root),
        graph = target.child;
      if (graphSignature(tree) !== proof.signature || entry.versions.length !== proof.base)
        throw Error('草稿或生效版本已变化，请重新预览。');
      const latest = entry.versions.at(-1);
      if ((entry.draftRevision || 0) === draftRevision) {
        entry.draft = draft;
        entry.draftRevision = draftRevision + 1;
      }
      if (latest && graphSignature(latest.graph) === graphSignature(graph)) return latest;
      const release = { number: (latest?.number || 0) + 1, at: Date.now(), mobile, graph };
      entry.versions.push(release);
      return release;
    });
  }
}
