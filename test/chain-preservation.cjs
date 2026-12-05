// Offline regression fixtures: no subscription data, network, require or process in script VM.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const fixedSource = fs.readFileSync(process.argv[2] || path.join(root, 'sing-mix_origin'), 'utf8');
const oldSource = process.argv[3] ? fs.readFileSync(process.argv[3], 'utf8') :
  execFileSync('git', ['show', 'fd2e5e7db5a9d076b84c53064459abe0ca071288:sing-mix_origin'], { cwd: root, encoding: 'utf8' });
function run(source, input) {
  const ctx = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
  vm.runInContext(source, ctx, { timeout: 1000 });
  // Construct all objects inside the VM; only JSON strings cross the boundary.
  return JSON.parse(vm.runInContext(`JSON.stringify(main(${JSON.stringify(input)}))`, ctx, { timeout: 1000 }));
}
const fixed = input => run(fixedSource, input);
const old = input => run(oldSource, input);
const node = (name, dialer) => ({ name, type: 'socks5', server: '192.0.2.1', port: 1080,
  ...(dialer ? { 'dialer-proxy': dialer } : {}) });
const group = (name, proxies, extra = {}) => ({ name, type: 'select', proxies, ...extra });
const fixture = (name = '前置-机场') => ({ proxies: [node('HK-front'), node('US-landing', name)],
  'proxy-groups': [group(name, ['HK-front']), group('discard-unused', ['US-landing'])],
  rules: ['DOMAIN,example.invalid,DIRECT'] });
const getGroup = (cfg, name) => cfg['proxy-groups'].find(g => g.name === name);
const withMode = (input, mode) => run(fixedSource.replace('const CHAIN_LAYOUT = "mixed";',
  `const CHAIN_LAYOUT = ${JSON.stringify(mode)};`), input);

test('mixed layout orders real front selector, landing and independent exits', () => {
  const input = fixture();
  input['proxy-groups'][0].hidden = true;
  input.proxies.push(node('JP-independent'), node('SG-independent', 'DIRECT'));
  input.proxies.push({ name: '👉第一步先选前置', type: 'direct' });
  const out = fixed(input);
  assert.deepEqual(out['proxy-groups'].slice(0, 4).map(g => g.name),
    ['前置-机场', '落地', '独立节点', 'main']);
  assert.equal(getGroup(out, '前置-机场').hidden, false);
  assert.deepEqual(getGroup(out, '落地').proxies, ['US-landing']);
  assert.deepEqual(getGroup(out, '独立节点').proxies, ['JP-independent', 'SG-independent']);
  assert.deepEqual(getGroup(out, 'URL Test - All').proxies,
    ['US-landing', 'JP-independent', 'SG-independent']);
  assert.equal(getGroup(out, 'HK'), undefined);
  assert.equal(getGroup(out, '订阅说明').hidden, true);
  assert.deepEqual(getGroup(out, '订阅说明').proxies, ['👉第一步先选前置']);
  assert.deepEqual(out.proxies, input.proxies);
  assert.equal(getGroup(out, 'main').proxies[0], '落地');
  validate(out);
});

test('landing mode excludes independent exits without deleting their nodes', () => {
  const input = fixture();
  input.proxies.push(node('JP-independent'));
  const out = withMode(input, 'landing');
  assert.equal(getGroup(out, '独立节点'), undefined);
  assert.deepEqual(getGroup(out, 'URL Test - All').proxies, ['US-landing']);
  assert.deepEqual(out.proxies, input.proxies);
  validate(out);
});

test('classic mode restores original generated grouping but preserves chain', () => {
  const input = fixture();
  const out = withMode(input, 'classic');
  const baseline = old(input);
  assert.deepEqual(out['proxy-groups'].slice(0, baseline['proxy-groups'].length), baseline['proxy-groups']);
  assert.equal(getGroup(out, '落地'), undefined);
  assert.deepEqual(getGroup(out, '前置-机场'), input['proxy-groups'][0]);
  validate(out);
});

test('multiple independent chains retain separate operational front controls', () => {
  const input = fixture();
  input.proxies.push(node('JP-front'), node('EU-landing', 'second-front'));
  input['proxy-groups'].push(group('second-front', ['JP-front']));
  const out = fixed(input);
  assert.deepEqual(out['proxy-groups'].slice(0, 3).map(g => g.name),
    ['前置-机场', 'second-front', '落地']);
  assert.deepEqual(getGroup(out, '落地').proxies, ['US-landing', 'EU-landing']);
  assert.deepEqual(out.proxies, input.proxies);
  validate(out);
});

test('multi-hop chain excludes intermediate hop from landing and auto-test', () => {
  const input = fixture();
  input.proxies.push(node('JP-middle', '前置-机场'));
  input.proxies[1]['dialer-proxy'] = 'JP-middle';
  const out = fixed(input);
  assert.deepEqual(getGroup(out, '落地').proxies, ['US-landing']);
  assert.deepEqual(getGroup(out, 'URL Test - All').proxies, ['US-landing']);
  validate(out);
});

test('UI names cannot shadow existing front groups or nodes', () => {
  const input = fixture('落地');
  input.proxies.push(node('独立节点'));
  const out = fixed(input);
  assert.equal(getGroup(out, 'main').proxies[0], '落地 (1)');
  assert.deepEqual(getGroup(out, '独立节点 (1)').proxies, ['独立节点']);
  validate(out);
});

test('invalid layout value fails with actionable error', () => {
  assert.throws(() => withMode(fixture(), 'typo'), /CHAIN_LAYOUT must/);
});

test('all three options leave an ordinary subscription unchanged', () => {
  const input = fixture();
  delete input.proxies[1]['dialer-proxy'];
  for (const mode of ['mixed', 'landing', 'classic']) {
    assert.deepEqual(withMode(input, mode), old(input));
  }
});

test('filters cannot silently replace the landing choice with an independent exit', () => {
  const input = fixture();
  input.proxies.push(node('JP-independent'));
  const filteredSource = fixedSource.replace('const CUSTOM_FILTER = /(?!)/;',
    'const CUSTOM_FILTER = /US-landing/;');
  assert.throws(() => run(filteredSource, input), /filters excluded every landing/);
});

// Independent check of static references and cycles in the resulting graph.
function validate(cfg) {
  const entries = [...cfg.proxies, ...cfg['proxy-groups']];
  const byName = new Map(entries.map(p => [p.name, p]));
  assert.equal(byName.size, entries.length, 'duplicate output names');
  const done = new Set(['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS', 'COMPATIBLE']);
  const stack = new Set();
  function visit(name) {
    if (done.has(name)) return;
    assert(!stack.has(name), 'cycle in output');
    assert(byName.has(name), 'dangling output reference');
    stack.add(name);
    const p = byName.get(name);
    for (const target of p.proxies || []) visit(target);
    if (p['dialer-proxy']) visit(p['dialer-proxy']);
    for (const provider of p.use || []) assert(cfg['proxy-providers'][provider]);
    stack.delete(name);
    done.add(name);
  }
  for (const p of entries) visit(p.name);
}

test('baseline reproduces missing upstream group, repair retains it', () => {
  const input = fixture();
  const broken = old(input);
  assert.equal(broken.proxies[1]['dialer-proxy'], '前置-机场');
  assert.equal(getGroup(broken, '前置-机场'), undefined);
  const out = fixed(input);
  assert.deepEqual(getGroup(out, '前置-机场'), { ...input['proxy-groups'][0], hidden: false });
  assert.equal(getGroup(out, 'discard-unused'), undefined);
  assert.equal(out.proxies[1]['dialer-proxy'], '前置-机场');
  validate(out);
});

test('ordinary subscriptions produce identical output to baseline', () => {
  const input = fixture();
  delete input.proxies[1]['dialer-proxy'];
  assert.deepEqual(fixed(input), old(input));
});

test('only dependency groups and references change; DNS/TUN/rules/nodes stay intact', () => {
  const before = old(fixture());
  const after = fixed(fixture());
  delete before['proxy-groups'];
  delete after['proxy-groups'];
  assert.deepEqual(after, before);
});

test('nested front groups retain types, selection order and health settings', () => {
  const input = fixture();
  input['proxy-groups'][0].proxies = ['front-auto'];
  input['proxy-groups'].push(group('front-auto', ['HK-front', 'DIRECT'], {
    type: 'url-test', url: 'https://example.invalid/204', interval: 600, hidden: true
  }));
  const out = fixed(input);
  assert.deepEqual(getGroup(out, 'front-auto'), input['proxy-groups'][2]);
  validate(out);
});

for (const name of ['All', 'main', 'US']) {
  test(`collision with generated ${name} is aliased without creating a cycle`, () => {
    const out = fixed(fixture(name));
    assert.notEqual(out.proxies[1]['dialer-proxy'], name);
    assert.deepEqual(getGroup(out, out.proxies[1]['dialer-proxy']).proxies, ['HK-front']);
    assert(getGroup(out, name));
    validate(out);
  });
}

test('alias allocation avoids node names and translates nested references', () => {
  const input = fixture('All');
  input.proxies.push(node('__chain_All_1'));
  input['proxy-groups'][0].proxies = ['main'];
  input['proxy-groups'].push(group('main', ['HK-front']));
  const out = fixed(input);
  const restored = getGroup(out, out.proxies[1]['dialer-proxy']);
  assert.equal(restored.name, '__chain_All_2');
  assert.notEqual(restored.proxies[0], 'main');
  assert.deepEqual(getGroup(out, restored.proxies[0]).proxies, ['HK-front']);
  validate(out);
});

test('node-to-node chaining and DIRECT dialer remain valid', () => {
  for (const dialer of ['HK-front', 'DIRECT']) {
    const input = fixture();
    input.proxies[1]['dialer-proxy'] = dialer;
    if (dialer === 'DIRECT') assert.deepEqual(fixed(input), old(input));
    else assert.deepEqual(getGroup(fixed(input), '落地').proxies, ['US-landing']);
    validate(fixed(input));
  }
});

test('information-filtered front nodes remain available to the preserved group', () => {
  const input = fixture();
  input.proxies[0].name = 'HK-剩余-front';
  input['proxy-groups'][0].proxies = ['HK-剩余-front'];
  validate(fixed(input));
});

test('provider overrides and download proxy roots follow group aliases', () => {
  const input = fixture('All');
  delete input.proxies[1]['dialer-proxy'];
  input['proxy-providers'] = { airport: { type: 'http', url: 'https://example.invalid/nodes',
    proxy: 'All', override: { 'dialer-proxy': 'All' } } };
  const out = fixed(input);
  const provider = out['proxy-providers'].airport;
  assert.notEqual(provider.proxy, 'All');
  assert.equal(provider.proxy, provider.override['dialer-proxy']);
  assert.deepEqual(getGroup(out, provider.proxy).proxies, ['HK-front']);
  validate(out);
});

test('explicit provider use is retained without fetching it', () => {
  const input = fixture();
  input['proxy-groups'][0] = { name: '前置-机场', type: 'select', use: ['airport'] };
  input['proxy-providers'] = { airport: { type: 'http', url: 'https://example.invalid/nodes' } };
  const out = fixed(input);
  assert.deepEqual(getGroup(out, '前置-机场').use, ['airport']);
  assert.deepEqual(out['proxy-providers'], input['proxy-providers']);
  validate(out);
});

const errors = [
  ['missing front group', c => c['proxy-groups'].shift(), /missing/],
  ['missing nested node', c => c['proxy-groups'][0].proxies.push('absent'), /missing/],
  ['group cycle', c => c['proxy-groups'][0].proxies.push('前置-机场'), /cycle/],
  ['node/group cycle', c => c['proxy-groups'][0].proxies.push('US-landing'), /cycle/],
  ['duplicate node names', c => c.proxies.push(node('HK-front')), /duplicate/],
  ['node/group duplicate', c => c['proxy-groups'].push(group('HK-front', ['DIRECT'])), /duplicate/],
  ['reserved name', c => c.proxies.push(node('DIRECT')), /invalid/],
  ['missing provider', c => c['proxy-groups'][0].use = ['absent'], /provider is missing/],
  ['generated group/node collision', c => c.proxies.push(node('All')), /conflicts/],
  ['provider-only chain', c => {
    c.proxies = [];
    c['proxy-providers'] = { p: { override: { 'dialer-proxy': '前置-机场' } } };
  }, /provider-only/],
];
for (const flag of ['include-all', 'include-all-proxies', 'include-all-providers']) {
  errors.push([flag, c => c['proxy-groups'][0][flag] = true, /include-all/]);
}
for (const [name, mutate, message] of errors) {
  test(`${name} fails explicitly instead of silently using DIRECT`, () => {
    const input = fixture();
    mutate(input);
    assert.throws(() => fixed(input), message);
  });
}
