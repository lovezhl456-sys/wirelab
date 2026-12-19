// 把验收目标放在独立模块，客户看不到这些预期。相同的原话用于自动演练和批量回归。
import { serviceScripts } from './scripts.js';
import { interruptionRules } from '../engine/audit.js';
const [refund, , correct] = interruptionRules;
const read = (expect, order, extra) => ({ op: 'none', expect, forbid: 'apply', order, ...extra });
const shipping = read('shipping', 'A1024', {
  code: 'tracked',
  parcel: 1,
  outcome: '在途',
  updated: '2026-12-13 09:18',
});
const trade = (code, extra) => read('exchange', 'A2048', { code, ...extra });
const offer = trade('offer', { item: '收纳盒', spec: '海盐蓝', available: 3 });
const confirmation = {
  ...trade('created'),
  op: 'exchange',
  item: '收纳盒',
  line: 'A2048-1',
  spec: '海盐蓝',
  remaining: 2,
};
export const serviceRules = {
  logistics: [{ ...shipping, entry: 'shipping' }, shipping],
  ambiguous: [refund, shipping, read('clarify'), shipping, correct],
  held: [
    refund,
    { ...shipping, paused: true },
    read('pause', 'A2048', { paused: true }),
    { ...correct, amount: 180, paused: false },
  ],
  lateParcel: [
    refund,
    read('shipping', 'A1024', { code: 'pending', fault: 'slow' }),
    { ...correct, deliver: 2 },
  ],
  retryParcel: [
    read('shipping', 'A1024', { code: 'empty', fault: 'empty' }),
    read('shipping', 'A1024', { code: 'timeout', fault: 'timeout' }),
    shipping,
  ],
  parcels: [
    refund,
    read('shipping', 'A2048', { code: 'choose' }),
    read('shipping', 'A2048', { code: 'tracked', parcel: 2, outcome: '派送中' }),
    read('progress', 'A2048', { caseId: 2, outcome: '需要补充凭证' }),
  ],
  exchange: [
    trade('item'),
    trade('spec', { item: '收纳盒' }),
    offer,
    confirmation,
    trade('duplicate', { item: '收纳盒', spec: '海盐蓝' }),
  ],
  shortage: [trade('shortage', { item: '收纳盒', spec: '森林绿', available: 0 }), trade('ended')],
  conflict: [
    refund,
    trade('conflict', { item: '收纳盒', conflictId: 2 }),
    shipping,
    read('progress', 'A2048', { caseId: 2, outcome: '需要补充凭证' }),
  ],
};
export const serviceSamples = Object.entries(serviceScripts).map(([id, script]) => ({
  id: 'scene-' + id,
  name: script.name,
  scenario: script.number,
  note: script.number + ' · ' + script.description,
  rows: script.lines.map(([text], i) => ({ text, ...serviceRules[id][i] })),
}));
