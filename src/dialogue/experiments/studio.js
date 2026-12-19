import { $, el, htmlElements } from '../../shared/dom.js';
import {
  box,
  button,
  input,
  field,
  select,
  notice,
  hint,
  dataView,
  disclosure,
  memoryValues,
  roundPicker,
  caseTableView,
} from '../views/controls.js';
import { captureRun, branchTrial } from './trials.js';
import { canFork, graphOf, workflowOf } from '../engine/checkpoint.js';
import { changesLabel, evidenceAt } from '../engine/audit.js';
import { threshold, task } from '../../workflow/refund/binding.js';
import { saveRecord, directory, removeRecord, loadRecord } from '../library.js';

export async function openStudio({ signal, practice, state, binding, tab, round, pair, back, retry }) {
  const dialog = $('trial-dialog');
  const lifetime = new AbortController();
  signal?.addEventListener('abort', () => lifetime.abort(), { once: true, signal: lifetime.signal });
  const run = captureRun(state, binding, state.turns[0]?.input.slice(0, 40) || '退款会话');
  dialog.querySelector('[data-trial=history]').toggleAttribute('hidden', !!run.sim);
  const body = $('trial-body');
  let view;
  function page(title, section) {
    view?.abort();
    view = new AbortController();
    lifetime.signal.addEventListener('abort', () => view.abort(), { once: true, signal: view.signal });
    for (const btn of htmlElements(dialog, '[data-trial]'))
      btn.setAttribute('aria-pressed', String(btn.dataset.trial === section));
    $('trial-title').textContent = title;
    const content = box('trial-content');
    body.replaceChildren(content);
    body.scrollTop = 0;
    notice();
    return { content, signal: view.signal };
  }
  const studio = {
    page,
    run,
    practice,
    history,
    snapshot,
    fork,
    compare,
    evaluate,
    evaluation: evaluate,
    sample,
  };
  function snapshot(record, n, id) {
    const t = record.turns.find(t => t.round === n) || record.turns.at(-1);
    const { content } = page('本轮变化', 'snapshot');
    if (!t) {
      content.append(hint('先发一条客户消息。'));
      return;
    }
    const pick = roundPicker(record, t.round, r => snapshot(record, r, id));
    const next = button('从这里另试 ↗', () => fork(record, t.round, id), 'trial-main');
    next.disabled = !canFork(t);
    content.append(
      box(
        'trial-line',
        pick,
        button('存为样本', () => sample(record)),
        next
      )
    );
    if (!canFork(t)) content.append(hint('旧记录缺少执行前快照，只可回看。'));
    if (record.turns[0].round > 1)
      content.append(hint('前 ' + (record.turns[0].round - 1) + ' 轮原话未保存。'));
    const evidence = evidenceAt(record, record.turns.indexOf(t), true);
    const changes = t.after
      ? dataView(memoryValues(t.memory), memoryValues(t.after), ['执行读取', '本轮结束'], true)
      : hint('旧记录未保存本轮结束的记忆。');
    content.append(
      box(
        'trial-card',
        el('strong', record.name),
        el('p', '客户 · ' + t.input),
        el('p', '客服 · ' + t.reply)
      ),
      hint('业务写入 · ' + changesLabel(evidence.writes)),
      ...(evidence.cases.length || evidence.writes?.some(w => w.op === 'exchange')
        ? [caseTableView(evidence)]
        : []),
      el('h3', '执行读取 v' + t.memory.version + (t.after ? ' → 反馈后 v' + t.after.version : '')),
      changes,
      disclosure(
        '查看当轮完整记忆与策略',
        dataView(memoryValues(t.memory), memoryValues(t.after), ['当时读取', '反馈之后'])
      )
    );
    if (t.before)
      content.append(
        disclosure(
          '客户消息写入了什么',
          dataView(memoryValues(t.before.memory), memoryValues(t.memory), ['收到消息前', '执行读取'], true)
        )
      );
    if (t.intervention) content.append(hint('包含手动干预 · ' + t.intervention.map(d => d.key).join('、')));
    if (workflowOf(t).nodes?.length)
      content.append(
        button('查看逐步记录', () =>
          compare(record, record, t.round, { single: true, back: () => snapshot(record, t.round, id) })
        )
      );
  }
  async function history() {
    const { content, signal } = page('会话记录', 'history');
    const name = input(run.name);
    if (run.turns.length) {
      content.append(
        box(
          'trial-line',
          field('为当前会话命名', name),
          button(
            '保存会话',
            async () => {
              await saveRecord({ ...run, name: name.value });
              await history();
              notice('会话已保存到本机。');
            },
            'trial-main'
          ),
          button('存为样本', () => sample(run))
        )
      );
    }
    const all = await directory();
    if (signal.aborted) return;
    const estimate = await navigator.storage?.estimate?.().catch(() => null);
    if (signal.aborted) return;
    const available = estimate
      ? ' · 此站点可用约 ' + Math.floor((estimate.quota - estimate.usage) / 1048576) + ' MB'
      : '';
    const records = all.filter(m => m.kind === 'run');
    const usage = (all.reduce((n, m) => n + m.size, 0) / 1024).toFixed(1);
    const picks = [];
    const pair = button('对比所选会话', async () => {
      const [a, b] = await Promise.all(picks.map(loadRecord));
      if (!signal.aborted) await compare(a, b, 1, { back: history });
    });
    pair.disabled = true;
    content.append(
      box(
        'trial-line',
        hint(records.length + ' 份会话 · 本地记录与样本共 ' + usage + ' KB（估算）' + available),
        pair
      ),
      hint('新建会话前自动归档。按 A、B 的顺序选两条可同步回放。记录只保存在本浏览器。')
    );
    if (!records.length)
      content.append(box('trial-empty', '尚无归档。保存当前对话，或在新建会话后回到这里。'));
    for (const meta of records) {
      const id = meta.id;
      const pick = button('选择', () => {
        const i = picks.indexOf(id);
        if (i >= 0) picks.splice(i, 1);
        else if (picks.length < 2) picks.push(id);
        else picks[1] = id;
        for (const b of htmlElements(content, '[data-pick]')) {
          const pos = picks.indexOf(b.dataset.pick);
          b.textContent = pos < 0 ? '选择' : pos ? 'B' : 'A';
          b.setAttribute('aria-pressed', String(pos >= 0));
        }
        pair.disabled = picks.length !== 2;
      });
      pick.dataset.pick = id;
      const title = el('strong', meta.name);
      const info = box(
        'trial-grow',
        title,
        hint(
          (meta.origin ? '分支 · ' : '') +
            meta.count +
            ' 轮 · ' +
            new Date(meta.at).toLocaleString('zh-CN') +
            ' · ' +
            (meta.size / 1024).toFixed(1) +
            ' KB'
        )
      );
      const row = box('trial-record', pick, info);
      if (meta.source && records.some(x => x.id === meta.source))
        row.append(
          button('对比原会话', async () => {
            const [a, b] = await Promise.all([loadRecord(meta.source), loadRecord(id)]);
            if (!signal.aborted) await compare(a, b, b.originRound, { back: history, continueB: true });
          })
        );
      row.append(
        button('回看', async () => {
          const r = await loadRecord(id);
          if (!signal.aborted) snapshot(r, r.turns.at(-1).round, id);
        }),
        button('改名', () => {
          const titleInput = input(meta.name);
          info.replaceChildren(
            titleInput,
            button('保存', async () => {
              await saveRecord({ ...(await loadRecord(id)), name: titleInput.value }, 'run', id);
              await history();
            }),
            button('取消', history)
          );
          titleInput.focus();
        }),
        button('删除', b => {
          b.replaceWith(
            button(
              '确认删除',
              async () => {
                await removeRecord(id);
                await history();
              },
              'danger'
            ),
            button('取消', history)
          );
        })
      );
      content.append(row);
    }
  }
  async function fork(record, n, id) {
    if (record.sim && retry) {
      dialog.close();
      retry(n, record);
      return;
    }
    const { content, signal } = page('从这里另试', 'fork');
    const pick = roundPicker(record, n, r => fork(record, r, id));
    const t = record.turns.find(turn => turn.round === n);
    content.append(
      box(
        'trial-line',
        pick,
        button('查看本轮变化', () => snapshot(record, n, id))
      )
    );
    if (!canFork(t)) {
      content.append(hint('缺少这一轮的执行前记忆或申请状态，无法可靠重跑。请用新消息试验。'));
      return;
    }
    const graph = graphOf(record, n),
      fields = t.memory.fields;
    const tabs = box('trial-tabs'),
      form = box('trial-form'),
      name = input('第 ' + n + ' 轮 · 新分支');
    content.append(
      box('trial-card', el('strong', 'A · ' + record.name), el('p', t.input), hint(t.reply)),
      tabs,
      form
    );
    const launch = button(
      '运行 B 并对比',
      async () => {
        if (!name.value.trim()) throw Error('请为分支命名。');
        const change = edit();
        signal.throwIfAborted();
        const b = await branchTrial(record, n, { ...change, name: name.value }, signal);
        signal.throwIfAborted();
        if (!practice) {
          b.sourceId = id || (await saveRecord(record));
          await saveRecord(b);
        }
        if (!signal.aborted)
          await compare(record, b, n, { continueB: !practice, back: () => fork(record, n, b.sourceId) });
      },
      'trial-main'
    );
    launch.dataset.guide = 'compare';
    content.append(
      box('trial-line', field('分支名称', name), launch),
      hint(
        practice
          ? '练习只使用本课的临时数据，A 和 B 都不会存入会话记录。'
          : '只在本地重跑选中的一轮，保留前文。A 和 B 分别存入会话记录，不计入退款流量。'
      )
    );
    let edit;
    function choose(kind) {
      launch.disabled = false;
      for (const b of tabs.querySelectorAll('button'))
        b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
      form.replaceChildren();
      if (kind === 'input') {
        const text = input(t.input, true);
        form.append(field('新的客户原话', text), hint('从接收这条消息前开始，重新识别诉求和资料。'));
        edit = () => ({ kind, input: text.value });
      } else if (kind === 'memory') {
        const order = input(fields.order?.value || ''),
          amount = input(fields.amount?.value ?? '');
        const evidence = select(
          [
            ['', '未提及'],
            ['尚未提交', '尚未提交'],
            ['已声明提交', '已声明提交'],
          ],
          fields.evidence?.value || ''
        );
        const priority = select(
          [
            ['order', '先问订单号'],
            ['amount', '先问金额'],
          ],
          t.memory.strategy?.askPriority
        );
        priority.dataset.tourId = 'trial.priority';
        evidence.dataset.tourId = 'trial.evidence';
        const focus = input(t.memory.strategy?.focus || ''),
          guidance = input(t.memory.strategy?.guidance || '', true);
        focus.maxLength = 100;
        guidance.maxLength = 360;
        form.append(
          box(
            'trial-form-grid',
            field('订单号', order),
            field('退款金额（元）', amount),
            field('凭证声明', evidence),
            field('追问顺序', priority)
          ),
          disclosure(
            '编辑策略说明',
            field('当前重点', focus),
            field('沟通策略', guidance),
            hint('本地执行按追问顺序选路，策略说明只用于比较读取的上下文。')
          ),
          hint('在执行读取前修改，保留客户原话并标注手动干预。更换订单会清空原单金额和凭证。')
        );
        order.onchange = () => {
          if (order.value !== fields.order?.value) {
            amount.value = '';
            evidence.value = '';
          }
        };
        edit = () => {
          const change = { kind };
          const swapped = order.value !== (fields.order?.value || '');
          if (swapped) change.order = order.value;
          if (swapped ? amount.value : amount.value !== String(fields.amount?.value ?? ''))
            change.amount = amount.value;
          if (swapped ? evidence.value : evidence.value !== (fields.evidence?.value || ''))
            change.evidence = evidence.value;
          if (priority.value !== t.memory.strategy?.askPriority) change.priority = priority.value;
          if (focus.value !== (t.memory.strategy?.focus || '')) change.focus = focus.value;
          if (guidance.value !== (t.memory.strategy?.guidance || '')) change.guidance = guidance.value;
          return change;
        };
      } else {
        const versions = select([['', '当前轮次的流程']]),
          limit = input(String(threshold(graph))),
          pattern = input('', true);
        limit.dataset.guide = 'limit';
        limit.inputMode = 'decimal';
        const fill = g => {
          limit.value = String(threshold(g));
          const value = task(g, 'receipt')?.child?.nodes.find(x => x.id === 'format')?.config?.pattern;
          pattern.value = value || '';
          pattern.disabled = !value;
        };
        fill(graph);
        form.append(
          box('trial-form-grid', field('流程版本', versions), field('核验阈值（元）', limit)),
          field('填写回执模板', pattern),
          hint('从会话记录选择其他流程，或直接改阈值、模板。只影响 B，不更改画布和发布版。')
        );
        directory()
          .then(list => {
            for (const m of list.filter(m => m.kind === 'run'))
              versions.add(new Option(m.name + ' · ' + m.count + ' 轮', m.id));
          })
          .catch(e => notice(e.message, true));
        let chosen = graph;
        versions.onchange = async () => {
          launch.disabled = true;
          try {
            const key = versions.value;
            const g = key ? (await loadRecord(key)).flows.at(-1).graph : graph;
            if (key === versions.value) {
              chosen = g;
              fill(g);
              launch.disabled = false;
            }
          } catch (e) {
            notice(e.message, true);
          }
        };
        edit = () => ({
          kind,
          graph: chosen,
          source: versions.selectedOptions[0].text,
          limit: limit.value,
          pattern: pattern.disabled ? undefined : pattern.value,
        });
      }
    }
    for (const [key, label] of [
      ['input', '改客户原话'],
      ['memory', '改记忆或策略'],
      ['flow', '换流程版本'],
    ]) {
      if (t.received.route && t.received.route.kind !== 'refund' && key !== 'input') continue;
      const b = button(label, () => choose(key));
      b.dataset.kind = key;
      tabs.append(b);
    }
    choose('input');
  }
  async function compare(a, b, n, options) {
    const { showComparison } = await import('./comparison.js');
    if (!lifetime.signal.aborted) showComparison(studio, a, b, n, options);
  }
  async function sample(record) {
    const { editSample } = await import('./matrix.js');
    if (!lifetime.signal.aborted) editSample(studio, record);
  }
  async function evaluate() {
    const { showMatrix } = await import('./matrix.js');
    if (!lifetime.signal.aborted) await showMatrix(studio);
  }
  dialog.onclose = () => {
    lifetime.abort();
    body.replaceChildren();
  };
  $('trial-close').onclick = () => dialog.close();
  for (const btn of htmlElements(dialog, '[data-trial]'))
    btn.onclick = () => studio[btn.dataset.trial]().catch(e => notice(e.message, true));
  dialog.showModal();
  try {
    if (tab === 'simulation')
      await compare(...pair, 1, {
        back: () => {
          dialog.close();
          back();
        },
      });
    else if (tab === 'evaluation') await evaluate();
    else if (tab === 'history') await history();
    else if (tab === 'snapshot') snapshot(run, round);
    else await fork(run, round);
  } catch (e) {
    notice('无法加载实验 · ' + e.message, true);
  }
}
