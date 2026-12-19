import { refundGraph } from '../workflow/refund/flow.js';
import { outputSlots } from '../workflow/node-types.js';
import { types } from '../workflow/graph.js';
import { childCalls } from './child-calls.js';

export const rootScope = '[]';
export const edgeKey = e => JSON.stringify([e.from, e.fromPort || 'out', e.to]);

export function captureScope(graph, mobilePorts = false) {
  return {
    mobilePorts,
    nodes: graph.nodes.map(n => ({
      id: n.id,
      type: n.type,
      label: n.label || types[n.type]?.title || n.id,
      x: n.x,
      y: n.y,
      ...(n.releaseVersion != null ? { releaseVersion: n.releaseVersion } : {}),
      config: {
        docks: n.config?.docks,
        portLabels: n.config?.portLabels,
        outputs: n.config?.outputs,
        packedPorts: n.config?.packedPorts,
        limit: n.config?.limit,
        refundTask: n.config?.refundTask,
      },
    })),
    edges: graph.edges.map(e => ({
      id: e.id,
      from: e.from,
      to: e.to,
      fromPort: e.fromPort || 'out',
      points: e.points || [],
    })),
    used: [],
    choices: {},
  };
}
function convertLegacy(last) {
  const record = { id: 'legacy-v1', started: 0, state: last.state, scopes: {}, events: [], legacy: true };
  for (const [key, old] of Object.entries(last.scopes)) {
    const edges = JSON.parse(old.topology).map(([id, from, fromPort, to]) => ({ id, from, fromPort, to }));
    let known = refundGraph(true);
    for (const id of JSON.parse(key)) known = known?.nodes.find(n => n.id === id)?.child;
    const ids = [...new Set(edges.flatMap(e => [e.from, e.to]))];
    const nodes = ids.map(
      (id, i) =>
        known?.nodes.find(n => n.id === id) || {
          id,
          type: 'ask',
          label: id,
          x: (i % 4) * 220,
          y: 650 + Math.floor(i / 4) * 115,
        }
    );
    const s = (record.scopes[key] = captureScope({ nodes, edges }));
    s.used = old.used.filter(id => edges.some(e => e.id === id));
    record.events.push(...s.used.map(id => [key, id]));
  }
  return record;
}
// 分析目录只保留查看列表、矩阵和流量图需要的字段。节点输入输出仍存在完整记录中。
function summary(r) {
  const steps = r.timeline || [],
    root = r.scopes[rootScope],
    nodes = new Map(root.nodes.map(n => [n.id, n])),
    used = new Set(root.used);
  return {
    id: r.id,
    revision: r.revision || 0,
    started: r.started,
    state: r.state,
    order: r.order,
    amount: r.amount,
    outcome: r.outcome,
    legacy: r.legacy,
    workspace: r.workspace || 'refund',
    kind: r.kind,
    sourceId: r.sourceId,
    checkpointId: r.checkpointId,
    childCalls: childCalls(r),
    requestText: r.requestText || steps.find(s => s.input?.text)?.input.text,
    threshold: r.threshold,
    reply: steps.findLast(s => s.output?.replyText)?.output.replyText,
    timed: steps.some(s => Number.isFinite(s.begin) && Number.isFinite(s.end)),
    riskPort: steps.find(s => s.node === 'risk' && s.port)?.port || root.choices?.risk?.ports?.[0],
    links: root.edges
      .filter(e => used.has(e.id))
      .map(e => ({
        from: e.from,
        to: e.to,
        port: e.fromPort || 'out',
        source: nodes.get(e.from)?.label || e.from,
        target: nodes.get(e.to)?.label || e.to,
        exit: portName(nodes.get(e.from), e.fromPort || 'out'),
      })),
  };
}
export const outcome = r =>
  ({ stopped: '已停止', error: '执行失败', partial: '未完成', paused: '派生时的暂停现场' })[r.state] ||
  r.outcome ||
  '已完成';
export const subject = r =>
  [r.order, r.amount != null ? r.amount + ' 元' : '', outcome(r)].filter(Boolean).join(' · ');
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium', hour12: false });
export const when = r =>
  r.started && Number.isFinite(new Date(r.started).getTime())
    ? date.format(new Date(r.started))
    : '旧版记录 · 时间未知';

const prefix = 'wirelab.archive.pending.';
function validRun(r) {
  if (
    typeof r?.id !== 'string' ||
    !r.scopes?.[rootScope] ||
    !(Array.isArray(r.events) || Array.isArray(r.timeline))
  )
    return false;
  const strings = a => Array.isArray(a) && a.every(x => typeof x === 'string');
  for (const [scope, g] of Object.entries(r.scopes)) {
    try {
      if (!strings(JSON.parse(scope))) return false;
    } catch {
      return false;
    }
    if (
      !Array.isArray(g?.nodes) ||
      !g.nodes.every(n => typeof n?.id === 'string') ||
      !strings(g.used) ||
      !Array.isArray(g.edges) ||
      !g.edges.every(e => e && [e.id, e.from, e.to].every(x => typeof x === 'string'))
    )
      return false;
  }
  const step = s =>
    s &&
    Object.hasOwn(r.scopes, s.scope) &&
    typeof s.node === 'string' &&
    (!s.sent || strings(s.sent)) &&
    (!s.ports || strings(s.ports));
  return (
    (!r.events || (Array.isArray(r.events) && r.events.every(v => strings(v) && v.length === 2))) &&
    (!r.timeline || (Array.isArray(r.timeline) && r.timeline.every(step))) &&
    Object.values(r.pending || {}).every(step)
  );
}
function checkpoint(r) {
  let previous;
  try {
    previous = JSON.parse(localStorage.getItem(prefix + r.id));
  } catch {}
  if (!previous || (previous.revision || 0) < (r.revision || 0))
    localStorage.setItem(prefix + r.id, JSON.stringify(r));
}
function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('历史事务已取消'));
    tx.onerror = () => reject(tx.error);
  });
}

// 课程复用历史列表、回放和分析，仅在本课内存中留存本轮对象。
export class PracticeArchive {
  records = new Map();
  save(record) {
    this.records.set(record.id, record);
  }
  async get(id) {
    return structuredClone(this.records.get(id));
  }
  async list(analytics = false, withChildren = false) {
    return [...this.records.values()]
      .filter(r => withChildren || r.kind !== 'node-test')
      .sort((a, b) => b.started - a.started)
      .map(summary);
  }
}

export class ArchiveStore {
  constructor(last, notice) {
    this.memory = new Map();
    this.latestWrites = new Map();
    this.notice = notice;
    this.sharedChanges = new Set();
    window.addEventListener('storage', e => {
      if (e.key?.startsWith(prefix)) this.sharedChanges.add(e.key.slice(prefix.length));
    });
    const checkpointPending = () => {
      for (const r of this.latestWrites.values()) {
        try {
          checkpoint(r);
        } catch {}
      }
      this.flush();
    };
    window.addEventListener('pagehide', checkpointPending);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) checkpointPending();
    });
    this.db = new Promise(resolve => {
      try {
        let blocked = false;
        const req = indexedDB.open('wirelab-refund-history', 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('runs', { keyPath: 'id' });
          req.result.createObjectStore('summaries', { keyPath: 'id' });
        };
        req.onsuccess = () => {
          if (blocked) {
            req.result.close();
            return;
          }
          req.result.onversionchange = () => req.result.close();
          resolve(req.result);
        };
        req.onerror = () => resolve(null);
        req.onblocked = () => {
          blocked = true;
          this.notice('历史数据库正由其他页面升级，暂用本地检查点');
          resolve(null);
        };
      } catch {
        resolve(null);
      }
    });
    this.flushTask = null;
    this.timer = null;
    this.ready = this.recover(last);
  }
  async write(record) {
    const db = await this.db;
    if (!db) throw Error('历史数据库未开启');
    const tx = db.transaction(['runs', 'summaries'], 'readwrite'),
      runs = tx.objectStore('runs');
    // 页面退出时的检查点可能被多个标签页同时恢复，较早的版本不能覆盖后到的结果。
    const summaries = tx.objectStore('summaries'),
      prior = summaries.get(record.id);
    const put = previous => {
      if (previous && (previous.revision || 0) >= (record.revision || 0)) return;
      runs.put(record);
      summaries.put(summary(record));
    };
    prior.onsuccess = () => {
      if (prior.result && prior.result.revision == null) {
        const old = runs.get(record.id);
        old.onsuccess = () => put(old.result);
      } else put(prior.result);
    };
    await transactionDone(tx);
  }
  async recover(last) {
    const extras = [];
    try {
      for (const key of Object.keys(localStorage).filter(k => k.startsWith(prefix))) {
        try {
          const r = JSON.parse(localStorage.getItem(key));
          if (validRun(r) && prefix + r.id === key) {
            extras.push(r);
            continue;
          }
        } catch {}
        this.notice('有一条检查点格式异常，已保留原数据；其他记录仍可查看。');
      }
    } catch {}
    if (last && !last.archiveId) {
      try {
        extras.push(convertLegacy(last));
      } catch {}
    }
    for (const r of extras) await this.persist(r);
  }
  async persist(r) {
    try {
      await this.write(r);
      this.memory.delete(r.id);
      try {
        const value = localStorage.getItem(prefix + r.id);
        if (value && (JSON.parse(value).revision || 0) <= (r.revision || 0))
          localStorage.removeItem(prefix + r.id);
      } catch {}
    } catch {
      if ((this.memory.get(r.id)?.revision ?? -1) > (r.revision || 0)) return;
      this.memory.set(r.id, r);
      try {
        checkpoint(r);
      } catch {
        this.notice('浏览器存储不可用，本次新记录暂存在当前页面。');
      }
    }
  }
  save(r, finished = false) {
    r.revision = (r.revision || 0) + 1;
    this.latestWrites.set(r.id, r);
    if (finished) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), 220);
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.flushTask && this.latestWrites.size) {
      this.flushTask = this.ready
        .then(async () => {
          for (const [id, record] of this.latestWrites) {
            const copy = structuredClone(record);
            await this.persist(copy);
            if (this.latestWrites.get(id)?.revision === copy.revision) this.latestWrites.delete(id);
          }
        })
        .finally(() => {
          this.flushTask = null;
          if (this.latestWrites.size) this.flush();
        });
    }
    return this.flushTask;
  }
  async settled() {
    await this.ready;
    while (this.latestWrites.size || this.flushTask) await this.flush();
    return this.db;
  }
  // 两页只通过备用存储通信时，回放应读到源页后来提交的终态。
  mergeCheckpoint(id) {
    this.sharedChanges.delete(id);
    try {
      const raw = localStorage.getItem(prefix + id);
      if (!raw) return;
      const r = JSON.parse(raw);
      if (r?.id === id && validRun(r) && (r.revision || 0) > (this.memory.get(id)?.revision ?? -1))
        this.memory.set(id, r);
    } catch {}
  }
  async list(analytics = false, withChildren = false) {
    const db = await this.settled();
    let rows = [];
    try {
      if (db) rows = await request(db.transaction('summaries').objectStore('summaries').getAll());
    } catch (e) {
      if (!this.memory.size) throw e;
      this.notice('历史库暂不可读，当前显示本页已保存的记录。');
    }
    // 仅旧版缺少分析目录。按需从原始快照补齐，可并发打开，不改原始执行证据。
    const needsSummary = row => (analytics && !row.links) || (withChildren && !Array.isArray(row.childCalls));
    const missing = rows.filter(needsSummary);
    if (missing.length) {
      const hydrate = (row, record) => {
        if (validRun(record)) {
          Object.assign(row, summary(record));
          return true;
        }
        this.notice('一条旧记录的快照缺失或格式异常，其他历史仍可分析。');
        return false;
      };
      try {
        const tx = db.transaction(['runs', 'summaries'], 'readwrite');
        for (const row of missing) {
          const read = tx.objectStore('runs').get(row.id);
          read.onsuccess = () => {
            if (hydrate(row, read.result)) tx.objectStore('summaries').put(row);
          };
        }
        await transactionDone(tx);
      } catch {
        this.notice('本次从原始记录分析，浏览器暂时无法保存更新后的目录。');
        const originals = db.transaction('runs').objectStore('runs');
        await Promise.all(
          missing.filter(needsSummary).map(async row => hydrate(row, await request(originals.get(row.id))))
        );
      }
    }
    for (const id of this.sharedChanges) this.mergeCheckpoint(id);
    const merged = new Map(rows.map(r => [r.id, r]));
    for (const r of this.memory.values())
      if ((merged.get(r.id)?.revision ?? -1) <= (r.revision || 0)) merged.set(r.id, summary(r));
    return [...merged.values()]
      .filter(r => r.kind !== 'fork-point' && (withChildren || r.kind !== 'node-test'))
      .sort((a, b) => b.started - a.started || b.id.localeCompare(a.id));
  }
  shared(id) {
    if (!this.memory.has(id)) return true;
    try {
      return localStorage.getItem(prefix + id) !== null;
    } catch {
      return false;
    }
  }
  async get(id) {
    const db = await this.settled();
    if (!db || this.memory.has(id) || this.sharedChanges.has(id)) this.mergeCheckpoint(id);
    const local = this.memory.get(id);
    let stored;
    try {
      stored = db ? await request(db.transaction('runs').objectStore('runs').get(id)) : null;
    } catch (e) {
      if (!local) throw e;
    }
    if (stored && !validRun(stored)) {
      if (!local) throw Error('历史记录格式异常');
      stored = null;
    }
    return local && (!stored || (local.revision || 0) >= (stored.revision || 0)) ? local : stored;
  }
}

export function portName(node, key) {
  return node?.config?.portLabels?.[key] || outputSlots(node)[key] || key;
}
export function scopeName(record, key) {
  const path = JSON.parse(key),
    names = [],
    ancestors = [];
  for (const id of path) {
    const parent = record?.scopes[JSON.stringify(ancestors)];
    names.push(parent?.nodes.find(n => n.id === id)?.label || id);
    ancestors.push(id);
  }
  return names.join(' › ') || '退款主流程';
}
export function sameRoute(a, b) {
  function traversed(run) {
    const edges = new Set();
    for (const [scope, g] of Object.entries(run.scopes)) {
      const used = new Set(g.used);
      for (const e of g.edges)
        if (used.has(e.id)) edges.add(JSON.stringify([scope, e.from, e.fromPort || 'out', e.to]));
    }
    return edges;
  }
  const left = traversed(a),
    right = traversed(b);
  return left.size === right.size && [...left].every(k => right.has(k));
}
