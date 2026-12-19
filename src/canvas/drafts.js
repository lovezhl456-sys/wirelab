import { assembleRoot } from '../workflow/subgraphs.js';
import { $ as element } from '../shared/dom.js';
import { snapshot } from '../workflow/graph.js';

const prefix = 'wirelab.canvas.v1.';
const validCamera = v => v && [v.x, v.y, v.k, v.width, v.height].every(Number.isFinite) && v.k > 0;
const camera = (view, width, height) => ({ ...view, width, height });
function read(board, key) {
  const raw = board.session.local().getItem(key);
  return raw ? JSON.parse(raw) : null;
}

export class CanvasDrafts {
  constructor(board) {
    this.b = board;
    this.state = element('draft-state');
    this.loading = false;
    this.temporary = new Map();
    const { signal } = board.session;
    signal.addEventListener('abort', () => clearTimeout(this.timer), { once: true });
    if (board.session.course) return;
    const flush = () => this.flush();
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flush();
    });
  }
  changed(content = true) {
    if (!this.key || this.loading || this.b.session.signal.aborted || this.b.suspended) return;
    if (content) {
      this.dirty = true;
      this.state.textContent = '保存中…';
    }
    this.moved = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 260);
  }
  location() {
    const b = this.b,
      parents = b.lab.parents;
    return {
      path: parents.map(p => p.id),
      views: [
        ...parents.map(p => camera(p.view, p.width, p.height)),
        camera(b.view, b.canvas.clientWidth, b.canvas.clientHeight),
      ],
      selected: b.selected,
    };
  }
  flush() {
    clearTimeout(this.timer);
    if (!this.key || this.loading || (!this.dirty && !this.moved)) return;
    const original = this.key,
      where = this.location();
    const graph = this.dirty
      ? assembleRoot(snapshot(this.b.graph), this.b.lab.parents)
      : this.temporary.get(original)?.graph;
    try {
      if (graph) {
        let saved;
        try {
          saved = read(this.b, original);
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
          saved = { revision: 'invalid' };
        }
        if (saved && saved.revision !== this.revision) {
          this.copy = crypto.randomUUID();
          this.key = prefix + this.scene + '.copy.' + this.copy;
          this.updateURL();
          this.b.edgeBreaks?.moveTo(this.key);
        }
        const revision = crypto.randomUUID();
        this.b.session.local().setItem(this.key, JSON.stringify({ revision, graph }));
        this.revision = revision;
      }
      const json = JSON.stringify(where);
      this.b.session.local().setItem(this.key + '.view', json);
      try {
        this.b.session.view().setItem(this.key + '.view', json);
      } catch {}
      this.temporary.delete(original);
      this.state.textContent = this.copy ? '本页副本已保存' : '已保存';
    } catch {
      this.temporary.set(this.key, { graph, where });
      this.state.textContent = '暂存本页 · 无法写入浏览器';
    }
    this.moved = this.dirty = false;
  }
  updateURL() {
    if (this.b.session.course) return;
    const url = new URL(location.href);
    for (const k of ['flow', 'node', 'fork', 'draft', 'subflow', 'subview', 'history'])
      url.searchParams.delete(k);
    if (this.scene === 'refund' || this.scene.startsWith('fork/')) url.searchParams.set('flow', 'refund');
    if (this.scene.startsWith('fork/')) url.searchParams.set('fork', this.scene.slice(5));
    if (this.scene.startsWith('lab/')) url.searchParams.set('node', this.scene.slice(4));
    if (this.copy) url.searchParams.set('draft', this.copy);
    history.replaceState(history.state, '', url);
  }
  navigated() {
    if (!this.key || this.loading || this.b.session.signal.aborted || this.b.suspended) return;
    const url = new URL(location.href);
    if (!this.b.session.course && (url.searchParams.has('subflow') || url.searchParams.has('subview'))) {
      url.searchParams.delete('subview');
      url.searchParams.delete('subflow');
      history.replaceState(history.state, '', url);
    }
    this.changed(false);
  }
  /** @param {{
   *   boot?:boolean, path?:string[], fitOnly?:boolean,
   *   entry?:{copy?:string, location?:ReturnType<CanvasDrafts['location']>, data:object}
   * }} [options] */
  async open(scene, fallback, label, options = {}) {
    const { boot = false, path, fitOnly = false, entry } = options;
    const b = this.b;
    if (b.busy || this.loading || b.refund?.editLocked?.()) return false;
    this.flush();
    this.loading = true;
    try {
      const requested = boot ? b.session.params.get('draft') : null;
      let copy = entry?.copy || (requested && /^[a-f0-9-]{36}$/i.test(requested) ? requested : null);
      let key = prefix + scene + (copy ? '.copy.' + copy : '');
      let saved,
        where,
        unavailable = false;
      try {
        saved = read(b, key);
        let current;
        try {
          current = this.b.session.view().getItem(key + '.view');
        } catch {}
        where = current ? JSON.parse(current) : read(b, key + '.view');
      } catch {
        unavailable = true;
      }
      const temp = this.temporary.get(key);
      if (temp) where = temp.where;
      if (entry) where = entry.location;
      const back =
        boot || entry
          ? []
          : [
              ...(b.lab.parents[0]?.back || b.back),
              {
                ...b.historyEntry(assembleRoot(snapshot(b.graph), b.lab.parents)),
                location: this.location(),
              },
            ].slice(-50);
      const graph = entry?.data || temp?.graph || saved?.graph || fallback();
      if (!(await b.install(graph, label, null, true))) {
        if (!saved || !(await b.install(fallback(), '草稿格式异常，已打开示例', null, true))) return false;
        copy = crypto.randomUUID();
        key = prefix + scene + '.copy.' + copy;
        unavailable = true;
      }
      this.scene = scene;
      this.key = key;
      this.copy = copy;
      this.revision = saved?.revision;
      b.refund?.forks.sync();
      b.edgeBreaks.activate(key);
      if (b.refund?.forks.active) b.edgeBreaks.inherit(b.refund.forks.active.edgeStops);
      this.dirty = this.moved = false;
      b.lab.parents = [];
      b.back = back;
      b.forward = [];
      b.persistentEdit = !!saved;
      b.lab.focus = b.selected = null;
      b.lab.breadcrumb();
      b.lab.syncSelection();
      b.refreshHistory();
      if (!boot || (copy && requested !== copy)) this.updateURL();
      const restoreView = v => {
        if (validCamera(v)) {
          const width = b.canvas.clientWidth,
            height = b.canvas.clientHeight;
          b.canvasSize = { width, height };
          b.view = {
            x: v.x + (width - v.width) / 2,
            y: v.y + (height - v.height) / 2,
            k: Math.max(0.22, Math.min(2.7, v.k)),
          };
          b.fitted = null;
          b.transform();
        }
      };
      const savedPath = Array.isArray(where?.path) ? where.path : [],
        wanted = path || (fitOnly ? [] : savedPath);
      if (!fitOnly) restoreView(where?.views?.[0]);
      let same = true;
      for (const [i, id] of wanted.entries()) {
        if (b.graph.byId.get(id)?.type !== 'subflow') break;
        await b.lab.enter(id);
        if (b.lab.parents.at(-1)?.id !== id) break;
        same = same && savedPath[i] === id;
        if (same) restoreView(where?.views?.[i + 1]);
      }
      if (same && b.lab.parents.length === savedPath.length && b.graph.byId.has(where?.selected)) {
        b.selected = where.selected;
        b.lab.syncSelection();
        b.positions();
      }
      this.state.textContent = temp
        ? '已恢复本页暂存'
        : unavailable
          ? '草稿读取受限'
          : saved
            ? '已恢复草稿'
            : '本地草稿';
      b.requestDraw();
      return true;
    } finally {
      this.loading = false;
    }
  }
}
