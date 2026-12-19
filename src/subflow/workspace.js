import { snapshot } from '../workflow/graph.js';
import { childExample } from '../workflow/examples.js';
import { SubflowVersions, workspaceOf, graphSignature } from './versions.js';
import { $ } from '../shared/dom.js';

export class SubflowWorkspace {
  /** @type {import('./release/dialog.js').ReleaseDialog} */
  releaseDialog;
  /** @type {import('./panel.js').SubflowPanel} */
  panel;
  publishing = false;
  constructor(board) {
    this.b = board;
    this.versions = board.session.course
      ? new SubflowVersions(board.session.local, null)
      : new SubflowVersions();
    this.intent = 0;
    $('child-runs').onclick = () => this.openEditor('runs');
    $('child-versions').onclick = () => this.openEditor('versions');
    $('child-publish').onclick = () => this.openPreview();
    if (board.session.course) return;
    window.addEventListener('storage', e => {
      if (board.suspended || !e.key?.startsWith('wirelab.subflow.versions.')) return;
      this.cards();
      this.sync();
      this.releaseDialog?.versionChanged(e.key);
      if (this.panel?.dialog.open) this.panel.render();
    });
  }
  editPath() {
    const b = this.b,
      parents = b.lab.parents;
    return (
      parents.at(-1)?.path || [
        b.autosave?.scene?.startsWith('fork/') ? b.autosave.scene : workspaceOf(b.graph),
      ]
    );
  }
  editorContext() {
    const b = this.b,
      parent = b.lab.parents.at(-1);
    if (!parent) return null;
    return {
      path: parent.path,
      name: parent.name,
      owner: parent.graph.nodes.find(n => n.id === parent.id),
      draft: () => snapshot(b.graph),
    };
  }
  cards() {
    const path = this.editPath();
    for (const n of this.b.graph.nodes) {
      if (n.type !== 'subflow') continue;
      const caption = this.b.nodeViews.get(n.id)?.querySelector('.node-content small');
      if (!caption) continue;
      try {
        const latest = this.versions.read([...path, n.id]).versions.at(-1);
        caption.textContent = latest ? '子流程 · 已发布 v' + latest.number : '子流程 · 草稿';
      } catch {
        caption.textContent = '子流程 · 版本读取失败';
      }
    }
  }
  sync() {
    if (this.b.session.signal.aborted || this.b.suspended) return;
    const ctx = this.editorContext();
    if (!ctx) return;
    try {
      const latest = this.versions.read(ctx.path).versions.at(-1);
      const changed =
        latest &&
        graphSignature(this.versions.resolve(ctx.draft(), ctx.path, this.b.mobile)) !==
          graphSignature(latest.graph);
      $('child-release-state').textContent = latest
        ? changed
          ? '草稿有修改 · 生效 v' + latest.number
          : '已发布 v' + latest.number
        : '草稿 · 尚未发布';
      $('child-publish').disabled = !!this.publishing;
      $('child-publish').textContent = latest && !changed ? '预览回执' : '预览并发布';
    } catch (error) {
      $('child-release-state').textContent = error.message;
      $('child-publish').disabled = true;
    }
  }
  statusChanged() {
    if (!this.b.lab?.parents.length || this.statusFrame) return;
    this.statusFrame = requestAnimationFrame(() => {
      this.statusFrame = 0;
      this.sync();
    });
  }
  async openPreview(batch = false) {
    const ctx = this.editorContext();
    if (!ctx || this.publishing) return;
    try {
      const { ReleaseDialog } = await import('./release/dialog.js');
      if (this.b.session.signal.aborted || this.b.suspended || this.editorContext()?.path !== ctx.path)
        return;
      this.releaseDialog ??= new ReleaseDialog(this);
      await this.releaseDialog.open(ctx, batch);
    } catch (error) {
      this.b.notify(error.message);
    }
  }
  openEditor(tab) {
    const ctx = this.editorContext();
    if (ctx) this.open(ctx, tab);
  }
  live(n) {
    const b = this.b,
      source = b.refund?.controller ? b.refund : b.lab;
    const actual = source.executionGraph?.nodes.find(node => node.id === n.id) || n;
    this.open(
      {
        name: n.label || '子流程',
        path: [...this.editPath(), n.id],
        owner: n,
        preview: actual.child || childExample(b.mobile),
        version: actual.releaseVersion,
        watchId: (source === b.refund ? source.route.record : source.record)?.id,
      },
      'runs'
    );
  }
  async open(ctx, tab) {
    const graph = this.b.graph,
      ticket = ++this.intent;
    try {
      const [{ SubflowPanel }] = await Promise.all([import('./panel.js'), this.b.prepareWorkflow()]);
      if (
        this.b.session.signal.aborted ||
        this.b.suspended ||
        ticket !== this.intent ||
        graph !== this.b.graph
      )
        return;
      this.panel ??= new SubflowPanel(this.b, this.versions);
      this.panel.open(ctx, tab);
    } catch (error) {
      this.b.notify('子流程详情未能打开 · ' + error.message);
    }
  }
  changed() {
    this.panel?.changed();
  }
}
