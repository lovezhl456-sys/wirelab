import { $, htmlElements } from '../shared/dom.js';
import { ReplayPanel } from './replay.js';
import { toggleRunPick } from './comparison.js';
import { rootScope, scopeName, subject, when } from './archive.js';
import { HistoryCanvas } from './canvas.js';
import { versionName } from '../workflow/subgraphs.js';

function legendItem(color, label) {
  const item = document.createElement('span'),
    swatch = document.createElement('i');
  swatch.className = 'swatch ' + color;
  item.append(swatch, document.createTextNode(label));
  return item;
}
export class RefundHistory {
  constructor(store, board) {
    this.store = store;
    this.board = board;
    this.version = 0;
    this.picks = [];
    this.limit = 50;
    this.rows = [];
    this.replay = new ReplayPanel(this);
    this.canvas = new HistoryCanvas(
      $('archive-svg'),
      id => {
        this.replay.stop();
        this.inspect(id);
      },
      id => this.enterChild(id)
    );
    $('archive-open').onclick = () => this.open();
    $('tab-history').onclick = () => this.openList();
    window.addEventListener(
      'keydown',
      e => {
        if (
          !board.suspended &&
          this.opened &&
          e.key === 'Escape' &&
          !document.querySelector('dialog[open]')
        ) {
          e.preventDefault();
          this.close();
        }
      },
      { signal: board.session.signal }
    );
    $('tab-chat').onclick = () => (this.board.refund?.visible ? this.tab('chat') : this.close());
    $('archive-close').onclick = () => this.close();
    $('archive-single').onclick = () => {
      this.a = this.picks[0] || this.a;
      this.comparing = false;
      this.picks = [];
      this.refresh();
    };
    $('archive-compare').onclick = () => {
      if (!this.comparing) {
        this.comparing = true;
        this.picks = [];
        this.refresh();
      }
    };
    $('clear-picks').onclick = () => {
      this.picks = [];
      this.refresh();
    };
    $('archive-search').oninput = () => {
      this.limit = 50;
      this.list();
    };
    $('archive-scope').onchange = () => {
      this.replay.stop();
      this.scope = $('archive-scope').value;
      this.draw();
    };
    $('archive-parent').onclick = () => {
      this.replay.stop();
      const path = JSON.parse(this.scope),
        node = path.pop();
      this.scope = JSON.stringify(path);
      this.draw();
      this.inspect(node);
    };
    $('archive-fit').onclick = () => this.canvas.fit();
    $('archive-minus').onclick = () => this.canvas.zoom(1 / 1.3);
    $('archive-plus').onclick = () => this.canvas.zoom(1.3);
    $('archive-locate').onclick = () => {
      if (!this.diff?.node) return;
      this.replay.stop();
      this.replay.move(this.replay.breakpoint);
      if (this.board.studio?.mode !== 'fly') this.canvas.focus(this.diff.node);
    };
  }
  tab(which) {
    const history = which === 'history';
    $('tab-chat').setAttribute('aria-pressed', String(!history));
    $('tab-history').setAttribute('aria-pressed', String(history));
    $('archive-sidebar').hidden = !history;
    $('chat-messages').hidden = $('chat-compose').hidden = history;
    // 会话与历史列表共享 A/B 选择；在窄屏可留在左栏继续点第二条。
    this.leftTab = which;
  }
  show(which) {
    this.opened = true;
    this.board.covered = true;
    $('refund-chat').hidden = false;
    $('archive-panel').hidden = false;
    document.querySelector('.workspace').classList.add('history-open');
    this.tab(which);
    this.board.studio?.place();
  }
  close(retain = false) {
    if (!this.opened) return;
    ++this.version;
    this.opened = false;
    this.board.covered = false;
    this.board.requestDraw();
    this.replay.stop();
    this.tab('chat');
    $('archive-panel').hidden = true;
    document.querySelector('.workspace').classList.remove('history-open');
    $('refund-chat').hidden = !this.board.refund?.visible;
    if (!retain) {
      this.picks = [];
      this.comparing = false;
    }
    this.selectionUI();
    $('compare-tray').hidden = true;
    this.board.studio?.place();
  }
  async openList() {
    if (!this.opened) return this.open();
    this.tab('history');
    this.list();
    const token = this.version;
    try {
      const rows = await this.store.list();
      if (token !== this.version || !this.opened) return;
      this.rows = rows;
      $('archive-count').textContent = rows.length + ' 次';
      this.list();
    } catch {
      if (token === this.version) $('archive-count').textContent = '读取失败，请重试';
    }
  }
  open(runId, autoplay = Boolean(runId)) {
    this.direct = null;
    this.show(runId ? 'chat' : 'history');
    if (runId) {
      this.a = runId;
      this.picks = [];
      this.comparing = false;
    }
    return this.refresh(autoplay);
  }
  openCheckpoint(id) {
    this.direct = this.a = id;
    this.picks = [];
    this.comparing = false;
    this.show('history');
    return this.refresh(false);
  }
  enterChild(id) {
    this.replay.stop();
    const scope = JSON.stringify([...JSON.parse(this.scope), id]);
    if (!this.left?.scopes[scope] && !this.right?.scopes[scope]) {
      this.inspect(id);
      return;
    }
    this.scope = scope;
    this.draw();
  }
  async openCall(id, call) {
    await this.open(id, false);
    if (!this.opened || this.left?.id !== id || !this.left.scopes[call.scope]) return;
    const first = this.replay.frames.findIndex(
      f => f.a?.scope === call.scope && (call.visit == null || f.a.call === call.visit)
    );
    if (first >= 0) this.replay.move(first);
    else {
      this.scope = call.scope;
      this.draw();
    }
  }
  compare(ids, autoplay = false) {
    this.show('history');
    this.comparing = true;
    this.picks = [...ids];
    return this.refresh(autoplay);
  }
  pick(id, which) {
    this.show(which);
    this.comparing = true;
    toggleRunPick(this.picks, id);
    return this.refresh(this.picks.length === 2);
  }
  selectionUI() {
    $('archive-single').setAttribute('aria-pressed', String(!this.comparing));
    $('archive-compare').setAttribute('aria-pressed', String(!!this.comparing));
    $('compare-tray').hidden = !this.comparing || !this.opened;
    $('compare-hint').textContent = [
      '请选择第一条记录 A。',
      '已选 A，请再点一条作为 B。',
      '已选 A、B。点其他记录可替换 B。',
    ][this.picks.length];
    $('clear-picks').hidden = !this.picks.length;
    for (const btn of htmlElements($('chat-messages'), '.chat-open-run')) {
      btn.setAttribute('aria-pressed', String(this.opened && !this.comparing && btn.dataset.run === this.a));
    }
    for (const btn of htmlElements($('chat-messages'), '.chat-compare-run')) {
      const index = this.picks.indexOf(btn.dataset.run);
      btn.setAttribute('aria-pressed', String(index !== -1));
      btn.dataset.side = ['a', 'b'][index] || '';
      btn.textContent = index === -1 ? '加入对比' : '已选 ' + (index === 0 ? 'A' : 'B');
    }
  }
  list() {
    const needle = $('archive-search').value.trim().toLowerCase(),
      list = $('archive-list'),
      scroll = list.scrollTop;
    list.replaceChildren();
    const matches = needle
      ? this.rows.filter(row =>
          (when(row) + ' ' + subject(row) + ' ' + (row.requestText || '')).toLowerCase().includes(needle)
        )
      : this.rows;
    for (const row of matches.slice(0, this.limit)) {
      const label = subject(row);
      const btn = document.createElement('button'),
        top = document.createElement('strong'),
        bottom = document.createElement('small');
      const index = this.picks.indexOf(row.id);
      btn.type = 'button';
      btn.dataset.run = row.id;
      btn.setAttribute('aria-pressed', String(this.comparing ? index !== -1 : row.id === this.a));
      if (index !== -1) {
        btn.dataset.side = index === 0 ? 'a' : 'b';
        const mark = document.createElement('b');
        mark.className = index === 0 ? 'side-a' : 'side-b';
        mark.textContent = index === 0 ? 'A' : 'B';
        top.append(mark, ' ');
      }
      top.append(label);
      bottom.textContent = when(row);
      btn.append(top, bottom);
      btn.onclick = () => {
        if (this.comparing) this.pick(row.id, 'history');
        else {
          this.a = row.id;
          this.refresh(true);
        }
      };
      list.append(btn);
    }
    if (matches.length > this.limit) {
      const more = document.createElement('button');
      more.textContent = '显示更多（' + this.limit + ' / ' + matches.length + '）';
      more.onclick = () => {
        this.limit += 50;
        this.list();
      };
      list.append(more);
    }
    if (!list.childElementCount) list.textContent = this.rows.length ? '没有匹配的记录' : '还没有运行记录';
    list.scrollTop = scroll;
  }
  async refresh(autoplay = false) {
    this.replay.stop();
    const token = ++this.version;
    this.selectionUI();
    const empty = $('archive-empty'),
      work = $('archive-work');
    empty.hidden = false;
    empty.textContent = '正在读取记录…';
    work.hidden = true;
    try {
      const rows = await this.store.list();
      if (token !== this.version) return;
      this.rows = rows;
      this.picks = this.picks.filter(id => rows.some(r => r.id === id));
      const hasSelected = this.a && (this.direct === this.a || rows.some(r => r.id === this.a));
      const aId = this.comparing ? this.picks[0] : hasSelected ? this.a : rows[0]?.id;
      const bId = this.comparing ? this.picks[1] : null;
      this.a = aId;
      $('archive-count').textContent = rows.length + ' 次';
      this.selectionUI();
      this.list();
      $('archive-title').textContent = this.comparing ? '运行对比' : '流程回放';
      if (!aId) {
        this.left = this.right = this.diff = null;
        this.replay.clear();
        this.board.studio?.schedule();
        empty.textContent = rows.length
          ? '在左侧点选要对比的两条记录。'
          : '还没有历史记录。点左侧「对话」，发送第一条消息即可开始。';
        return;
      }
      const [a, b] = await Promise.all([this.store.get(aId), bId ? this.store.get(bId) : null]);
      if (token !== this.version) return;
      if (!a || (bId && !b)) throw Error('没有找到记录');
      this.left = a;
      this.right = b;
      this.diff = this.replay.reset(a, b);
      $('archive-panel').classList.toggle('with-comparison', !!b);
      const labels = $('archive-run-labels');
      labels.replaceChildren();
      for (const [key, r] of [
        ['A', a],
        ['B', b],
      ]) {
        if (!r) continue;
        const line = document.createElement('span');
        if (this.comparing) {
          const tag = document.createElement('b');
          tag.className = 'side-' + key.toLowerCase();
          tag.textContent = key;
          line.append(tag, ' ');
        }
        line.append(subject(r) + ' · ' + when(r));
        labels.append(line);
      }
      if (!b && a.checkpointId && a.kind !== 'fork-point') {
        for (const { name, fn } of [
          { name: '查看 A 暂停现场', fn: () => this.openCheckpoint(a.checkpointId) },
          { name: '对比 A/B', fn: () => this.compare([a.sourceId, a.id]) },
        ]) {
          const button = document.createElement('button');
          button.textContent = name;
          button.onclick = fn;
          labels.append(button);
        }
      }
      if (a.kind === 'fork-point') labels.append('停在「' + a.pausePoint + '」');
      this.scope = this.diff?.scope || rootScope;
      this.drawnScope = null;
      const scopes = new Set([...Object.keys(a.scopes), ...Object.keys(b?.scopes || {})]);
      $('archive-scope').replaceChildren(
        ...[...scopes].map(k => new Option(scopeName(a.scopes[k] ? a : b, k), k))
      );
      empty.hidden = true;
      work.hidden = false;
      this.draw();
      if (autoplay) {
        this.replay.play();
        if (matchMedia('(max-width:700px)').matches) $('archive-panel').scrollIntoView({ block: 'start' });
      }
    } catch {
      if (token === this.version) {
        work.hidden = true;
        empty.hidden = false;
        empty.textContent = '读取历史记录失败，请重新选择记录。';
      }
    }
  }
  draw() {
    this.board.studio?.beforeHistoryDraw();
    const a = this.left,
      b = this.right,
      scope = this.scope,
      d = this.diff,
      { cursor, frames, breakpoint } = this.replay;
    const x = this.replay.viewAt(a, 'a', scope),
      y = this.replay.viewAt(b, 'b', scope);
    const frame = cursor === null ? null : frames[cursor],
      showDiff = cursor === null || (cursor >= breakpoint && breakpoint >= 0);
    const counts = this.canvas.draw(x, y, !!b, showDiff && d?.scope === scope ? d.node : null);
    this.drawnScope = scope;
    this.canvas.diffTag.textContent = d?.output ? '首个输出变化' : '首个分歧';
    const current = frame?.scope === scope ? this.canvas.nodeEls.get(frame.node) : null;
    if (current !== this.current) {
      this.current?.classList.remove('replay-current');
      current?.classList.add('replay-current');
      this.current = current;
    }
    $('archive-scope').value = scope;
    const path = JSON.parse(scope),
      id = path.pop(),
      parent = JSON.stringify(path);
    $('archive-parent').hidden = id == null;
    const version = run =>
      run.scopes[scope]
        ? versionName(run.scopes[parent]?.nodes.find(n => n.id === id)?.releaseVersion)
        : '未调用';
    $('archive-sub-version').textContent =
      id == null ? '' : b ? 'A ' + version(a) + ' / B ' + version(b) : version(a);
    const legend = $('archive-legend');
    legend.replaceChildren(legendItem('common', (b ? '共同' : '经过') + ' ' + counts.common + ' 条'));
    if (b)
      legend.append(legendItem('a', '仅 A ' + counts.a + ' 条'), legendItem('b', '仅 B ' + counts.b + ' 条'));
    legend.append(legendItem('unused', '未经过'));
    const finding = $('archive-finding');
    finding.removeAttribute('title');
    $('archive-locate').hidden = !d?.node;
    $('archive-locate').textContent = d?.output ? '定位输出变化' : '定位分歧';
    if (!b) finding.textContent = subject(a) + ' · ' + when(a);
    else if (d?.node && !showDiff && cursor !== null) {
      finding.textContent = d.output
        ? '同步回放 · 关注字段首次不同时暂停'
        : '同步回放 · 遇到首个不同出口会暂停';
    } else if (d.node) {
      const n = a.scopes[d.scope].nodes.find(n => n.id === d.node);
      finding.textContent =
        (d.output ? '首个输出变化 · ' : '首个分歧 · ') +
        n.label +
        (d.scope !== rootScope ? '（' + scopeName(a, d.scope) + '）' : '') +
        (d.output ? ' · ' + d.labels.join('、') : '');
      finding.title = d.output ? '按两次已记录且配对的节点输出定位' : '按运行 A 实际发送连线的顺序定位';
    } else if (d.output) {
      finding.textContent = d.comparable
        ? '已配对的 ' + d.comparable + ' 个输出中，关注字段均一致'
        : '这两次运行暂无可配对的输出快照';
    } else {
      const partial = [a, b].some(r => r.state !== 'complete');
      finding.textContent = d.equal
        ? partial
          ? '截至已记录的位置，两条链路相同'
          : '两次经过的连线完全相同'
        : partial
          ? '执行进度不同，尚未发现两次选了不同出口'
          : '实际经过的连线不同，没有共同节点上的不同出口';
    }
    if (frame?.scope === scope) this.inspect(frame.node, cursor);
    else if (cursor === null && d?.scope === scope) this.inspect(d.node, breakpoint);
    else {
      this.canvas.select(null);
      this.replay.pair = null;
      $('archive-fields').hidden = true;
      $('archive-detail').textContent = b
        ? '点画布节点并排查看两次运行的输入、输出和选路原因。'
        : '点画布节点查看该次运行走过的出口。';
    }
    this.board.studio?.historyDrawn();
  }
  inspect(id, prefer) {
    this.canvas.select(id);
    const detail = $('archive-detail');
    detail.replaceChildren();
    this.replay.inspect(this.scope, id, prefer);
    this.board.studio?.inspected(id);
    if (this.canvas.nodes.get(id)?.type === 'subflow') {
      const scope = JSON.stringify([...JSON.parse(this.scope), id]);
      if (this.left?.scopes[scope] || this.right?.scopes[scope]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = '查看内部运行 ↗';
        button.onclick = () => this.enterChild(id);
        detail.append(button);
      } else detail.textContent = '本次记录没有此子流程的内部调用。';
    }
  }
}
