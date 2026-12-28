// Tests the engine against the real Life product-data module.
// Run: node _ops/pct-editor/test.mjs   (from projects/)
import { createRequire } from 'module';
import fs from 'fs';
import vm from 'vm';
import path from 'path';
import { fileURLToPath } from 'url';
const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const E = require('./engine.js');
const { PAGES } = require('./pages.js');
const cfg = PAGES.find(p => p.key === 'life-zh').data;
const SRC = fs.readFileSync(path.join(here, 'fixtures/life-zh-repo-2026-10-15/product-data.html'), 'utf8');

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('  ok  ', name); } catch (e) { fail++; console.log('  FAIL', name, '\n       ', e.message); } };
const eq = (a, b, m) => { if (a !== b) throw new Error((m || '') + ` expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const assert = (c, m) => { if (!c) throw new Error(m); };

// Evaluate the module the way the browser would, to compare with the engine's view.
function runModule(html) {
  const ctx = {}; ctx.window = ctx;
  for (const m of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) vm.runInNewContext(m[1], ctx);
  return ctx;
}

console.log('\nLife product-data (' + SRC.length + ' bytes)');
const doc = E.load(SRC, cfg);
const live = runModule(SRC);

t('parser reads the same data the browser sees', () => {
  eq(JSON.stringify(doc.records.map(r => r.data)), JSON.stringify(live.P));
});
t('no changes → output is byte-identical', () => eq(E.build(doc, {}), SRC));
t('same order, no field edits → byte-identical', () => eq(E.build(doc, { order: doc.records.map(r => r.id) }), SRC));
t('unchanged module passes all checks', () => { const c = E.check(SRC, SRC, cfg); assert(c.ok, c.errors.join('; ')); });

const reversed = doc.records.map(r => r.id).reverse();
const out = E.build(doc, { order: reversed });
t('reorder: browser sees the new order', () => eq(runModule(out).P.map(p => p.id).join(), reversed.join()));
t('reorder: rank and rankClass follow the new order', () => {
  const P = runModule(out).P;
  P.forEach((p, i) => { eq(p.rank, i + 1); eq(p.rankClass, i < 3 ? 'rank-' + (i + 1) : 'rank-other'); });
});
t('reorder: every product otherwise identical', () => {
  const strip = p => { const { rank, rankClass, ...rest } = p; return JSON.stringify(rest); };
  const before = Object.fromEntries(live.P.map(p => [p.id, strip(p)]));
  runModule(out).P.forEach(p => eq(strip(p), before[p.id], p.id));
});
t('reorder: START/END comments travel with their product', () => {
  const after = E.load(out, cfg);
  after.records.forEach((r, k) => {
    const block = out.slice(after.blocks[k].from, after.blocks[k].to);
    const name = (block.match(/PRODUCT CARD START: (.*?) =/) || [])[1];
    const endName = (block.match(/PRODUCT CARD END: (.*?) =/) || [])[1];
    assert(name && name === endName, `block ${k} (${r.id}) START "${name}" END "${endName}"`);
  });
});
t('reorder: code outside the list untouched + checks pass', () => { const c = E.check(SRC, out, cfg); assert(c.ok, c.errors.join('; ')); });
t('reorder: line count unchanged (blocks moved, not rewritten)', () => eq(out.split('\n').length, SRC.split('\n').length));
t('reorder back → original bytes', () => eq(E.build(E.load(out, cfg), { order: doc.records.map(r => r.id) }), SRC));

const first = doc.records[0].id;
t('field edit changes exactly one value', () => {
  const o = E.build(doc, { fields: { [first]: { 'exclusive.code': 'NEWCODE' } } });
  const d = E.lineDiff(SRC, o);
  eq(d.length, 2, 'diff lines'); // one removed, one added
  eq(runModule(o).P[0].exclusive.code, 'NEWCODE');
  assert(E.check(SRC, o, cfg).ok, 'checks');
});
t('text with quotes and <br> survives round-trip', () => {
  const v = "It's 50% off<br>首年'快閃'";
  const o = E.build(doc, { fields: { [first]: { 'exclusive.text.en': v } } });
  eq(runModule(o).P[0].exclusive.text.en, v);
});
t('tags list edit', () => {
  const tags = [{ zh: '新標籤', en: 'New tag', c: 't-green' }];
  const o = E.build(doc, { fields: { [first]: { tags } } });
  eq(JSON.stringify(runModule(o).P[0].tags), JSON.stringify(tags));
  assert(E.check(SRC, o, cfg).ok, 'checks');
});
t('reorder + edit together', () => {
  const o = E.build(doc, { order: reversed, fields: { [first]: { url: 'https://example.com/x?a=1&b=2' } } });
  const P = runModule(o).P; eq(P[P.length - 1].id, first); eq(P[P.length - 1].url, 'https://example.com/x?a=1&b=2');
});
t('change list describes ranking and field edits', () => {
  const o = E.build(doc, { order: reversed, fields: { [first]: { 'exclusive.code': 'X1' } } });
  const cl = E.changeList(SRC, o, cfg);
  assert(cl.some(c => c.product === 'Ranking'), 'ranking row'); assert(cl.some(c => c.after === 'X1'), 'code row');
});

console.log('\nChecks catch bad input');
t('missing comma → blocked', () => {
  const bad = SRC.replace("rank:2,rankClass", "rank:2 rankClass");
  assert(!E.check(SRC, bad, cfg).ok, 'should fail');
});
t('missing quote → blocked', () => {
  const bad = SRC.replace("url:'https://go.blue.com.hk/47kDZE7'", "url:'https://go.blue.com.hk/47kDZE7");
  assert(!E.check(SRC, bad, cfg).ok, 'should fail');
});
t('url without https → blocked', () => {
  const o = E.build(doc, { fields: { [first]: { url: 'www.fwd.com.hk' } } });
  assert(!E.check(SRC, o, cfg).ok, 'should fail');
});
t('url with a double quote → blocked (would break href)', () => {
  const o = E.build(doc, { fields: { [first]: { url: 'https://a.com/"x' } } });
  assert(!E.check(SRC, o, cfg).ok, 'should fail');
});
t('empty Chinese name → blocked', () => {
  const o = E.build(doc, { fields: { [first]: { 'name.zh': '' } } });
  assert(!E.check(SRC, o, cfg).ok, 'should fail');
});
t('expired offer date → warning', () => {
  const o = E.build(doc, { fields: { [first]: { 'exclusive.expiry.zh': '限時至2026年1月31日' } } });
  const c = E.check(SRC, o, { ...cfg, today: '2026-10-15' });
  assert(c.ok && c.warnings.some(w => /expired/.test(w)), JSON.stringify(c.warnings));
});
t('unclosed <b> in offer → warning', () => {
  const o = E.build(doc, { fields: { [first]: { 'exclusive.text.zh': '<b>首年1折' } } });
  assert(E.check(SRC, o, cfg).warnings.some(w => /unclosed/.test(w)), 'warn');
});
t('wrong module pasted → clear error', () => {
  try { E.load('<script>var ISSUERS={};</script>', cfg); throw new Error('no error'); }
  catch (e) { assert(/does not look like the Life product-data module/.test(e.message), e.message); }
});
t('positive control: drop a product → blocked', () => {
  const after = E.load(SRC, cfg); const b = after.blocks[1];
  const dropped = SRC.slice(0, b.from) + SRC.slice(b.to);
  assert(!E.check(SRC, dropped, cfg).ok, 'should fail');
});

console.log('\nEvery other Life module');
const M = require('./modules.js');
const COMP = path.join(here, 'fixtures/life-zh-repo-2026-10-15');
const life = PAGES.find(p => p.key === 'life-zh');
for (const m of life.modules) {
  const h = fs.readFileSync(path.join(COMP, m.file + '.html'), 'utf8');
  t(`${m.file}: fingerprint present, safety passes on live code, no-op is byte-identical`, () => {
    assert(h.includes(m.fingerprint), 'fingerprint "' + m.fingerprint + '" missing');
    const s = M.safety(h, h); assert(s.ok, s.errors.join('; '));
    const F = M.htmlFields(h, { overriddenIds: life.overriddenIds });
    eq(M.applyHtml(h, F, {}), h);
    if (m.vars) eq(M.applyVars(h, []), h);
  });
}
const SCR = fs.readFileSync(path.join(COMP, 'scripts.html'), 'utf8');
t('page text edit: one value changes, browser sees it', () => {
  const o = M.applyVars(SCR, [{ v: 'T', path: 'zh.faq1q', value: '新問題？' }]);
  eq(E.lineDiff(SCR, o).length, 2); eq(M.readVar(o, 'T').data.zh.faq1q, '新問題？');
  assert(M.safety(SCR, o).ok, 'safety');
});
t('premium edit: one cell changes, NA works, scripts still parse', () => {
  const o = M.applyVars(SCR, [{ v: 'PREMIUM_RATES', path: 'fwd-standard.30.male-smoker', value: [3500, 350] }, { v: 'PREMIUM_RATES', path: 'fwd-standard.35.male-smoker', value: 'NA' }]);
  const r = M.readVar(o, 'PREMIUM_RATES').data['fwd-standard'];
  eq(JSON.stringify(r[30]['male-smoker']), '[3500,350]'); eq(r[35]['male-smoker'], 'NA');
  assert(M.safety(SCR, o).ok, 'safety'); eq(E.lineDiff(SCR, o).length, 4);
});
t('premium edit with an empty box → blocked with a clear message', () => {
  try { M.applyVars(SCR, [{ v: 'PREMIUM_RATES', path: 'fwd-standard.30.male-smoker', value: [NaN, 350] }]); throw new Error('no error'); }
  catch (e) { assert(/empty or not a number/.test(e.message), e.message); }
});
const HERO = fs.readFileSync(path.join(COMP, 'hero.html'), 'utf8');
t('hero text controlled by Page text is marked locked', () => {
  const F = M.htmlFields(HERO, { overriddenIds: life.overriddenIds });
  assert(F.filter(f => f.kind === 'text').every(f => f.lockedBy), JSON.stringify(F.map(f => f.lockedBy)));
});
const SEO = fs.readFileSync(path.join(COMP, 'seo-content.html'), 'utf8');
t('content edit: one text changes, tags untouched', () => {
  const F = M.htmlFields(SEO); const k = F.findIndex(f => f.kind === 'text' && f.value.length > 10);
  const o = M.applyHtml(SEO, F, { [k]: 'New paragraph text' });
  eq(E.lineDiff(SEO, o).length, 2); assert(M.safety(SEO, o).ok, 'safety');
});
t('content edit: text with < is rejected', () => {
  const F = M.htmlFields(SEO); const k = F.findIndex(f => f.kind === 'text');
  assert(M.htmlFieldErrors(F, { [k]: 'a <b>bold' }).length === 1, 'should reject');
});
const BAN = fs.readFileSync(path.join(COMP, 'promo-banner.html'), 'utf8');
t('banner: link must be https, alt cannot be empty', () => {
  const F = M.htmlFields(BAN); const href = F.findIndex(f => f.attr === 'href'), alt = F.findIndex(f => f.attr === 'alt');
  eq(M.htmlFieldErrors(F, { [href]: 'www.fwd.com', [alt]: ' ' }).length, 2);
});
t('banner: add then remove → original bytes; added banner keeps tracking hooks', () => {
  const a = M.addSlide(BAN); eq(M.slides(a).length, 2); assert(M.safety(BAN, a, { expectStructure: true }).ok, 'safety');
  eq(M.removeSlide(a, 1), BAN);
});
t('direct code: removing an id the scripts use → blocked', () => {
  const SB = fs.readFileSync(path.join(COMP, 'sidebar-and-products.html'), 'utf8');
  const o = SB.replace(/\sid="[^"]+"/, '');
  assert(o !== SB, 'fixture has an id'); const s = M.safety(SB, o); assert(!s.ok && /relies on/.test(s.errors.join()), s.errors.join());
  assert(M.safety(SB, o, { allowHookRemoval: true }).ok, 'override should allow');
});
t('direct code: deleting a function from scripts → blocked', () => {
  const o = SCR.replace('function getPlanPrice(', 'function getPlanPriceX(');
  assert(!M.safety(SCR, o).ok, 'should block');
});
t('direct code: syntax error in scripts → blocked', () => assert(!M.safety(SCR, SCR.replace('var LANG=', 'var LANG==')).ok, 'should block'));
t('direct code: broken CSS brace → blocked', () => {
  const ST = fs.readFileSync(path.join(COMP, 'styles.html'), 'utf8');
  assert(!M.safety(ST, ST.replace('}', '')).ok, 'should block');
});
t('direct code: broken JSON-LD in head → blocked', () => {
  const HD = fs.readFileSync(path.join(COMP, 'head.html'), 'utf8');
  const i = HD.indexOf('ld+json'); const o = HD.slice(0, i) + HD.slice(i).replace('{', '{,');
  assert(!M.safety(HD, o).ok, 'should block');
});

console.log('\nreview.js (the copy-button gate)');
const R = require('./review.js');
const pd = life.modules.find(m => m.file === 'product-data');
t('review: untouched module → no changes, copy stays off', () => {
  const d = E.load(SRC, cfg); const r = R.review(life, pd, { mode: 'form', original: SRC, doc: d, order: d.records.map(x => x.id), fields: {} });
  eq(r.changes.length, 0);
});
t('review: ranking change → ok with a Ranking row', () => {
  const d = E.load(SRC, cfg); const r = R.review(life, pd, { mode: 'form', original: SRC, doc: d, order: d.records.map(x => x.id).reverse(), fields: {} });
  assert(r.res.ok && r.changes.some(c => c.product === 'Ranking'), JSON.stringify(r.res));
});
t('review: bad promo code → blocked', () => {
  const d = E.load(SRC, cfg); const r = R.review(life, pd, { mode: 'form', original: SRC, doc: d, order: d.records.map(x => x.id), fields: { [first]: { 'exclusive.code': 'BAD CODE' } } });
  assert(!r.res.ok, 'should block');
});
t('review: scripts premium edit → change row; empty cell → blocked', () => {
  const sm = life.modules.find(m => m.file === 'scripts');
  const ok = R.review(life, sm, { mode: 'form', original: SCR, base: SCR, vedits: { 'PREMIUM_RATES|bowtie.30.male-non-smoker': { v: 'PREMIUM_RATES', path: 'bowtie.30.male-non-smoker', value: [1776, 1500] } } });
  assert(ok.res.ok && ok.changes.length === 1, JSON.stringify(ok));
  const bad = R.review(life, sm, { mode: 'form', original: SCR, base: SCR, vedits: { 'PREMIUM_RATES|bowtie.30.male-non-smoker': { v: 'PREMIUM_RATES', path: 'bowtie.30.male-non-smoker', value: [NaN, 1500] } } });
  assert(!bad.res.ok, 'should block');
});

console.log('\nLive-page check (snapshot of the live ZH page, 2026-10-15)');
const LIVE = fs.readFileSync(path.join(here, 'fixtures/life-zh-live-2026-10-15.html'), 'utf8');
// What the live page actually held on 2026-10-15, verified by hand: these repo copies are current…
const CURRENT = ['head', 'styles', 'hero', 'promo-banner', 'sidebar-and-products', 'claims-section', 'seo-content', 'sticky-elements', 'product-data'];
// …these were edited in HubSpot and never copied back (emoji added, 💪🏻 → 💪🏽)…
const DRIFTED = ['trust-bar', 'compare-banner', 'footer-cta', 'scripts'];
// …and these are not on the live page at all.
const ABSENT = ['mobile-quote-bar', 'category-tabs', 'faq-section'];
for (const m of life.modules) {
  const h = fs.readFileSync(path.join(COMP, m.file + '.html'), 'utf8');
  const want = CURRENT.includes(m.file) ? 'match' : DRIFTED.includes(m.file) ? 'changed' : ABSENT.includes(m.file) ? 'missing' : '?';
  t(`live check: ${m.file} → ${want}`, () => eq(M.liveCheck(h, LIVE, m.fingerprint).status, want));
}
t('live check positive control: one-character edit to a matching module → changed', () => {
  const h = fs.readFileSync(path.join(COMP, 'product-data.html'), 'utf8').replace("code:'MHFWD'", "code:'MHFWX'");
  eq(M.liveCheck(h, LIVE, 'PRODUCT DATA').status, 'changed');
});
t('live check positive control: a line added on the live page → changed', () => {
  const h = fs.readFileSync(path.join(COMP, 'hero.html'), 'utf8');
  const L2 = LIVE.replace('<!-- Component: Hero Section -->', '<!-- Component: Hero Section -->\n<p>new line</p>');
  eq(M.liveCheck(h, L2, 'Component: Hero Section').status, 'changed');
});

console.log('\nLoad from live page (snapshot script logic)');
for (const m of life.modules) {
  t(`live code for ${m.file}: found once, passes safety, loads in its editor`, () => {
    const r = M.liveModuleCode(LIVE, m.fingerprint); assert(r.code, r.error);
    assert(M.safety(r.code, r.code).ok, 'safety');
    if (m.editor === 'products') eq(E.load(r.code, cfg).records.length, 6);
    if (m.vars) m.vars.filter(v => v.v[0] !== '@').forEach(v => assert(M.readVar(r.code, v.v), v.v));
    eq(M.liveCheck(r.code, LIVE, m.fingerprint).status, 'match');
  });
}
t('live product-data: ranking change on live code → checks pass, browser order correct', () => {
  const code = M.liveModuleCode(LIVE, 'PRODUCT DATA').code; const d = E.load(code, cfg);
  const order = d.records.map(r => r.id).reverse(); const o = E.build(d, { order });
  assert(E.check(code, o, cfg).ok, 'check'); eq(runModule(o).P.map(p => p.id).join(), order.join());
});

/* ===== Life EN, CI, OSI — against saved copies of their live pages (2026-10-15) ===== */
for (const key of ['life-en', 'ci', 'osi']) {
  const page = PAGES.find(p => p.key === key), pc = page.data;
  const LV = fs.readFileSync(path.join(here, `fixtures/${key}-live-2026-10-15.html`), 'utf8');
  console.log(`\n${page.label} (live copy)`);
  const codeOf = m => M.liveModuleCode(LV, m.fingerprint).code;
  for (const m of page.modules) {
    t(`${key} ${m.file}: found once on live, passes safety, loads in its editor`, () => {
      const r = M.liveModuleCode(LV, m.fingerprint); assert(r.code, r.error);
      assert(M.safety(r.code, r.code).ok, M.safety(r.code, r.code).errors.join());
      if (m.editor === 'products') { const d = E.load(r.code, pc); assert(d.records.length > 3, 'records'); const c = E.check(r.code, r.code, pc); assert(c.ok, c.errors.join('; ')); const other = c.warnings.filter(w => !/expired/.test(w)); eq(other.length, 0, 'warnings on untouched live data: ' + other.join('; ')); }
      (m.vars || []).filter(v => v.v[0] !== '@' && !v.optional).forEach(v => assert(M.readVar(r.code, v.v), v.v + ' missing'));
      if (m.editor === 'banner') assert(M.slides(r.code).length >= 1, 'no banner slides found');
      if (m.editor === 'content' || m.editor === 'banner') M.htmlFields(r.code, { overriddenIds: page.overriddenIds });
      eq(M.liveCheck(r.code, LV, m.fingerprint).status, 'match');
    });
  }
  const pdm = page.modules.find(m => m.editor === 'products'), PD = codeOf(pdm), D = E.load(PD, pc), ids = D.records.map(r => r.id);
  const allIds = h => { const c = runModule(h); return (c.P_ALL || c.P).map(p => p.id); };
  t(`${key}: no-op build is byte-identical; parser matches the browser`, () => {
    eq(E.build(D, {}), PD);
    eq(JSON.stringify(D.records.map(r => r.data)), JSON.stringify(runModule(PD).P_ALL || runModule(PD).P));
  });
  t(`${key}: reverse ranking → browser order, checks pass, reverse back → original bytes`, () => {
    const o = E.build(D, { order: [...ids].reverse() });
    eq(allIds(o).join(), [...ids].reverse().join()); assert(E.check(PD, o, pc).ok, E.check(PD, o, pc).errors.join());
    eq(E.build(E.load(o, pc), { order: ids }), PD);
  });
  t(`${key}: each product's label comment moves with it`, () => {
    const o = E.build(D, { order: [...ids].reverse() }), L = E.load(o, pc);
    L.records.forEach((r, k) => {
      const block = o.slice(L.blocks[k].from, L.blocks[k].to);
      const name = typeof r.data.name === 'string' ? r.data.name : (r.data.name.zh || r.data.name.en);
      const first = (block.match(/\/\*[\s\S]*?\*\//) || [''])[0];
      assert(first.includes(name.slice(0, 6)) || /PRODUCT CARD START/.test(first), `block ${k} (${r.id}) starts with ${JSON.stringify(first.slice(0, 80))}`);
    });
  });
  const fv = (pdm.vars || []).find(v => v.kind === 'list');
  if (fv) {
    t(`${key}: FAQ edit → one value changes; review gate passes with a FAQ row`, () => {
      const p0 = '0.' + fv.fields[0].p, o = M.applyVars(PD, [{ v: 'FAQS', path: p0, value: '新問題？' }]);
      eq(String(p0.split('.').slice(1).reduce((x, k) => x[k], M.readVar(o, 'FAQS').data[0])), '新問題？');
      const st = { mode: 'form', original: PD, doc: D, order: ids, fields: {}, base: PD, vedits: { ['FAQS|' + p0]: { v: 'FAQS', path: p0, value: '新問題？' } } };
      const r = R.review(page, pdm, st); assert(r.res.ok, r.res.errors.join()); assert(r.changes.some(c => /FAQ/.test(c.product)), JSON.stringify(r.changes));
    });
  }
}

console.log('\nCI on/off switch');
{
  const page = PAGES.find(p => p.key === 'ci'), pc = page.data, pdm = page.modules.find(m => m.editor === 'products');
  const PD = M.liveModuleCode(fs.readFileSync(path.join(here, 'fixtures/ci-live-2026-10-15.html'), 'utf8'), pdm.fingerprint).code, D = E.load(PD, pc);
  const on = D.records.find(r => r.data.enabled !== false).id, off = D.records.find(r => r.data.enabled === false).id;
  t('turning a product off adds enabled:false; the page drops it; Ranking row lists the change', () => {
    const o = E.build(D, { fields: { [on]: { enabled: false } } });
    assert(!runModule(o).P.some(p => p.id === on), 'still shown'); eq(E.lineDiff(PD, o).length, 1, 'one added line');
    assert(E.check(PD, o, pc).ok, 'check'); const cl = E.changeList(PD, o, pc);
    assert(cl.some(c => c.product === 'Ranking') && cl.some(c => c.after === 'Off (hidden)'), JSON.stringify(cl));
  });
  t('turning a hidden product on flips enabled:false → true and the page shows it', () => {
    const o = E.build(D, { fields: { [off]: { enabled: true } } });
    assert(runModule(o).P.some(p => p.id === off), 'not shown'); eq(E.lineDiff(PD, o).length, 2);
  });
  t('switching on a product that is already on changes nothing', () => eq(E.build(D, { fields: { [on]: { enabled: true } } }), PD));
  // Blue WeCare 1 had expiry:null — typing a date failed with 'field "exclusive.expiry.zh" not found' (2026-10-30)
  const noExp = D.records.find(r => r.data.exclusive && r.data.exclusive.expiry === null).id;
  t('offer date on a product with expiry:null → expiry becomes {zh:…}, page shows it', () => {
    const o = E.build(D, { fields: { [noExp]: { 'exclusive.expiry.zh': '限時至2026年11月30日' } } });
    eq(runModule(o).P.find(p => p.id === noExp).exclusive.expiry.zh, '限時至2026年11月30日');
    eq(E.lineDiff(PD, o).length, 2, 'one line swapped'); assert(E.check(PD, o, pc).ok, E.check(PD, o, pc).errors.join());
  });
  t('leaving the date empty on expiry:null changes nothing', () => eq(E.build(D, { fields: { [noExp]: { 'exclusive.expiry.zh': '' } } }), PD));
}

console.log('\nOSI numbers, badges, empty values');
{
  const page = PAGES.find(p => p.key === 'osi'), pc = page.data, pdm = page.modules.find(m => m.editor === 'products');
  const PD = M.liveModuleCode(fs.readFileSync(path.join(here, 'fixtures/osi-live-2026-10-15.html'), 'utf8'), pdm.fingerprint).code, D = E.load(PD, pc);
  const a = D.records.find(r => r.data.disc != null && r.data.badge), id = a.id;
  t('price, discount, empty discount, empty badge → browser sees numbers and null', () => {
    const o = E.build(D, { fields: { [id]: { price: 4500, disc: null, badge: null, promo: null } } });
    const p = runModule(o).P.find(x => x.id === id); eq(p.price, 4500); eq(p.disc, null); eq(p.badge, null); eq(p.promo, null);
    assert(E.check(PD, o, pc).ok, E.check(PD, o, pc).errors.join());
  });
  t('removing a badge moves the product down the visible ranking', () => {
    const o = E.build(D, { fields: { [id]: { badge: null } } });
    assert(E.changeList(PD, o, pc).some(c => c.product === 'Ranking'), 'no Ranking row');
  });
  t('discount higher than price → warning; empty price → blocked', () => {
    const o = E.build(D, { fields: { [id]: { disc: a.data.price + 100 } } });
    assert(E.check(PD, o, pc).warnings.some(w => /not lower/.test(w)), 'warn');
    try { E.build(D, { fields: { [id]: { price: NaN } } }); throw new Error('no error'); } catch (e) { assert(/empty or not a number/.test(e.message), e.message); }
  });
  t('unknown destination or issuer → blocked', () => {
    assert(!E.check(PD, E.build(D, { fields: { [id]: { dest: 'europe' } } }), pc).ok, 'dest');
    assert(!E.check(PD, E.build(D, { fields: { [id]: { iss: 'nobody' } } }), pc).ok, 'iss');
  });
}

console.log('\nOSI every field editable');
{
  const page = PAGES.find(p => p.key === 'osi'), pc = page.data, pdm = page.modules.find(m => m.editor === 'products');
  const PD = fs.readFileSync(path.join(here, 'fixtures/osi-product-data-2026-11-06.html'), 'utf8'), D = E.load(PD, pc);
  const formPaths = pc.fields.map(f => f.path);
  t('every field on every plan is in the form (id stays locked on purpose)', () => {
    const missing = [...new Set(D.records.flatMap(r => Object.keys(r.data)))].filter(k => k !== 'id' && !formPaths.includes(k));
    eq(missing.join(), '');
  });
  t('insurer names and logos are editable tables', () => {
    const vs = pdm.vars.map(v => v.v); assert(vs.includes('ISSUERS') && vs.includes('ISSUER_ICON'), vs.join());
    const o = M.applyVars(PD, [{ v: 'ISSUERS', path: 'starr', value: 'Starr 史帶' }]);
    eq(runModule(o).ISSUERS.starr, 'Starr 史帶'); eq(E.lineDiff(PD, o).length, 2);
    const st = { mode: 'form', original: PD, doc: D, order: D.records.map(r => r.id), fields: {}, base: PD, vedits: { 'ISSUERS|starr': { v: 'ISSUERS', path: 'starr', value: 'Starr 史帶' } } };
    const r = R.review(page, pdm, st); assert(r.res.ok, r.res.errors.join()); assert(r.changes.length > 0, 'no change row');
  });
  t('dropdowns offer exactly the allowed destination and period values', () => {
    pc.fields.filter(f => f.type === 'select').forEach(f => eq(f.options.map(o => o.value).join(), pc.enums[f.path].join(), f.path));
  });
  const s = D.records.find(r => r.id === 'starr-excellent').id, plain = D.records.find(r => r.data.destLabel === undefined && r.data.badgeIcon === undefined).id;
  t('coverage, destination, period, insurer edits → browser sees them, checks pass', () => {
    const o = E.build(D, { fields: { [s]: { tui: 120000, med: 0, dest: 'usca', dur: '2y', iss: 'axa', age: '8至35歲' } } });
    const p = runModule(o).P.find(x => x.id === s);
    eq(p.tui, 120000); eq(p.med, 0); eq(p.dest, 'usca'); eq(p.dur, '2y'); eq(p.iss, 'axa'); eq(p.age, '8至35歲');
    assert(E.check(PD, o, pc).ok, E.check(PD, o, pc).errors.join());
    eq(E.lineDiff(PD, o).length, 10, 'only the 5 edited lines change (old + new each)');
  });
  t('destination text and badge emoji: added to a plan without them, left alone when empty', () => {
    eq(E.build(D, { fields: { [plain]: { destLabel: null, badgeIcon: null } } }), PD);
    const o = E.build(D, { fields: { [plain]: { destLabel: '全球', badgeIcon: '🏷️' } } }), p = runModule(o).P.find(x => x.id === plain);
    eq(p.destLabel, '全球'); eq(p.badgeIcon, '🏷️'); assert(E.check(PD, o, pc).ok, E.check(PD, o, pc).errors.join());
  });
  t('clearing an existing badge emoji → null, card falls back to the default', () => {
    const m = D.records.find(r => r.data.badgeIcon).id, o = E.build(D, { fields: { [m]: { badgeIcon: null } } });
    eq(runModule(o).P.find(x => x.id === m).badgeIcon, null); assert(E.check(PD, o, pc).ok, 'check');
  });
}

console.log('\nCI premium table formats');
{
  const page = PAGES.find(p => p.key === 'ci'), pdm = page.modules.find(m => m.editor === 'products');
  const PD = M.liveModuleCode(fs.readFileSync(path.join(here, 'fixtures/ci-live-2026-10-15.html'), 'utf8'), pdm.fingerprint).code, D = E.load(PD, page.data);
  const st = ve => ({ mode: 'form', original: PD, doc: D, order: D.records.map(r => r.id), fields: {}, base: PD, today: '2026-10-15', vedits: Object.fromEntries(ve.map(e => ['PREMIUM_RATES|' + e.path, { v: 'PREMIUM_RATES', ...e }])) });
  t('a ranking change alone raises no premium warnings (old data is not re-checked)', () => {
    const r = R.review(page, pdm, { ...st([]), order: D.records.map(r => r.id).reverse() }); eq(r.res.warnings.length, 0, r.res.warnings.slice(0, 3).join(' | '));
  });
  t('empty discount → null is fine; note cell edit is fine', () => {
    const r = R.review(page, pdm, st([{ path: 'fwd-upgrade.0.male-smoker-1y', value: [800, null] }, { path: 'zurich-care.0.male-smoker-1y', value: { n: '請到官網索取報價。' } }]));
    assert(r.res.ok && r.res.warnings.length === 0, JSON.stringify(r.res)); eq(r.changes.length, 2);
  });
  t('empty note or discount above original → warning', () => {
    const r = R.review(page, pdm, st([{ path: 'zurich-care.0.male-smoker-1y', value: { n: '' } }, { path: 'fwd-upgrade.0.male-smoker-1y', value: [100, 200] }]));
    eq(r.res.warnings.length, 2, r.res.warnings.join(' | '));
  });
}

console.log('\nVHIS (live copy)');
{
  const page = PAGES.find(p => p.key === 'vhis'), pc = page.data;
  const LV = fs.readFileSync(path.join(here, 'fixtures/vhis-live-2026-10-15.html'), 'utf8');
  for (const m of page.modules) {
    t(`vhis ${m.file}: found once on live, passes safety, loads in its editor`, () => {
      const r = M.liveModuleCode(LV, m.fingerprint); assert(r.code, r.error);
      assert(M.safety(r.code, r.code).ok, M.safety(r.code, r.code).errors.join());
      if (m.editor === 'products') { const c = E.check(r.code, r.code, pc); assert(c.ok, c.errors.join('; ')); }
      (m.vars || []).filter(v => v.v[0] !== '@').forEach(v => assert(M.readVar(r.code, v.v), v.v));
      if (m.editor === 'content') M.htmlFields(r.code, {});
      eq(M.liveCheck(r.code, LV, m.fingerprint).status, 'match');
    });
  }
  const pdm = page.modules.find(m => m.editor === 'products'), PD = M.liveModuleCode(LV, pdm.fingerprint).code, D = E.load(PD, pc);
  const shown = h => runModule(h).DATA.products.slice().sort((a, b) => ((a.rank == null ? Infinity : a.rank) - (b.rank == null ? Infinity : b.rank)) || a.name.localeCompare(b.name)).map(p => p.id);
  const base = shown(PD);
  t('vhis: parser matches the browser; no-op and "same order" builds are byte-identical', () => {
    eq(JSON.stringify(D.records.map(r => r.data)), JSON.stringify(runModule(PD).DATA.products));
    eq(E.build(D, {}), PD); eq(E.build(D, { order: base }), PD);
  });
  t('vhis: reverse the ranking → page order reversed, products stay in place, only rank numbers change', () => {
    const o = E.build(D, { order: [...base].reverse() });
    eq(shown(o).join(), [...base].reverse().join());
    eq(runModule(o).DATA.products.map(p => p.id).join(), runModule(PD).DATA.products.map(p => p.id).join(), 'array order');
    eq(o.split('\n').length, PD.split('\n').length); assert(E.check(PD, o, pc).ok, E.check(PD, o, pc).errors.join());
    assert(E.changeList(PD, o, pc).some(c => c.product === 'Ranking'), 'ranking row');
    const strip = h => runModule(h).DATA.products.map(({ rank, ...rest }) => JSON.stringify(rest)).join();
    eq(strip(o), strip(PD), 'only rank changed');
  });
  t('vhis: offer end, tags, code, link edits → browser sees them; bad date is caught by the form rule', () => {
    const id = D.records.find(r => r.data.offer).id;
    const o = E.build(D, { fields: { [id]: { 'offer.end': '2026-12-31', tags: ['新標籤'], 'offer.code': 'MHVHIS', url: 'https://example.com/a?b=1' } } });
    const p = runModule(o).DATA.products.find(x => x.id === id);
    eq(p.offer.end, '2026-12-31'); eq(JSON.stringify(p.tags), '["新標籤"]'); eq(p.offer.code, 'MHVHIS'); assert(E.check(PD, o, pc).ok, 'check');
    const f = pc.fields.find(x => x.path === 'offer.end'); assert(!new RegExp(f.pattern).test('31/12/2026'), 'pattern');
  });
  t('vhis: expired offer end → warning', () => {
    const id = D.records.find(r => r.data.offer).id, o = E.build(D, { fields: { [id]: { 'offer.end': '2026-01-01' } } });
    assert(E.check(PD, o, { ...pc, today: '2026-10-15' }).warnings.some(w => /expired/.test(w)), 'warn');
  });
  t('vhis: banner list edit (module 09) → one value changes, safety passes', () => {
    const m9 = page.modules.find(m => m.file === '09 banner'), C9 = M.liveModuleCode(LV, m9.fingerprint).code;
    const o = M.applyVars(C9, [{ v: 'BANNERS', path: '0.alt', value: '新 banner 文字' }]);
    eq(M.readVar(o, 'BANNERS').data[0].alt, '新 banner 文字'); eq(E.lineDiff(C9, o).length, 2); assert(M.safety(C9, o).ok, 'safety');
  });
}

console.log('\nVHIS premiums');
{
  const page = PAGES.find(p => p.key === 'vhis'), pc = page.data, pdm = page.modules.find(m => m.editor === 'products');
  const PD = M.liveModuleCode(fs.readFileSync(path.join(here, 'fixtures/vhis-live-2026-10-15.html'), 'utf8'), pdm.fingerprint).code, D = E.load(PD, pc);
  const id = 'fwd-vprime', old = D.records.find(r => r.id === id).data;
  t('change one premium and one first-year price → browser sees them; summary lists each cell', () => {
    const p1 = old.premiums['30']['male-non-smoker'].slice(); p1[0] = 9999;
    const p2 = old.discount.prices['30']['male-non-smoker'].slice(); p2[1] = 1234;
    const o = E.build(D, { fields: { [id]: { 'premiums.30.male-non-smoker': p1, 'discount.prices.30.male-non-smoker': p2 } } });
    const p = runModule(o).DATA.products.find(x => x.id === id);
    eq(p.premiums['30']['male-non-smoker'][0], 9999); eq(p.discount.prices['30']['male-non-smoker'][1], 1234);
    assert(E.check(PD, o, pc).ok, E.check(PD, o, pc).errors.join());
    const cl = E.changeList(PD, o, pc); eq(cl.length, 2, JSON.stringify(cl));
    assert(/Premium 30 · male-non-smoker/.test(cl[0].field), cl[0].field);
  });
  // Philip, 2026-10-16: badges compare the prices the tiles show. FWD 尊衛您's real 16/10 numbers.
  const st = f => ({ mode: 'form', original: PD, doc: D, order: D.records.map(r => r.id), fields: f, base: PD, vedits: {}, today: '2026-10-15' });
  const fwd = (full, promo) => st({ [id]: { 'premiums.30.male-non-smoker': full, 'discount.prices.30.male-non-smoker': promo } });
  const FULL = [14265, 6700, 5756, 4380, 3441, 2774], PROMO = [10699, 3908, 3358, 2555, 2007, 1618];
  const badgeRow = r => r.changes.find(c => /badges/.test(c.field));
  t('premium upload → review shows the badges the page will show (−63% … −85%), no warnings', () => {
    const r = R.review(page, pdm, fwd(FULL, PROMO));
    assert(r.res.ok, r.res.errors.join()); eq(r.res.warnings.length, 0, r.res.warnings.join());
    eq(badgeRow(r).after, 'HK$16,000 −63% · HK$25,000 −69% · HK$50,000 −76% · HK$100,000 −81% · HK$250,000 −85%');
  });
  t('live module 09 (16/10) works the badge out from the shown price (same sum as review.js)', () => {
    const m9 = M.liveModuleCode(fs.readFileSync(path.join(here, 'fixtures/vhis-live-2026-10-16.html'), 'utf8'), 'MODULE 09 —').code;
    assert(m9.includes("function shown(i){ return discAmt(p,i)!=null ? discAmt(p,i) : rates[i]; }") && m9.includes('(1 - shown(i)/basePrice)'),
      'deductibleBlock changed - update tierBadges in review.js to match');
  });
  t('removing the shown-price badge from module 09 → copy blocked', () => {
    const m9 = M.liveModuleCode(fs.readFileSync(path.join(here, 'fixtures/vhis-live-2026-10-16.html'), 'utf8'), 'MODULE 09 —').code;
    const old = m9.replace(/function shown\(i\)\{[^\n]*\}\n\s*var basePrice = shown\(base\);/, 'var basePrice = rates[base];').replace(/shown\(i\)/g, 'rates[i]');
    assert(old !== m9, 'replace did not apply');
    assert(!M.safety(m9, old, {}).ok, 'safety should refuse removing shown()');
  });
  t('offer price above full premium → warning', () => {
    const r = R.review(page, pdm, fwd(FULL, [10699, 7000, 3358, 2555, 2007, 1618]));
    assert(r.res.warnings.some(w => /higher than the full premium/.test(w)), r.res.warnings.join());
  });
  t('only some tiers have an offer price → warning', () => {
    const r = R.review(page, pdm, fwd(FULL, [10699, null, 3358, 2555, 2007, 1618]));
    assert(r.res.warnings.some(w => /some deductible tiers have an offer price/.test(w)), r.res.warnings.join());
  });
  t('higher deductible not cheaper → −0% warning', () => {
    const r = R.review(page, pdm, fwd(FULL, [3000, 3908, 3358, 2555, 2007, 1618]));
    assert(r.res.warnings.some(w => /−0% or less/.test(w)), r.res.warnings.join());
  });
  t('unrelated edit (tags) → no badge row, no badge warnings', () => {
    const r = R.review(page, pdm, st({ [id]: { tags: ['a'] } }));
    assert(!badgeRow(r), 'unexpected badge row'); eq(r.res.warnings.length, 0, r.res.warnings.join());
  });
  t('empty premium cell → blocked', () => {
    const p1 = old.premiums['30']['male-non-smoker'].slice(); p1[0] = NaN;
    try { E.build(D, { fields: { [id]: { 'premiums.30.male-non-smoker': p1 } } }); throw new Error('no error'); } catch (e) { assert(/empty or not a number/.test(e.message), e.message); }
  });
}

console.log('\nTags');
{
  const page = PAGES.find(p => p.key === 'vhis'), pdm = page.modules.find(m => m.editor === 'products');
  const PD = M.liveModuleCode(fs.readFileSync(path.join(here, 'fixtures/vhis-live-2026-10-15.html'), 'utf8'), pdm.fingerprint).code, D = E.load(PD, page.data);
  const st = f => ({ mode: 'form', original: PD, doc: D, order: D.records.map(r => r.id), fields: f, base: PD, vedits: {} });
  t('empty tag → blocked; filled tag → fine', () => {
    assert(!R.review(page, pdm, st({ 'fwd-vprime': { tags: ['a', ''] } })).res.ok, 'empty should block');
    assert(R.review(page, pdm, st({ 'fwd-vprime': { tags: ['a', 'b'] } })).res.ok, 'filled should pass');
  });
  const lp = PAGES.find(p => p.key === 'life-zh'), lm = lp.modules.find(m => m.editor === 'products');
  const LPD = M.liveModuleCode(LIVE, lm.fingerprint).code, LD = E.load(LPD, lp.data);
  t('Life tag with empty Chinese → blocked', () => {
    const r = R.review(lp, lm, { mode: 'form', original: LPD, doc: LD, order: LD.records.map(r => r.id), fields: { bowtie: { tags: [{ zh: '', en: 'x', c: 't-blue' }] } }, base: LPD, vedits: {} });
    assert(!r.res.ok, 'should block');
  });
}

console.log('\nPaste the Excel sheet (real RP Product Details exports)');
{
  const X = require('./excel.js');
  const XL = f => fs.readFileSync(path.join(here, 'fixtures/excel', f), 'utf8');
  const get = (o, p) => p.split('.').reduce((x, k) => x == null ? x : x[k], o);
  const live = key => fs.readFileSync(path.join(here, `fixtures/${key}-live-2026-10-15.html`), 'utf8');
  const prodsOf = (page, code) => E.load(code, page.data).records.map(r => ({ id: r.id, names: [page.data.productLabel(r.data)], aliases: [], provider: [r.data.insurer || r.data.iss || '', r.data.providerId || ''], tiers: r.data.deductibleTiers ? r.data.deductibleTiers.length : null, data: r.data }));
  const count = (res, curOf) => { let same = 0, change = 0, off = 0; res.edits.forEach(e => { if (e.hide) return; const c = curOf(e); if (c === undefined) off++; else if (JSON.stringify(c) === JSON.stringify(e.value)) same++; else change++; }); return { same, change, off }; };
  // Life
  const lp = PAGES.find(p => p.key === 'life-zh'), lv = lp.modules.find(m => m.file === 'scripts').vars.find(v => v.excel);
  const LP = prodsOf(lp, M.liveModuleCode(live('life-zh'), 'PRODUCT DATA').code).map(p => ({ ...p, aliases: lv.excel.aliases[p.id] || [] }));
  const LR = M.readVar(M.liveModuleCode(live('life-zh'), 'var PREMIUM_RATES').code, 'PREMIUM_RATES').data;
  for (const f of ['fwd', 'zurich', 'bowtie', 'blue']) t(`Life "Premium ${f}" sheet → matches live exactly (0 changes)`, () => {
    const res = X.importSheet(XL(`life-premium-${f}.tsv`), LP, { v: 'PREMIUM_RATES', sumInsured: '3M', expect: ['long'] });
    const c = count(res, e => get(LR, e.path)); eq(c.change, 0, JSON.stringify(c)); assert(c.same >= 16, JSON.stringify(c)); eq(res.unmatched.length, 0, res.unmatched.join());
  });
  t('Life: names match by the known Excel names, not by guessing', () => {
    const res = X.importSheet(XL('life-premium-fwd.tsv'), LP, { v: 'PREMIUM_RATES', sumInsured: '3M' });
    assert(res.matches.every(m => m.how === 'known name' || m.how === 'same name'), JSON.stringify(res.matches));
  });
  t('Life: one changed number in the sheet → exactly one change', () => {
    const txt = XL('life-premium-bowtie.tsv').replace('\t1332\t1132.2', '\t1332\t999');
    eq(count(X.importSheet(txt, LP, { v: 'PREMIUM_RATES', sumInsured: '3M' }), e => get(LR, e.path)).change, 1);
  });
  // CI
  const cp = PAGES.find(p => p.key === 'ci'), CPD = M.liveModuleCode(live('ci'), 'var PREMIUM_RATES').code, CR = M.readVar(CPD, 'PREMIUM_RATES').data;
  t('CI "Premium" sheet → all 16 plans matched (Bowtie by provider), 0 changes', () => {
    const res = X.importSheet(XL('ci-premium.tsv'), prodsOf(cp, CPD), { v: 'PREMIUM_RATES', expect: ['ci'] });
    eq(res.matches.length, 16, res.unmatched.join()); const c = count(res, e => get(CR, e.path)); eq(c.change, 0); assert(c.same > 700, JSON.stringify(c));
  });
  // VHIS
  const vp = PAGES.find(p => p.key === 'vhis'), VPD = M.liveModuleCode(live('vhis'), 'MODULE 08 —').code, VP = prodsOf(vp, VPD), by = Object.fromEntries(VP.map(p => [p.id, p.data]));
  t('VHIS "Premium" sheet → 0 changes; female rows ("W") read; another insurer\'s plan (Avo) never matched', () => {
    const res = X.importSheet(XL('vhis-premium.tsv'), VP, { which: 'premium', expect: ['vhis'] });
    const c = count(res, e => get(by[e.id], e.path)); eq(c.change, 0, JSON.stringify(c)); eq(c.same, 4536);
    assert(res.edits.some(e => /female-smoker/.test(e.path)), 'female rows'); assert(res.unmatched.some(n => /Avo/.test(n)), 'Avo should be unmatched');
  });
  t('VHIS "Discounted Premium" sheet → 0 changes (rounding matches the build script)', () => {
    const res = X.importSheet(XL('vhis-discounted.tsv'), VP, { which: 'discount', premiumOf: (id, a, k) => get(by[id], 'premiums.' + a + '.' + k) });
    eq(count(res, e => get(by[e.id], e.path)).change, 0);
  });
  // OSI
  const op = PAGES.find(p => p.key === 'osi'), OPD = M.liveModuleCode(live('osi'), 'var ISSUERS').code, OP = prodsOf(op, OPD), ob = Object.fromEntries(OP.map(p => [p.id, p.data]));
  t('OSI sheet (June file) → 23 plans matched; repeated plan row flagged; old values show as changes', () => {
    const res = X.importSheet(XL('osi-sheet1.tsv'), OP, { expect: ['osi'] });
    eq(res.matches.length, 23); assert(res.notes.some(n => /more than one row/.test(n)), res.notes.join(' | '));
    assert(count(res, e => get(ob[e.id], e.path)).change > 0, 'old file should differ');
  });
  // safety
  t('wrong sheet for the page → clear error', () => assert(/different sheet/.test(X.importSheet(XL('ci-premium.tsv'), LP, { expect: ['long'] }).error), 'error'));
  t('random text → clear error', () => assert(/does not look like/.test(X.importSheet('hello\tworld', LP, {}).error), 'error'));
  t('Excel quoting: cells with tabs, newlines and quotes survive', () => {
    const rows = X.parseTSV('a\t"line1\nline2"\t"say ""hi"""\nb\tc\td\n');
    eq(rows[0][1], 'line1\nline2'); eq(rows[0][2], 'say "hi"'); eq(rows[1].join(), 'b,c,d');
  });
  t('numbers with commas, HK$ and $ are read', () => {
    const txt = XL('life-premium-bowtie.tsv').replace('\t2400\t2040', '\tHK$2,400\t$2,040');
    eq(count(X.importSheet(txt, LP, { v: 'PREMIUM_RATES', sumInsured: '3M' }), e => get(LR, e.path)).change, 0);
  });
}

console.log('\nVHIS: add a plan from the Product Details sheet');
{
  const X = require('./excel.js'), XL = f => fs.readFileSync(path.join(here, 'fixtures/excel', f), 'utf8');
  const vp = PAGES.find(p => p.key === 'vhis'), LV = fs.readFileSync(path.join(here, 'fixtures/vhis-live-2026-10-15.html'), 'utf8');
  const M8 = M.liveModuleCode(LV, 'MODULE 08 —').code, M9 = M.liveModuleCode(LV, 'MODULE 09 —').code;
  const live = E.toJS(E.parseValueAt(M8, M8.indexOf('var DATA = ') + 11)).products;
  const det = X.vhisDetails(XL('vhis-product-details.tsv'));
  const build = (name, id, prov) => X.vhisBuildPlan(det, { col: det.plans.find(p => p.name === name).col, id, providerId: prov, premium: XL('vhis-premium.tsv'), discount: XL('vhis-discounted.tsv') });
  t('every live plan rebuilds from Phillip\'s sheets exactly as the build script made it (all fields, all premiums)', () => {
    let n = 0;
    for (const lp of live) {
      const base = lp.id.replace(/-(asia|global)$/, ''), p = det.plans.find(x => lp.name === x.name || lp.name.indexOf(x.name + ' - ') === 0);
      const r = build(p.name, base, lp.providerId).records.find(x => x.id === lp.id);
      eq(JSON.stringify({ ...r, rank: lp.rank }), JSON.stringify(lp), lp.id); n++;
    }
    eq(n, 16);
  });
  t('a plan priced for two areas becomes two plans (Blue Cross 愛自己 → -asia / -global)', () => eq(build('藍十字 愛自己自願醫保計劃', 'bluecross-self', 'bluecross').records.map(r => r.id).join(), 'bluecross-self-asia,bluecross-self-global'));
  t('no apply link → refused; Disabled in the sheet → warned', () => {
    const avo = build('Avo ⾃願醫保(標準)計劃', 'avo-standard', 'avo'); assert(avo.problems.some(p => /Referral Link/.test(p)), 'link'); assert(avo.warnings.some(w => /Disabled/.test(w)), 'disabled');
  });
  t('remove a live plan, add it back from the sheet → same record; page checks pass; ranking puts it where asked', () => {
    const cfg = vp.data, D = E.load(M8, cfg), without = D.records.filter(r => r.id !== 'fwd-family');
    // module 08 without fwd-family, as if it were a new plan
    const b = D.blocks[D.records.findIndex(r => r.id === 'fwd-family')];
    let m8 = M8.slice(0, b.from) + M8.slice(b.to); m8 = m8.replace(',]', ']').replace(',,', ',');
    E.load(m8, cfg);
    const rec = build('FWD 醫家保醫療計劃', 'fwd-family', 'fwd').records[0];
    const out = E.appendRecords(m8, cfg, [rec]);
    const got = runModule(out).DATA.products.find(p => p.id === 'fwd-family');
    eq(JSON.stringify(got), JSON.stringify({ ...live.find(p => p.id === 'fwd-family'), rank: null }));
    const D2 = E.load(out, cfg), order = cfg.displayOrder(D2.records.map(r => r.data)).map(d => d.id).filter(id => id !== 'fwd-family');
    order.splice(2, 0, 'fwd-family');
    const o2 = E.build(D2, { order });
    const shown = cfg.displayOrder(runModule(o2).DATA.products).map(p => p.id);
    eq(shown.indexOf('fwd-family'), 2);
    const c = E.check(m8, o2, { ...cfg, allowNewIds: ['fwd-family'] }); assert(c.ok, c.errors.join());
    assert(!E.check(m8, o2, cfg).ok, 'without allowNewIds the new product must be flagged');
    assert(E.changeList(m8, o2, cfg).some(x => x.field === 'New product'), 'change list shows the new plan');
  });
  t('module 09: a new plan\'s "viewed" count and a new provider logo are added in the module\'s own style', () => {
    const o = M.applyVars(M9, [{ v: 'SOCIAL_PROOF', path: 'bluecross-premier-asia', value: 5 }, { v: 'LOGOS', path: 'newco', value: 'https://www.google.com/s2/favicons?domain=newco.hk&sz=128' }]);
    eq(M.readVar(o, 'SOCIAL_PROOF').data['bluecross-premier-asia'], 5); eq(M.readVar(o, 'LOGOS').data.newco, 'https://www.google.com/s2/favicons?domain=newco.hk&sz=128');
    assert(o.includes("'bluecross-premier-asia':5"), 'quoted like the other keys'); assert(M.safety(M9, o).ok, 'safety');
  });
}

console.log('\nVHIS add a plan: one column copied on its own');
{
  const X = require('./excel.js'), XL = f => fs.readFileSync(path.join(here, 'fixtures/excel', f), 'utf8');
  const LV = fs.readFileSync(path.join(here, 'fixtures/vhis-live-2026-10-15.html'), 'utf8'), M8 = M.liveModuleCode(LV, 'MODULE 08 —').code;
  const live = E.toJS(E.parseValueAt(M8, M8.indexOf('var DATA = ') + 11)).products;
  t('Clara\'s copied column Q (Product Card Status → Referral Link, "31 Mar 2027") → both 愛自己 plans identical to live', () => {
    const det = X.vhisDetails(XL('vhis-column-q-as-copied.txt')); assert(!det.error && det.single, det.error);
    const b = X.vhisBuildPlan(det, { col: 2, id: 'bluecross-self', providerId: 'bluecross', premium: XL('vhis-premium.tsv'), discount: XL('vhis-discounted.tsv') });
    b.records.forEach(r => { const lp = live.find(x => x.id === r.id); eq(JSON.stringify({ ...r, rank: lp.rank }), JSON.stringify(lp), r.id); });
  });
  for (const [what, cut] of [['6 rows missing', [20, 6]], ['one row missing in the middle', [30, 1]], ['one row missing near the links', [70, 1]]])
    t(`a column with ${what} → asks for the whole sheet instead of guessing`, () => {
      const lines = XL('vhis-column-q-as-copied.txt').replace(/\n+$/, '').split('\n'); lines.splice(cut[0], cut[1]);
      assert(/could not line this up/.test(X.vhisDetails(lines.join('\n')).error || ''), 'should refuse');
    });
  t('one row too many (an extra blank line in the middle) → refused too', () => {
    const lines = XL('vhis-column-q-as-copied.txt').replace(/\n+$/, '').split('\n'); lines.splice(30, 0, '');
    assert(/could not line this up/.test(X.vhisDetails(lines.join('\n')).error || ''), 'should refuse');
  });
}

console.log('\nD11 CC campaign: hosted d11-game-deck.js (CARDS)');
{
  const M = require('./modules.js'), R = require('./review.js');
  const page = PAGES.find(p => p.key === 'd11'), m = page.modules[0], c = page.data;
  const JS = fs.readFileSync(path.join(here, 'fixtures/d11-game-deck-2026-10-28.js'), 'utf8');
  const cards = src => { const d = E.load(src, c); return new Function(src.slice(src.indexOf('var CARDS'), d.arr.end) + ';return CARDS;')(); };
  const state = (fields, order) => { const doc = E.load(JS, c); return { mode: 'form', doc, order: order || doc.records.map(r => r.id), fields: fields || {}, original: JS, vedits: {} }; };
  const doc = E.load(JS, c), first = doc.records[0].id, second = doc.records[1].id;
  t('parser reads the same 13 cards the browser sees', () => { eq(doc.records.length, 13); eq(JSON.stringify(doc.records.map(r => r.data)), JSON.stringify(cards(JS))); });
  t('unchanged file: byte-identical, checks pass, whole file parses as plain JS', () => {
    eq(E.build(doc, {}), JS); const k = E.check(JS, JS, c); assert(k.ok, k.errors.join('; ')); assert(M.safety(JS, JS, { plainJs: true }).ok, 'safety');
  });
  t('unchanged file: no review changes (copy stays off)', () => { const r = R.review(page, m, state()); eq(r.changes.length, 0); });
  t('reward, gift list, CTA and end date edits → only those values change, file still runs', () => {
    const gifts = 'HK$2,500 現金回贈 | HK$2,500\nDyson 風筒 "HD16" | HK$3,980';
    const r = R.review(page, m, state({ [first]: { gifts, cta: '即刻申請', offerEnds: '2026/11/30' } }));
    assert(r.res.ok, r.res.errors.join('; ')); eq(r.changes.length, 3);
    const after = cards(r.out)[0];
    eq(after.gifts, gifts); assert(!('rewardAmount' in after), 'MONEYHERO獨家 comes from the first gift, no separate field'); eq(after.cta, '即刻申請'); eq(after.offerEnds, '2026/11/30');
    eq(JSON.stringify(cards(r.out).slice(1)), JSON.stringify(cards(JS).slice(1)), 'other cards untouched');
    new Function(r.out);
    const ed = E.load(r.out, c); eq(r.out.slice(0, ed.arr.start) + r.out.slice(ed.arr.end), JS.slice(0, doc.arr.start) + JS.slice(doc.arr.end), 'outside CARDS');
  });
  t('promo code: set, then cleared; a full sentence instead of the code is blocked', () => {
    // since 2026-11-02 every card carries "promo" (empty when the offer has none) — the editor edits fields, it does not add them
    const JSP = JS.replace(/"rewardValue":/g, '"promo":"","rewardValue":');
    const st = (fields, src) => { const doc = E.load(src, c); return { mode: 'form', doc, order: doc.records.map(r => r.id), fields, original: src, vedits: {} }; };
    const r = R.review(page, m, st({ [first]: { promo: 'HKRMH2' } }, JSP));
    assert(r.res.ok, r.res.errors.join('; ')); eq(r.changes.length, 1); eq(cards(r.out)[0].promo, 'HKRMH2'); eq(cards(r.out)[0].gifts, cards(JS)[0].gifts, 'gift lines untouched');
    new Function(r.out);
    const r2 = R.review(page, m, st({ [first]: { promo: '' } }, r.out)); assert(r2.res.ok, r2.res.errors.join('; ')); eq(cards(r2.out)[0].promo, '');
    const r3 = R.review(page, m, st({ [first]: { promo: '需使用推廣碼「HKRMH2」' } }, JSP)); assert(!r3.res.ok, 'full sentence should be blocked');
  });
  t('reorder + hide a card → order changes, hidden card stays in the file', () => {
    const order = doc.records.map(r => r.id); [order[0], order[1]] = [order[1], order[0]];
    const r = R.review(page, m, Object.assign(state({ [second]: { enabled: false } }), { order }));
    assert(r.res.ok, r.res.errors.join('; ')); const after = cards(r.out);
    eq(after[0].id, second); eq(after[0].enabled, false); eq(after.length, 13);
    assert(r.changes.some(x => x.field === 'Order on the page'), 'ranking listed');
  });
  t('bad values are blocked: http link, empty CTA, wrong date format', () => {
    const r = R.review(page, m, state({ [first]: { apply: 'http://www.moneyhero.com.hk/zh/apply/x', cta: '', offerEnds: '30/11/2026' } }));
    assert(!r.res.ok, 'should block'); const all = r.res.errors.join(' | ');
    assert(/apply must be a full https/.test(all) && /"cta" is empty/.test(all) && /YYYY\/MM\/DD/.test(all), all);
  });
  t('an offer end date in the past is warned about', () => {
    const k = E.check(JS, JS, Object.assign({}, c, { today: '2026-11-02' })); assert(k.warnings.some(w => /offer expired on 2026-10-30/.test(w)), k.warnings.join('; '));
  });
  t('code edited directly so the file would not run → blocked', () => {
    const bad = JS.replace("'use strict';", "'use strict'; var x = ;");
    const r = R.review(page, m, Object.assign(state(), { mode: 'code', code: bad }));
    assert(!r.res.ok && r.res.errors.some(e => /would not run/.test(e)), r.res.errors.join('; '));
  });
  t('custom HTML module: listed as module 2, a new ?v= passes the HTML checks (not the JS-file check)', () => {
    const m2 = page.modules[1], MOD = fs.readFileSync(path.join(here, 'fixtures/d11-module-2026-10-28.html'), 'utf8');
    eq(m2.linksHosted, 0); assert(MOD.includes(m2.fingerprint), 'fingerprint');
    const out = MOD.replace(/d11-game-deck\.js\?v=\w+/, 'd11-game-deck.js?v=6606d50a');
    const r = R.review(page, m2, { mode: 'code', code: out, original: MOD });
    assert(r.res.ok, r.res.errors.join('; ')); eq(r.changes.length, 1);
  });
  t('the snapshot job skips the hosted page', () => assert(page.hosted && /!p\.hosted/.test(fs.readFileSync(path.join(here, 'scripts/snapshot.mjs'), 'utf8')), 'snapshot filter'));
}

console.log('\nOSI rewards 獎賞 (filter + card accordion, 2026-11-30)');
{
  const page = PAGES.find(p => p.key === 'osi'), pc = page.data, pdm = page.modules.find(m => m.editor === 'products');
  const PD = fs.readFileSync(path.join(here, 'fixtures/osi-product-data-2026-11-30.html'), 'utf8'), D = E.load(PD, pc);
  const OLD = fs.readFileSync(path.join(here, 'fixtures/osi-product-data-2026-11-06.html'), 'utf8');
  const today = '2026-11-30';
  const rs = (vedits, extra = {}) => ({ mode: 'form', original: PD, doc: D, order: D.records.map(r => r.id), fields: {}, base: PD, today, vedits: Object.fromEntries(vedits.map(e => [e.v + '|' + e.path, e])), ...extra });
  const rw = (path, value) => ({ v: 'REWARDS', path, value });
  const live = runModule(PD).REWARDS.hktvmall200;
  t('the Rewards tab is listed, optional, and has a shortcut', () => {
    const v = pdm.vars.find(x => x.v === 'REWARDS'); assert(v && v.kind === 'rewards' && v.optional, 'var'); assert(page.shortcuts.some(s => s.tab === 'REWARDS'), 'shortcut');
  });
  t('a product-data module from before rewards still opens (every required tab is there)', () => {
    assert(!M.readVar(OLD, 'REWARDS'), 'old fixture has no REWARDS');
    pdm.vars.filter(v => v.v[0] !== '@' && !v.optional).forEach(v => assert(M.readVar(OLD, v.v), v.v + ' missing'));
    const r = R.review(page, pdm, { mode: 'form', original: OLD, doc: E.load(OLD, pc), order: E.load(OLD, pc).records.map(r => r.id), fields: {}, base: OLD, vedits: {} }); assert(r.res.ok, r.res.errors.join());
  });
  t('editor reads the same rewards the browser sees', () => eq(JSON.stringify(M.readVar(PD, 'REWARDS').data), JSON.stringify(runModule(PD).REWARDS)));
  t('text, value, image, last day, T&C edits → browser sees them, only those lines change', () => {
    const ed = [rw('hktvmall200.label', '即送HK$300 HKTVmall 電子禮券'), rw('hktvmall200.value', 300), rw('hktvmall200.end', '2026-12-31'), rw('hktvmall200.tnc', 'https://www.moneyhero.com.hk/tnc'), rw('hktvmall200.image', 'https://example.com/a.png')];
    const o = M.applyVars(PD, ed), x = runModule(o).REWARDS.hktvmall200;
    eq(x.label, '即送HK$300 HKTVmall 電子禮券'); eq(x.value, 300); eq(x.end, '2026-12-31'); eq(x.tnc, 'https://www.moneyhero.com.hk/tnc'); eq(x.image, 'https://example.com/a.png');
    eq(E.lineDiff(PD, o).length, 10, '5 lines, old + new');
    const r = R.review(page, pdm, rs(ed)); assert(r.res.ok, r.res.errors.join()); assert(!r.res.warnings.some(w => /T&C/.test(w)), 'T&C warning gone');
    assert(r.changes.some(c => c.field === '最後一日 Last day' && c.after === '2026-12-31'), JSON.stringify(r.changes));
  });
  t('clearing the last day writes null (no end date)', () => {
    const o = M.applyVars(M.applyVars(PD, [rw('hktvmall200.end', '2026-12-31')]), [rw('hktvmall200.end', null)]); eq(runModule(o).REWARDS.hktvmall200.end, null);
  });
  t('ticking and unticking plans → browser sees the list; change list names the plans', () => {
    const list = live.products.filter(id => id !== 'msig-medical-1y').concat(['axa-global']);
    const r = R.review(page, pdm, rs([rw('hktvmall200.products', list)])); assert(r.res.ok, r.res.errors.join());
    eq(runModule(r.out).REWARDS.hktvmall200.products.join(), list.join());
    const c = r.changes.find(c => c.field === '合資格計劃 Eligible plans'); assert(c, JSON.stringify(r.changes));
    assert(/removed: MSIG/.test(c.before) && /added: AXA/.test(c.after), JSON.stringify(c));
  });
  t('a plan id that is not on the page → blocked', () => {
    const r = R.review(page, pdm, rs([rw('hktvmall200.products', live.products.concat(['nobody-plan']))])); assert(!r.res.ok && /nobody-plan/.test(r.res.errors.join()), r.res.errors.join());
  });
  t('http:// or spaced links, empty filter text, non-number value, bad date → blocked', () => {
    for (const e of [rw('hktvmall200.tnc', 'http://x.com'), rw('hktvmall200.image', 'https://x.com/a b.png'), rw('hktvmall200.label', ' '), rw('hktvmall200.end', '31/12/2026')]) {
      const r = R.review(page, pdm, rs([e])); assert(!r.res.ok, e.path + ' passed');
    }
    const r = R.review(page, pdm, rs([rw('hktvmall200.value', NaN)])); assert(!r.res.ok, 'NaN value passed');
  });
  t('no T&C on a live reward → warning (compliance), not blocked', () => {
    const r = R.review(page, pdm, rs([rw('hktvmall200.value', 250)])); assert(r.res.ok); assert(r.res.warnings.some(w => /no T&C link/.test(w)), r.res.warnings.join());
  });
  t('a last day in the past → warning that the reward is hidden', () => {
    const r = R.review(page, pdm, rs([rw('hktvmall200.end', '2026-11-29')])); assert(r.res.ok); assert(r.res.warnings.some(w => /has passed/.test(w)), r.res.warnings.join());
    assert(!r.res.warnings.some(w => /no T&C/.test(w)), 'ended reward should not ask for T&C');
  });
  t('untick all → warning, the filter would show no plans', () => {
    const r = R.review(page, pdm, rs([rw('hktvmall200.products', [])])); assert(r.res.ok); assert(r.res.warnings.some(w => /no plans ticked/.test(w)), r.res.warnings.join());
  });
  t('add a new reward → browser sees both, the old one unchanged, checks pass', () => {
    const nr = { label: '即送Apple禮品卡', cardTitle: 'HK$300 Apple 禮品卡', value: 300, image: 'https://example.com/apple.png', end: '2026-12-31', tnc: 'https://example.com/tnc', products: ['axa-global', 'axa-usca'] };
    const r = R.review(page, pdm, rs([rw('apple300', nr)])); assert(r.res.ok, r.res.errors.join());
    const R2 = runModule(r.out).REWARDS; eq(JSON.stringify(R2.apple300), JSON.stringify(nr)); eq(JSON.stringify(R2.hktvmall200), JSON.stringify(live));
    assert(r.changes.some(c => /New reward \(apple300\)/.test(c.field)), JSON.stringify(r.changes));
  });
  t('a reward code with capitals or spaces → blocked (it goes in the ad link)', () => {
    const r = R.review(page, pdm, rs([rw('Apple 300', { label: 'x', value: 1, image: '', end: null, tnc: '', products: [] })])); assert(!r.res.ok, 'passed');
  });
  t('the page scripts still run on an edited module: reward filter shows the ticked plans', () => {
    const o = M.applyVars(PD, [rw('hktvmall200.products', ['generali-usca', 'boc-basic-1y'])]), ctx = runModule(o);
    eq(ctx.P.filter(p => ctx.REWARDS.hktvmall200.products.includes(p.id)).length, 2);
  });
  t('a price edit leaves the rewards untouched and adds no reward rows to the change list', () => {
    const id = D.records[0].id, r = R.review(page, pdm, rs([], { fields: { [id]: { price: 3999 } } }));
    assert(r.res.ok, r.res.errors.join()); assert(!r.changes.some(c => /Rewards/.test(c.product)), JSON.stringify(r.changes));
    eq(JSON.stringify(runModule(r.out).REWARDS), JSON.stringify(runModule(PD).REWARDS));
  });
}

console.log('\nPA 個人意外 (new vertical, 2026-11-30)');
{
  const X = require('./excel.js');
  const page = PAGES.find(p => p.key === 'pa'), pc = page.data, dir = path.join(here, 'fixtures/pa-2026-11-06');
  const files = fs.readdirSync(dir).sort(), mods = Object.fromEntries(files.map(f => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
  // wrapped the way HubSpot serves each custom-HTML module, so the snapshot finder sees a real page
  const all = files.map(f => '<div class="hs_cos_wrapper" data-hs-cos-general-type="widget" data-hs-cos-type="module">' + mods[f] + '</div></div><!--end widget-span -->').join('\n'), PD = mods['08-product-data.html'], BH = mods['09-scripts.html'];
  const pdm = page.modules.find(m => m.editor === 'products'), bhm = page.modules.find(m => m.file === '09 behaviour');
  const D = E.load(PD, pc), browser = runModule(PD).DATA.products, get = (o, p) => p.split('.').reduce((x, k) => x == null ? x : x[k], o);
  const st = (fields, extra = {}) => ({ mode: 'form', original: PD, doc: D, order: D.records.map(r => r.id), fields, base: PD, vedits: {}, ...extra });
  t('page is listed and every module is found exactly once in the built page', () => {
    assert(page.status === 'live', 'status');
    page.modules.forEach(m => { const r = M.liveModuleCode(all, m.fingerprint); assert(r.code, m.file + ': ' + (r.error || 'not found')); });
  });
  t('every module passes the safety check unchanged and loads in its editor', () => {
    page.modules.forEach(m => { const code = M.liveModuleCode(all, m.fingerprint).code; assert(M.safety(code, code).ok, m.file);
      (m.vars || []).filter(v => v.v[0] !== '@' && !v.optional).forEach(v => assert(M.readVar(code, v.v), m.file + ' ' + v.v)); });
  });
  t('parser reads the same 15 plans the browser sees; no-op build is byte-identical', () => {
    eq(D.records.length, 15); eq(JSON.stringify(D.records.map(r => r.data)), JSON.stringify(browser)); eq(E.build(D, {}), PD);
    const c = E.check(PD, PD, pc); assert(c.ok, c.errors.join('; '));
  });
  t('every plan field is in the form or listed as code-only (id locked)', () => {
    const known = pc.fields.map(f => f.path.split('.')[0]).concat(pc.codeOnly, ['id']);
    eq([...new Set(D.records.flatMap(r => Object.keys(r.data)))].filter(k => !known.includes(k)).join(), '');
  });
  t('ranking follows the page: rank first, then the data order', () => {
    eq(pc.displayOrder(browser).map(d => d.id).join(), browser.map(d => d.id).join(), 'no ranks yet → data order');
    const ranked = browser.map((d, i) => i === 5 ? Object.assign({}, d, { rank: 1 }) : d);
    eq(pc.displayOrder(ranked)[0].id, browser[5].id);
  });
  const id = 'fwd-mysafe';
  t('apply link, 醫療保障 type, offer, tags → browser sees them, checks pass', () => {
    const o = E.build(D, { fields: { [id]: { url: 'https://www.fwd.com.hk/pa?utm_source=moneyhero', planType: '不需要醫療保障', 'offer.text': '經MoneyHero投保享9折', 'offer.code': 'MHPA10', 'offer.end': '2026-12-31', tags: ['人氣之選'] } } });
    const p = runModule(o).DATA.products.find(x => x.id === id);
    eq(p.url, 'https://www.fwd.com.hk/pa?utm_source=moneyhero'); eq(p.planType, '不需要醫療保障'); eq(p.offer.code, 'MHPA10'); eq(p.tags.join(), '人氣之選');
    const c = E.check(PD, o, pc); assert(c.ok, c.errors.join('; '));
  });
  t('unknown 醫療保障 value or an http:// link → blocked', () => {
    assert(!E.check(PD, E.build(D, { fields: { [id]: { planType: '其他' } } }), pc).ok, 'planType');
    assert(!E.check(PD, E.build(D, { fields: { [id]: { url: 'http://x.com' } } }), pc).ok, 'url');
  });
  t('a premium cell edit → browser sees it, only that plan changes', () => {
    const o = E.build(D, { fields: { [id]: { 'premiums.30.文職': [888] } } }), p = runModule(o).DATA.products;
    eq(p.find(x => x.id === id).premiums['30']['文職'][0], 888);
    eq(JSON.stringify(p.filter(x => x.id !== id)), JSON.stringify(browser.filter(x => x.id !== id)));
    const r = R.review(page, pdm, st({ [id]: { 'premiums.30.文職': [888] } })); assert(r.res.ok, r.res.errors.join('; '));
  });
  t('provider logos are an editable table in module 09', () => {
    const o = M.applyVars(BH, [{ v: 'LOGOS', path: 'fwd', value: 'https://example.com/fwd.svg' }]);
    eq(M.readVar(o, 'LOGOS').data.fwd, 'https://example.com/fwd.svg'); eq(E.lineDiff(BH, o).length, 2);
    const r = R.review(page, bhm, { mode: 'form', original: BH, base: BH, vedits: { 'LOGOS|fwd': { v: 'LOGOS', path: 'fwd', value: 'https://example.com/fwd.svg' } } }); assert(r.res.ok, r.res.errors.join());
  });
  const prods = D.records.map(r => ({ id: r.id, names: [pc.productLabel(r.data)], aliases: [], provider: [r.data.insurer, r.data.providerId], tiers: 1 }));
  t('the Excel "Premium" sheet the page was built from → recognised, every plan matched, 0 changes', () => {
    const res = X.importSheet(fs.readFileSync(path.join(here, 'fixtures/excel/pa-premium.tsv'), 'utf8'), prods, { expect: ['pa'] });
    assert(!res.error, res.error); eq(res.format, 'pa'); eq(res.matches.length, 15, JSON.stringify(res.unmatched));
    const by = Object.fromEntries(D.records.map(r => [r.id, r.data]));
    let same = 0, change = 0, hideShown = 0;
    res.edits.forEach(e => { const c = get(by[e.id], e.path); if (e.hide) { if (c !== undefined) hideShown++; return; } if (c === undefined) return; JSON.stringify(c) === JSON.stringify(e.value) ? same++ : change++; });
    eq(change, 0); eq(hideShown, 0, 'PRODUCT NOT SHOWN cells are absent on the page'); assert(same > 2000, 'same ' + same);
  });
  t('a changed price in the sheet → exactly that change; .5 prices are kept, not rounded', () => {
    const tsv = fs.readFileSync(path.join(here, 'fixtures/excel/pa-premium.tsv'), 'utf8').split('\n');
    const row = tsv.findIndex(l => /^30\t文職\t/.test(l)), cells = tsv[row].split('\t'); cells[2] = '1777.5'; tsv[row] = cells.join('\t');
    const res = X.importSheet(tsv.join('\n'), prods, { expect: ['pa'] }), by = Object.fromEntries(D.records.map(r => [r.id, r.data]));
    const ch = res.edits.filter(e => !e.hide && get(by[e.id], e.path) !== undefined && JSON.stringify(get(by[e.id], e.path)) !== JSON.stringify(e.value));
    eq(ch.length, 1); eq(ch[0].id, D.records[0].id); eq(ch[0].path, 'premiums.30.文職'); eq(ch[0].value[0], 1777.5);
  });
  t('a VHIS sheet pasted on the PA page → told it is the wrong sheet', () => {
    const res = X.importSheet(fs.readFileSync(path.join(here, 'fixtures/excel/vhis-premium.tsv'), 'utf8'), prods, { expect: ['pa'] }); assert(res.error && /VHIS/.test(res.error), res.error);
  });
}

console.log('\nPA discounts added by PCT (Clara, 2026-12-28)');
{
  const X = require('./excel.js');
  const page = PAGES.find(p => p.key === 'pa'), pc = page.data, pdm = page.modules.find(m => m.editor === 'products');
  const PD = fs.readFileSync(path.join(here, 'fixtures/pa-2026-12-28/08-product-data.html'), 'utf8'), D = E.load(PD, pc);
  const get = (o, p) => p.split('.').reduce((x, k) => x == null ? x : x[k], o), plan = (html, id) => E.load(html, pc).records.find(r => r.id === id).data;
  const rv = fields => R.review(page, pdm, { mode: 'form', original: PD, doc: D, order: D.records.map(r => r.id).sort((a, b) => plan(PD, a).rank - plan(PD, b).rank), fields, base: PD, vedits: {}, today: '2026-12-28' });
  t('Discounts has its own shortcut to the tab that holds it', () => assert(page.shortcuts.some(s => /Discounts/.test(s.label) && pdm.vars.some(v => v.v === s.tab && v.addDiscount)), 'shortcut'));
  const FWD = 'fwd-mysafe', AXA = 'axa-smartprotect-basic';
  const cut = (id, pct) => JSON.parse(JSON.stringify(plan(PD, id).premiums), (k, v) => typeof v === 'number' ? Math.round(v * (100 - pct)) / 100 : v);
  const disc = (extra = {}) => ({ label: '優惠價', firstYear: false, prices: cut(FWD, 10), ...extra });
  t('discount on a plan that has none → browser sees it, other plans untouched, one line in the change list', () => {
    const r = rv({ [FWD]: { discount: disc(), 'offer.end': '2027-01-31' } }); assert(r.res.ok, r.res.errors.join('; ')); eq(r.res.warnings.length, 0, r.res.warnings.join());
    const p = runModule(r.out).DATA.products, f = p.find(x => x.id === FWD); eq(f.discount.prices['30']['文職'][0], 675); eq(f.discount.firstYear, false);
    eq(JSON.stringify(f.offer), '{"code":null,"text":null,"end":"2027-01-31"}');
    eq(JSON.stringify(p.filter(x => x.id !== FWD)), JSON.stringify(runModule(PD).DATA.products.filter(x => x.id !== FWD)));
    const c = r.changes.filter(c => /Discounted premium/.test(c.field)); eq(c.length, 1); assert(/^Added: \d+ prices/.test(c[0].after), c[0].after); eq(r.changes.length, 3, JSON.stringify(r.changes.map(c => c.field)));
  });
  t('the new code is still plain JSON inside var DATA, and opens again in the tool', () => {
    const o = rv({ [FWD]: { discount: disc() } }).out; JSON.parse(o.slice(o.indexOf('var DATA = ') + 11, o.indexOf(';\n/* PCT')));
    const D2 = E.load(o, pc); eq(E.build(D2, {}), o);
    const o2 = E.build(D2, { fields: { [FWD]: { 'offer.text': '限時9折', 'offer.code': 'MH10' } } }); eq(plan(o2, FWD).offer.code, 'MH10');
  });
  t('an offer end date set first, then a promo code in a later session → both kept', () => {
    const o = E.build(D, { fields: { [FWD]: { 'offer.end': '2027-01-31' } } }), o2 = E.build(E.load(o, pc), { fields: { [FWD]: { 'offer.code': 'MH10' } } });
    eq(JSON.stringify(plan(o2, FWD).offer), '{"code":"MH10","text":null,"end":"2027-01-31"}');
  });
  t('blocked: no wording chosen, no prices, or a discounted price that is not lower', () => {
    const bad = (d, re) => { const r = rv({ [FWD]: { discount: d } }); assert(!r.res.ok && re.test(r.res.errors.join()), r.res.errors.join() || 'passed'); };
    bad(disc({ firstYear: null }), /first year only or every year/); bad(disc({ prices: {} }), /has no prices/); bad(disc({ prices: cut(FWD, 0) }), /not lower than the full premium/);
  });
  t('warned, not blocked: no end date; some ages with no discounted price', () => {
    const prices = cut(FWD, 10); prices['30']['文職'] = [null];
    const r = rv({ [FWD]: { discount: disc({ prices }) } }); assert(r.res.ok, r.res.errors.join()); const w = r.res.warnings.join(' | '); assert(/no end date/.test(w) && /age 30 文職/.test(w), w);
  });
  t('raising a premium below its discount is caught too', () => { const r = rv({ [AXA]: { 'premiums.30.文職': [1000] } }); assert(!r.res.ok && /not lower/.test(r.res.errors.join()), 'passed'); });
  t('remove the AXA discount → null, full price only, one line in the change list', () => {
    const r = rv({ [AXA]: { discount: null, 'offer.end': null } }); assert(r.res.ok, r.res.errors.join()); eq(plan(r.out, AXA).discount, null); assert(r.changes.some(c => /^Removed/.test(c.after)), JSON.stringify(r.changes));
  });
  const prods = D.records.map(r => ({ id: r.id, names: [r.data.name], aliases: [], provider: [r.data.insurer, r.data.providerId], tiers: 1 }));
  t('the 28/12 sheet (Discounted Premium columns) → full and discounted prices all match the page', () => {
    const res = X.importSheet(fs.readFileSync(path.join(here, 'fixtures/excel/pa-premium-discounted.tsv'), 'utf8'), prods, { expect: ['pa'] }); assert(!res.error, res.error); eq(res.notes.length, 0, res.notes.join());
    const by = Object.fromEntries(D.records.map(r => [r.id, r.data])); let full = 0, dis = 0;
    res.edits.filter(e => !e.hide).forEach(e => { const c = get(by[e.id], e.path); if (e.disc) { eq(c ? c[0] : null, e.value[0], e.id + ' ' + e.path); if (c) dis++; } else { eq(JSON.stringify(c), JSON.stringify(e.value), e.id + ' ' + e.path); full++; } });
    assert(full > 1500 && dis === 315, full + ' / ' + dis);
  });
}


console.log('\nHide and remove, every page (Clara, 2026-12-08)');
{
  const rd = f => fs.readFileSync(path.join(here, f), 'utf8');
  const SRCS = {
    'life-zh': () => M.liveModuleCode(rd('fixtures/life-zh-live-2026-10-15.html'), 'PRODUCT DATA').code,
    'life-en': () => M.liveModuleCode(rd('fixtures/life-en-live-2026-10-15.html'), 'PRODUCT DATA').code,
    ci: () => M.liveModuleCode(rd('fixtures/ci-live-2026-10-15.html'), 'var PREMIUM_RATES').code,
    osi: () => rd('fixtures/osi-product-data-2026-11-30.html'),
    vhis: () => M.liveModuleCode(rd('fixtures/vhis-live-2026-10-16.html'), 'MODULE 08 —').code,
    pa: () => rd('fixtures/pa-2026-11-06/08-product-data.html'),
    d11: () => rd('fixtures/d11-game-deck-2026-10-28.js')
  };
  // what the page's own scripts will see after the module runs
  const seen = (key, code) => {
    const c = PAGES.find(p => p.key === key).data;
    if (c.plainJs) return E.load(code, c).records.map(r => r.data).filter(d => d.enabled !== false); // D11: game.js skips enabled:false cards
    const ctx = runModule(code); return c.arrayPath ? ctx[c.arrayVar][c.arrayPath] : ctx[c.arrayVar];
  };
  for (const key of Object.keys(SRCS)) {
    const page = PAGES.find(p => p.key === key), c = page.data, pdm = page.modules.find(m => m.editor === 'products');
    const PD = SRCS[key](), D = E.load(PD, c), ids = D.records.map(r => r.id);
    const on = D.records.find(r => r.data.enabled !== false).id;
    t(`${key}: every page has a Show on the page switch and is hideable`, () => { assert(c.hideable, 'hideable'); assert(c.fields.some(f => f.path === 'enabled' && f.type === 'toggle'), 'toggle'); });
    t(`${key}: hide → the page no longer sees it, data kept, checks pass, change list says so`, () => {
      const o = E.build(D, { fields: { [on]: { enabled: false } } });
      assert(!seen(key, o).some(p => p.id === on), 'still shown');
      eq(E.load(o, c).records.length, ids.length, 'data kept');
      const ck = E.check(PD, o, c); assert(ck.ok, ck.errors.join('; '));
      const cl = E.changeList(PD, o, c); assert(cl.some(x => x.after === 'Off (hidden)'), JSON.stringify(cl));
      assert(cl.some(x => x.product === 'Ranking') || seen(key, PD).length === 1, 'ranking row');
      if (!c.hideBuiltIn && !/enabled!==false/.test(PD)) { // the filter line is added once, and only it
        eq((o.match(/PCT editor: products switched off/g) || []).length, 1, 'one filter line');
        const o2 = E.build(E.load(o, c), { fields: { [ids.find(x => x !== on)]: { enabled: false } } });
        eq((o2.match(/PCT editor: products switched off/g) || []).length, 1, 'not added twice');
      }
      if (!c.plainJs) new Function(o.match(/<script[^>]*>([\s\S]*?)<\/script>/g).map(x => x.replace(/<\/?script[^>]*>/g, '')).join('\n'));
    });
    t(`${key}: hide then show again → the page sees it again`, () => {
      const o = E.build(D, { fields: { [on]: { enabled: false } } }), o2 = E.build(E.load(o, c), { fields: { [on]: { enabled: true } } });
      assert(seen(key, o2).some(p => p.id === on), 'not back'); assert(E.check(PD, o2, c).ok, E.check(PD, o2, c).errors.join());
    });
    t(`${key}: remove → gone from the code; allowed only when asked for; change list says Removed`, () => {
      const last = ids[ids.length - 1];
      [on, last].forEach(id => {
        const o = E.build(D, { remove: [id] });
        assert(!E.load(o, c).records.some(r => r.id === id), 'still in code'); eq(E.load(o, c).records.length, ids.length - 1);
        assert(!seen(key, o).some(p => p.id === id), 'still seen');
        const bad = E.check(PD, o, c); assert(!bad.ok && bad.errors.some(e => /gone missing/.test(e)), 'unasked removal must block');
        const ck = E.check(PD, o, Object.assign({}, c, { allowRemovedIds: [id] })); assert(ck.ok, ck.errors.join('; '));
        assert(E.changeList(PD, o, c).some(x => x.after === 'Removed: deleted from the code'), 'change row');
      });
    });
    t(`${key}: review gate — hide one, remove another, reorder`, () => {
      const order = c.rankOnly ? (c.displayOrder ? c.displayOrder(D.records.map(r => r.data)).map(d => d.id) : ids) : ids.slice();
      const [a, b] = order;
      const st = { mode: 'form', original: PD, doc: D, order: order.filter(x => x !== b).reverse(), fields: { [a]: { enabled: false } }, removed: [b], vedits: {}, base: PD, today: '2026-10-20' };
      const RW = (pdm.vars || []).some(v => v.kind === 'rewards') && M.readVar(PD, 'REWARDS');
      const ticked = RW ? Object.keys(RW.data).filter(k => (RW.data[k].products || []).includes(b)) : [];
      if (ticked.length) { // a removed plan still ticked in a reward blocks the copy …
        const r0 = R.review(page, pdm, st); assert(!r0.res.ok && r0.res.errors.some(e => /not on the page/.test(e)), 'reward guard');
        // … and the Remove button unticks it, as here
        ticked.forEach(k => { st.vedits['REWARDS|' + k + '.products'] = { v: 'REWARDS', path: k + '.products', value: RW.data[k].products.filter(x => x !== b) }; });
      }
      const r = R.review(page, pdm, st); assert(r.res.ok, r.res.errors.join('; '));
      const l = seen(key, r.out); assert(!l.some(p => p.id === a || p.id === b), 'a or b still shown');
      eq(E.load(r.out, c).records.length, ids.length - 1);
    });
    if (!c.hideBuiltIn && !/enabled!==false/.test(PD)) t(`${key}: enabled:false typed into the code by hand (no filter line) → blocked`, () => {
      const o = E.build(D, { fields: { [on]: { enabled: false } } }).replace(/\n\/\* PCT editor: products switched off[^\n]*/, '');
      const ck = E.check(PD, o, Object.assign({}, c, { allowOutside: true })); assert(!ck.ok && ck.errors.some(e => /would still show/.test(e)), ck.errors.join());
    });
  }
  t('removing every product is refused', () => {
    const c = PAGES.find(p => p.key === 'osi').data, D = E.load(SRCS.osi(), c);
    let msg = ''; try { E.build(D, { remove: D.records.map(r => r.id) }); } catch (e) { msg = e.message; } assert(/At least one product/.test(msg), msg);
  });
  t('a removed id that is no longer in the module is ignored (re-loaded after Add a plan)', () => {
    const c = PAGES.find(p => p.key === 'vhis').data, PD = SRCS.vhis(), D = E.load(PD, c);
    eq(E.build(D, { remove: ['no-such-plan'] }), PD);
  });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
