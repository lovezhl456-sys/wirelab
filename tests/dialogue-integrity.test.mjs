import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

globalThis.window = { Rete: createRequire(import.meta.url)('../vendor/rete-2.0.5.min.js') };
globalThis.fetch = async path => {
  assert.equal(path, './fixtures/refund-orders.json');
  return {
    ok: true,
    json: async () => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8')),
  };
};
const { refundGraph } = await import('../src/workflow/refund/flow.js');
const { startTrial, runTurn } = await import('../src/dialogue/experiments/trials.js');
const { actionOf, evaluateSide, sampleOf } = await import('../src/dialogue/experiments/evaluation.js');
const apply = '订单 A2048 的收纳盒有裂痕，未提供照片，申请退款 180 元。';
const shipping = '另一个订单 A1024 的包裹到哪了？';
const revise = '继续处理刚才收纳盒的退款，金额改成 39 元。';
const runWith = async (...inputs) => {
  const run = startTrial({ graph: refundGraph() });
  for (const input of inputs) await runTurn(run, input);
  return run;
};
const ledger = run => run.cases.map(c => [c.order, c.id, c.amount, c.status]);
const initial = [
  ['A2048', 1, 180, '审核中'],
  ['A2048', 2, 180, '需要补充凭证'],
];
const changed = [initial[0], ['A2048', 2, 39, '已自动通过']];
for (const [id, inputs] of [
  ['R01', [apply, revise]],
  ['R02', [apply, shipping, revise]],
  ['R03', [apply, shipping, '继续处理 A2048 那笔退款，金额改成 39 元。']],
  ['R04', [apply, shipping, '继续处理 A2048 的退款申请 #2，金额改成 39 元。']],
])
  test(id + ' 金额更正只修改已确定的申请', async () => {
    const run = await runWith(...inputs);
    assert.deepEqual(ledger(run), changed);
    if (inputs.length > 2) assert.equal(actionOf(run.turns[1]), 'shipping');
    assert.equal(actionOf(run.turns.at(-1)), 'accept');
    assert.deepEqual(
      run.turns.at(-1).before.cases.map(c => c.amount),
      [180, 180]
    );
  });
test('R05 录制原话即使动作一致也不能自证通过', async () => {
  const sample = sampleOf(await runWith(apply, shipping, revise), '自定义');
  for (const side of ['A', 'B']) {
    const grade = await evaluateSide(sample, side);
    assert.equal(grade.passed, false);
    assert.equal(grade.pending, true);
  }
});
test('R06 物流和退款进度分离，不以收件状态推断退款进度', async () => {
  const run = await runWith('订单 A2048 物流到哪了？');
  assert.equal(actionOf(run.turns[0]), 'shipping');
  assert.match(run.turns[0].reply, /2 个包裹.*已签收.*派送中/);
  assert.equal(run.cases.length, 0);
  assert.match((await runTurn(run, '查订单 A2048 的退款进度。')).reply, /审核中/);
  assert.equal(run.cases[0].changedAt, undefined);
});
test('暂停、插问与误指申请都不能污染原申请或偷偷解锁', async () => {
  const run = await runWith(apply, '先不退了，已上传照片。', shipping);
  assert.deepEqual(ledger(run), initial);
  assert.equal(run.memory.fields.paused.value, true);
  assert.equal(run.memory.fields.evidence.value, '已声明提交');
  const mismatch = await runTurn(run, '继续处理 A1024 的退款申请 #2，金额改成 39 元。');
  assert.equal(actionOf(mismatch), 'pick');
  assert.deepEqual(ledger(run), initial);
  assert.equal(run.memory.fields.paused.value, true);
  assert.equal(run.memory.fields.caseId.value, 2);
  assert.equal(run.memory.fields.order.value, 'A2048');
  assert.equal(actionOf(await runTurn(run, '继续申请')), 'accept');
  assert.equal(run.cases[1].amount, 180);
});
test('插问另一笔退款进度或退款规则后更正金额也保留待补目标', async () => {
  for (const line of ['A1024 的退款现在怎么样了？', '想问 A1024 的退款条件']) {
    const run = await runWith(apply, line, revise);
    assert.deepEqual(ledger(run), changed);
  }
});
test('修改非待补件或不明确的申请时不新建，明确另办仍有效', async () => {
  const run = await runWith(apply, 'A1024 申请退款 39 元。');
  await runTurn(run, '继续处理 A1024，金额改为 28 元。');
  assert.equal(run.cases.length, 3);
  assert.equal(run.cases.at(-1).amount, 39);
  await runTurn(run, 'A1024 再申请一笔退款 28 元。');
  assert.equal(run.cases.length, 4);
  const ambiguous = await runTurn(run, '继续处理 A2048 退款申请 #1 或 #2，金额改成 30 元。');
  assert.equal(actionOf(ambiguous), 'pick');
  assert.deepEqual(ledger(run).slice(0, 2), initial);
});

const { captureEvidence, historicalSample, reviewEvidence, changesBetween, rulesVersion } = await import(
  '../src/dialogue/engine/audit.js'
);
const regressions = JSON.parse(
  readFileSync(new URL('../fixtures/refund-regressions.json', import.meta.url), 'utf8')
);
for (const [name, history] of Object.entries(regressions))
  test('R05 核对旧记录的路由和写入，独立重跑 · ' + name, async () => {
    const sample = historicalSample(history, name);
    const check = reviewEvidence(sample.original, sample.rows);
    assert.equal(check.missing, false);
    assert.deepEqual(
      check.violations.map(v => v.round),
      [2, 3]
    );
    assert.match(check.violations[0].why, /查询物流.*查进度/);
    assert.match(
      check.violations[1].business,
      name === 'explicitOrder' ? /应修改 A2048 #2.*实际新增 A2048 #3/ : /应修改 A2048 #2.*实际新增 A1024 #3/
    );
    for (const side of ['A', 'B']) {
      const result = await evaluateSide(sample, side);
      assert.equal(result.passed, true, JSON.stringify(result.violations));
      assert.deepEqual(ledger(result.run), changed);
      assert.deepEqual(reviewEvidence(captureEvidence(result.run), sample.rows), {
        missing: false,
        violations: [],
      });
    }
    assert.equal(history[2].orders.length, 3);
  });
test('独立标注无法被相同动作、同单不同申请、额外更新或缺失快照蒙混', async () => {
  const run = await runWith(apply, shipping, revise);
  const sample = historicalSample(regressions.sameItemAfterShipping, '审核');
  sample.rows[2].caseId = 1;
  assert.equal((await evaluateSide(sample, 'B')).passed, false);
  sample.rows[2].caseId = 2;
  sample.rows[0].op = '';
  assert.equal((await evaluateSide(sample, 'B')).pending, true);
  sample.rows[0].op = 'create';
  const data = captureEvidence(run);
  data[2].writes.push({ op: 'update', after: { order: 'A2048', id: 1, amount: 4, status: '已自动通过' } });
  assert.match(reviewEvidence(data, sample.rows).violations[0].why, /#1/);
  delete data[2].writes;
  assert.equal(reviewEvidence(data, sample.rows).missing, true);
  sample.reviewed = undefined;
  assert.equal((await evaluateSide(sample, 'A')).passed, false);
  assert.ok(rulesVersion);
});
test('只读加载和首轮直接撤销存量申请分别记为无写入和修改', async () => {
  const run = await runWith('查 A2048 退款进度。', '撤销 A2048 退款。');
  assert.deepEqual(
    captureEvidence(run).map(e => e.writes.map(w => w.op)),
    [[], ['update']]
  );
  const direct = await runWith('请撤销 A2048 的退款。');
  const [write] = changesBetween([], direct.cases, 1);
  assert.equal(write.op, 'update');
  assert.equal(write.before.status, '审核中');
  assert.equal(write.after.status, '已撤销');
});

test('非退款插问和只读问法都不能接管下一次金额更正', async () => {
  for (const text of [
    '再看看 A1024 的收货地址',
    '查一下 A1024 的订单状态',
    '另一个订单 A1024 想换货',
    '我想知道 A1024 何时送到',
    'A1024 的包裹呢？',
    '查一下 A2048 退款进度',
    '订单 A1024 的发票在哪里？',
  ]) {
    const run = await runWith(apply, text, '金额改成 39 元。');
    assert.deepEqual(ledger(run), changed, text);
    const e = captureEvidence(run)[1];
    assert.deepEqual(e.writes, [], text);
    assert.equal(e.applied, false, text);
  }
});
test('明确指定编号可以更正，读取和尝试修改已结束的申请不篡改金额记忆', async () => {
  const run = await runWith(apply, 'A2048 的申请 #2 金额改成 39 元');
  assert.deepEqual(ledger(run), changed);
  await runTurn(run, '把 A2048 申请 #2 金额改为 19 元');
  assert.deepEqual(ledger(run), changed);
  assert.equal(run.memory.fields.amount.value, 39);
  await runTurn(run, 'A2048 另开一笔退款 19 元');
  assert.equal(run.cases.at(-1).amount, 19);
});
test('询问金额、暂停期间的切单和未明确新申请的跨单继续都不能偷换办理目标', async () => {
  for (const text of ['这笔退款多少元？', 'A1024 的照片上传了，先不退了', '请继续申请 A1024 退款 39 元']) {
    const run = await runWith(apply, text);
    assert.deepEqual(ledger(run), initial, text);
    assert.equal(run.memory.fields.order.value, 'A2048', text);
    assert.equal(captureEvidence(run)[1].applied, false, text);
  }
  const run = await runWith(apply, '先不退了', 'A1024 退款 39 元');
  assert.equal(run.memory.fields.order.value, 'A2048');
  assert.equal(run.memory.fields.paused.value, true);
});
test('同单两笔待补时先选申请，确认后才在指定申请上应用暂存更正', async () => {
  const run = await runWith(
    apply,
    'A2048 再申请一笔退款 190 元。',
    '订单 A1024 退款 35 元。',
    'A2048 退款改成 39 元。'
  );
  assert.equal(actionOf(run.turns[3]), 'pick');
  assert.deepEqual(ledger(run).slice(0, 2), initial);
  assert.equal(actionOf(await runTurn(run, '申请 #2')), 'accept');
  assert.deepEqual(ledger(run).slice(0, 2), changed);
  assert.equal(run.cases[2].amount, 190);
  assert.equal(run.cases.length, 4);
});

test('同步回放把实际写入不同的申请识别为业务分歧，即使末轮回复一致', async () => {
  const { compareTrials } = await import('../src/dialogue/experiments/diff.js');
  const a = await runWith(apply, shipping, revise);
  const b = structuredClone(a);
  b.cases[1] = b.turns[2].before.cases[1];
  b.cases.push({ ...a.cases[1], id: 3 });
  const { frames, first } = compareTrials(a, b);
  assert.equal(frames[first.decision].node, '@business');
  assert.equal(frames[first.decision].pair.round, 3);
  assert.equal(first.wording, -1);
});
test('询问能否更正、金额不符的查询及单独回复编号都无写入', async () => {
  const run = await runWith(apply, '这笔可以改成 39 元吗？');
  assert.deepEqual(ledger(run), initial);
  assert.equal(run.memory.fields.amount.value, 180);
  await runTurn(run, '查询 A2048 的 39 元退款申请 #2 的进度');
  assert.equal(run.memory.fields.amount.value, 180);
  const other = await runWith(apply, '请撤销 A2048 的申请 #1', '申请 #2');
  assert.equal(other.cases[1].status, '需要补充凭证');
  assert.deepEqual(captureEvidence(other).at(-1).writes, []);
});

test('原申请通过后跨单查进度，再说更正也不能给被查询订单新建申请', async () => {
  const run = await runWith(
    '订单 A2048 退款 39 元，已上传凭证。',
    '查询 A1024 的退款进度。',
    '刚才的金额改成 28 元。'
  );
  assert.equal(run.cases.length, 2);
  assert.equal(run.cases[1].amount, 39);
  assert.equal(run.cases[1].order, 'A2048');
  assert.equal(actionOf(run.turns.at(-1)), 'pick');
});
