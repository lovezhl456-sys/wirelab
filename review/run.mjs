import { checkStartup } from '../tests/browser/startup.mjs';
import { centerCheck } from '../tests/browser/center.mjs';
import { inlineCheck } from '../tests/browser/inplace.mjs';
import { checkCatalogue } from '../tests/browser/catalogue.mjs';
import { checkNext } from '../tests/browser/tutorial-next.mjs';
import { checkTutorial } from '../tests/browser/tutorial.mjs';
import { simulationCheck } from '../tests/browser/dialogue-simulation.mjs';
import { sceneCheck } from '../tests/browser/dialogue-scenes.mjs';
import { auditCheck } from '../tests/browser/dialogue-audit.mjs';
import { checkSimModel } from '../tests/browser/dialogue-model-simulation.mjs';
import { checkTrials } from '../tests/browser/dialogue-trials.mjs';
import { checkDialogue } from '../tests/browser/dialogue.mjs';
import { acceptance } from '../tests/browser/acceptance.mjs';
import { measure } from '../tests/browser/measure.mjs';
import { checkSubflows } from '../tests/browser/subflows.mjs';
import { checkRefundDebug } from '../tests/browser/refund-debug.mjs';

const debugGroups = [
  'intents',
  'drafts',
  'drafts-touch',
  'draft-edges',
  'draft-tabs',
  'draft-quota',
  'outputs',
  'forks',
  'fork-edge',
  'fork-fallback',
  'ports',
  'breaks',
  'breaks-child',
  'breaks-parallel',
  'breaks-lab',
  'breakpoint-touch',
];
const customerChecks = {
  startup: checkStartup,
  inline: inlineCheck,
  'inline-touch': inlineCheck,
  simulation: simulationCheck,
  'simulation-touch': simulationCheck,
  audit: auditCheck,
  'audit-touch': auditCheck,
  'model-fake': checkSimModel,
  flows: sceneCheck,
  'flows-touch': sceneCheck,
  multi: sceneCheck,
  'multi-touch': sceneCheck,
};
const groups = [
  ...Object.keys(customerChecks),
  'catalogue',
  'catalogue-touch',
  'center',
  'center-touch',
  'manual',
  'manual-touch',
  'layout',
  'editor',
  'touch',
  'play',
  'lab1',
  'lab2',
  'studio',
  'mobile',
  'matrix-pages',
  'replay',
  'cancel',
  'races',
  'lifecycle',
  'storage',
  'fallback',
  'quota',
  'migration',
  'child-versions',
  'child-live',
  'child-touch',
  'child-legacy',
  'child-preview',
  'child-preview-touch',
  'child-batch',
  'child-batch-touch',
  ...debugGroups,
  'dialogue',
  'dialogue-touch',
  'trial',
  'trial-touch',
  'tutorial',
  'tutorial-touch',
  'next',
  'next-touch',
];
const mode = process.argv[2];
const site = process.env.WIRELAB_URL || 'http://127.0.0.1:8000/';
const baseline = process.env.WIRELAB_BASELINE_URL;
if (!['check', 'bench'].includes(mode)) {
  console.log('node review/run.mjs check [' + groups.join('|') + '|all]\nnode review/run.mjs bench');
} else {
  const choice = process.argv[3] || 'all',
    cases = choice === 'all' ? groups : [choice];
  if (mode === 'check' && cases.some(id => !groups.includes(id))) throw Error('未知验收组 ' + choice);
  if (mode === 'check' && cases.some(group => group === 'migration' || group === 'child-legacy') && !baseline)
    throw Error('旧版本迁移验收需要 WIRELAB_BASELINE_URL');
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
  try {
    const page = await browser.newPage();
    if (mode === 'bench') {
      console.log(JSON.stringify(await measure(page, site), null, 2));
    } else {
      const results = {};
      for (const group of cases) {
        if (customerChecks[group]) {
          const result = await customerChecks[group](page, site, group);
          if (result.errors.length) throw Error(JSON.stringify({ group, errors: result.errors }));
          results[group] = result;
        } else if (group.startsWith('catalogue')) results[group] = await checkCatalogue(page, site, group);
        else if (group.startsWith('manual') || group.startsWith('center')) {
          const result = await centerCheck(
            page,
            site,
            group,
            undefined,
            process.env.WIRELAB_COURSES?.split(',')
          );
          const failures = result.results.filter(r => r.error || r.issues.length);
          if (result.errors.length || failures.length)
            throw Error(JSON.stringify({ group, failures, errors: result.errors }));
          results[group] = result;
        } else if (group.startsWith('next')) results[group] = await checkNext(page, site, group);
        else if (group.startsWith('tutorial')) results[group] = await checkTutorial(page, site, group);
        else if (group.startsWith('trial')) results[group] = await checkTrials(page, site, group);
        else if (group.startsWith('dialogue')) results[group] = await checkDialogue(page, site, group);
        else if (debugGroups.includes(group)) results[group] = await checkRefundDebug(page, site, group);
        else if (group.startsWith('child-'))
          results[group] = await checkSubflows(page, site, group, undefined, baseline);
        else results[group] = await acceptance(page, site, baseline, group);
      }
      console.log(JSON.stringify(results, null, 2));
    }
  } finally {
    await browser.close();
  }
}
