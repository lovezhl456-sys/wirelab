import { $ } from '../shared/dom.js';
import { snapshot } from '../workflow/graph.js';

export class RefundForks {
  constructor(session) {
    this.session = session;
    $('rd-fork').onclick = () => this.create();
    $('fork-checkpoint').onclick = () => session.route.history.openCheckpoint(this.seed.id);
  }
  get active() {
    return this.seed && this.session.board.autosave?.scene === 'fork/' + this.seed.id ? this.seed : null;
  }
  locked() {
    if (this.session.clock?.mode !== 'paused') return false;
    const hint = 'A 已暂停。点「派生新运行」复制原话和画布，可在 B 修改。';
    $('rd-status').textContent = hint;
    this.session.board.notify(hint);
    return true;
  }
  async create() {
    if (this.session.board.session.course) return;
    const s = this.session,
      b = s.board,
      record = s.route.record;
    if (s.clock?.mode !== 'paused' || !record || this.creating) return;
    this.creating = true;
    let target;
    try {
      target = window.open('about:blank', '_blank');
      if (target) target.opener = null;
      const url = new URL(location.href),
        id = crypto.randomUUID();
      url.search = '';
      url.searchParams.set('flow', 'refund');
      url.searchParams.set('fork', id);
      const point = b.edgeBreaks?.hit?.label || s.inspector.latest?.title || '流程入口';
      const copy = structuredClone(record);
      Object.assign(copy, {
        id,
        kind: 'fork-point',
        sourceId: record.id,
        state: 'paused',
        ended: Date.now(),
        revision: 1,
        pausePoint: point,
        editor: snapshot(s.executionGraph),
        edgeStops: b.edgeBreaks?.exportRules() || [],
      });
      const store = s.route.store;
      await store.settled();
      await store.persist(copy);
      if (!store.shared(id)) throw Error('浏览器存储无法跨标签共享，原运行仍停在这里。');
      if (target && !target.closed) target.location.replace(url.href);
      else {
        const link = $('fork-link');
        link.href = url.href;
        link.hidden = false;
      }
      b.notify('已保留 A 的暂停现场，B 使用独立草稿。');
    } catch (error) {
      if (target && !target.closed) target.close();
      b.notify(error.message);
      $('rd-status').textContent = error.message;
    } finally {
      this.creating = false;
    }
  }
  async load(id, navigation) {
    const s = this.session,
      b = s.board,
      seed = await s.route.store.get(id);
    if (seed?.kind !== 'fork-point' || !seed.editor)
      throw Error('未找到这份派生现场，请在源运行暂停时重新派生。');
    this.seed = seed;
    const opened = await b.autosave.open(
      'fork/' + id,
      () => structuredClone(seed.editor),
      '已打开 B 的独立草稿',
      navigation
    );
    if (opened) {
      $('refund-input').value = seed.requestText;
      s.forks.sync();
    }
    return opened;
  }
  sync() {
    const seed = this.active;
    $('fork-banner').hidden = !seed;
    if (seed) $('fork-origin').textContent = '派生 B · A 暂停在「' + seed.pausePoint + '」 · B 从入口运行';
  }
}
