import { $, el } from '../../shared/dom.js';
import { refundSamples, releaseSamples } from '../../workflow/refund/flow.js';
import { assembleRoot } from '../../workflow/subgraphs.js';
import { graphSignature } from '../versions.js';
import { renderBatch } from './results.js';

function similarField(key, fields) {
  const a = key.toLowerCase();
  return fields.find(field => {
    const b = field.toLowerCase();
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    return (
      a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i + 1)
    );
  });
}

export class ReleaseDialog {
  constructor(workspace) {
    this.workspace = workspace;
    this.b = workspace.b;
    this.dialog = $('release-dialog');
    this.ticket = 0;
    for (const { id, label } of releaseSamples) $('release-sample').add(new Option(label, id));
    $('release-sample').add(new Option('自定义原话', 'custom'));
    $('release-one').onclick = () => {
      this.mode(false);
      this.run();
    };
    $('release-all').onclick = $('batch-rerun').onclick = () => {
      this.mode(true);
      this.compare();
    };
    $('release-close').onclick = $('release-edit').onclick = () => this.dialog.close();
    $('release-sample').onchange = () => {
      if ($('release-sample').value === 'custom') {
        $('release-input').focus();
        return;
      }
      this.fillSample();
      this.run();
    };
    $('release-input').oninput = () => {
      $('release-sample').value = 'custom';
      this.invalidate('原话已修改，请重新运行样本。');
    };
    $('release-run').onclick = () => this.run();
    $('release-confirm').onclick = () => this.publish();
    this.dialog.addEventListener('close', () => {
      if (!this.dialog.open) {
        this.ticket++;
        this.preview = null;
      }
    });
  }
  fillSample() {
    const sample = refundSamples[$('release-sample').value];
    if (sample) $('release-input').value = sample;
  }
  open(ctx, batch = false) {
    this.ctx = ctx;
    $('release-heading').textContent = ctx.name + ' · 发布预览';
    this.mode(batch);
    this.fillSample();
    this.dialog.showModal();
    return batch ? this.compare() : this.run();
  }
  mode(batch) {
    this.batch = batch;
    this.dialog.classList.toggle('with-batch', batch);
    $('release-single').hidden = batch;
    $('release-batch').hidden = !batch;
    $('release-one').setAttribute('aria-pressed', String(!batch));
    $('release-all').setAttribute('aria-pressed', String(batch));
  }
  invalidate(message) {
    this.ticket++;
    this.preview = null;
    $('release-confirm').disabled = true;
    $('release-confirm').textContent = '确认发布';
    $('release-status').textContent = message;
    $('release-reply').hidden = true;
    $('release-problems').replaceChildren();
    delete $('release-result').dataset.state;
    $('batch-status').textContent = message;
    $('batch-note').hidden = true;
    $('batch-rows').replaceChildren();
  }
  versionChanged(key) {
    if (this.dialog.open && key.includes(JSON.stringify([this.ctx.path[0]]).slice(0, -1)))
      this.invalidate(
        this.batch ? '本地版本或草稿已更新，请重新对比全部样本。' : '本地版本或草稿已更新，请重新运行样本。'
      );
  }
  options(draft) {
    return { root: assembleRoot(draft, this.b.lab.parents), text: $('release-input').value.trim() };
  }
  async compare() {
    const { ctx, b, workspace } = this;
    this.invalidate('正在对比全部样本…');
    const ticket = this.ticket;
    try {
      const draft = ctx.draft(),
        result = await workspace.versions.compare(ctx.path, draft, ctx.owner, b.mobile, this.options(draft));
      if (ticket !== this.ticket || !this.dialog.open) return;
      this.preview = result;
      renderBatch(result, $('batch-status'), $('batch-note'), $('batch-rows'), {
        problem: (p, container) => this.showProblem(p, container),
        node: (step, container) => {
          const path = [...JSON.parse(step.scope), step.node],
            own = ctx.path.slice(1);
          if (path.length <= own.length || !own.every((id, i) => path[i] === id)) return;
          const button = el('button', '在草稿画布定位');
          button.onclick = async () => {
            const n = await this.selectNode(path, own.length);
            if (n) {
              b.fit([n], true);
              b.nodeViews.get(n.id)?.querySelector('.node-content')?.focus();
            }
          };
          container.append(button);
        },
      });
      if (result.ok) this.confirmState(result.same, result.base);
    } catch (error) {
      if (ticket === this.ticket && this.dialog.open) this.fail(error);
    }
  }
  confirmState(same, base) {
    const confirm = $('release-confirm');
    confirm.textContent = same ? '当前版本已发布' : '确认发布 v' + (base + 1);
    confirm.disabled = !!same;
  }
  async run() {
    const { ctx, b, workspace } = this;
    this.invalidate('正在运行退款样本…');
    const ticket = this.ticket;
    try {
      const draft = ctx.draft(),
        options = this.options(draft),
        versions = workspace.versions;
      const result = await versions.preview(ctx.path, draft, ctx.owner, b.mobile, options);
      if (ticket !== this.ticket || !this.dialog.open) return;
      this.preview = result;
      const status = $('release-status'),
        reply = $('release-reply');
      $('release-result').dataset.state = result.ok ? 'ready' : 'error';
      status.textContent = result.ok
        ? result.ancestors?.length
          ? '内层草稿的样本回执'
          : '客户将看到的回执'
        : result.problems.length
          ? '模板字段需要修改'
          : result.error;
      if (result.approval) status.textContent += ' · ' + result.approval;
      if (result.reply) {
        reply.textContent = result.reply;
        reply.hidden = false;
      }
      if (result.ancestors?.length)
        $('release-problems').append(
          el(
            'p',
            '主流程已固定上层版本。内层发布后，按顺序重新发布上层才能生效：' + result.ancestors.join(' → ')
          )
        );
      for (const p of result.problems) this.showProblem(p);
      if (!result.ok) return;
      const latest = versions.read(ctx.path).versions.at(-1);
      const same =
        latest &&
        graphSignature(versions.resolve(draft, ctx.path, b.mobile)) === graphSignature(latest.graph);
      this.confirmState(same, latest?.number || 0);
    } catch (error) {
      if (ticket === this.ticket && this.dialog.open) this.fail(error);
    }
  }
  fail(error) {
    this.invalidate(error.message);
    $('release-result').dataset.state = 'error';
  }
  showProblem(p, container = $('release-problems')) {
    const section = el('section', null, 'release-problem');
    section.append(el('strong', p.names.join(' › ')));
    if (p.sampled === false) section.append(el('small', '样本未经过此模板，按上游可提供的字段检查。'));
    const example = el('pre');
    let cursor = 0;
    for (const issue of p.issues) {
      example.append(
        p.pattern.slice(cursor, issue.start),
        el('mark', p.pattern.slice(issue.start, issue.end))
      );
      cursor = issue.end;
    }
    example.append(p.pattern.slice(cursor));
    section.append(example);
    for (const issue of p.issues) {
      const suggestion = issue.key && !issue.empty && similarField(issue.key, p.fields);
      section.append(el('p', issue.message + (suggestion ? '，是否想写 ' + suggestion + '？' : '')));
    }
    if (p.fields.length) {
      const details = el('details');
      details.append(el('summary', '查看此处可用字段'), el('small', p.fields.join('、')));
      section.append(details);
    }
    const own = this.ctx.path.slice(1);
    if (own.every((id, i) => p.ids[i] === id)) {
      const edit = el('button', '定位并修改');
      edit.dataset.tourId = 'release.fix';
      edit.onclick = () => this.locate(p, own.length);
      section.append(edit);
    }
    container.append(section);
  }
  async selectNode(ids, depth) {
    this.dialog.close();
    const b = this.b;
    for (const id of ids.slice(depth, -1)) {
      if (b.graph.byId.get(id)?.type !== 'subflow') return b.notify('请进入对应的子流程版本查看此节点。');
      await b.lab.enter(id);
    }
    const id = ids.at(-1);
    if (!b.graph.byId.has(id)) return b.notify('当前草稿中没有该版本的节点。');
    b.selected = id;
    b.lab.focus = id;
    b.lab.syncSelection();
    b.positions();
    b.requestDraw();
    return b.graph.byId.get(id);
  }
  async locate(problem, depth) {
    if (!(await this.selectNode(problem.ids, depth))) return;
    const field = $('lab-fields').querySelector('[data-field=pattern]');
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      field.focus();
      if (field.value === problem.pattern) {
        const issue = problem.issues[0];
        field.setSelectionRange(issue.start, issue.end);
      }
    }
  }
  async publish() {
    const { ctx, workspace, b } = this;
    if (!this.preview?.ok || workspace.publishing) return;
    workspace.publishing = true;
    $('release-confirm').disabled = true;
    workspace.sync();
    try {
      const draft = ctx.draft(),
        release = await workspace.versions.publish(ctx.path, draft, ctx.owner, b.mobile, {
          ...this.options(draft),
          preview: this.preview,
        });
      if (b.session.signal.aborted) return;
      this.dialog.close();
      b.notify('已在本地发布「' + ctx.name + '」v' + release.number);
    } catch (error) {
      if (!b.session.signal.aborted) this.fail(error);
    } finally {
      workspace.publishing = false;
      if (!b.session.signal.aborted) workspace.sync();
    }
  }
}
