import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../src/brand-memory/', import.meta.url));
const compact = JSON.parse(fs.readFileSync(path.join(source, 'brands.compact.json'), 'utf8')).brands;

async function isolated(t) {
  const temp = path.join(os.tmpdir(), 'opencode');
  fs.mkdirSync(temp, { recursive: true });
  const root = fs.mkdtempSync(path.join(temp, 'caption-overrides-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, 'brand-memory');
  fs.cpSync(source, directory, { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  // Never import mutable stores from the real source tree.
  for (const file of ['brands.custom.json', 'memory.json']) {
    fs.writeFileSync(path.join(directory, file), JSON.stringify(file === 'memory.json' ? { brands: {} } : { brands: [] }));
  }
  for (const file of fs.readdirSync(path.join(directory, 'brands'))) {
    if (file.startsWith('auto-')) fs.rmSync(path.join(directory, 'brands', file));
  }
  return { api: await import(pathToFileURL(path.join(directory, 'index.js')).href), directory };
}

test('all 47 brands retain complete profiles after unchanged editor saves and baseline hydration', async (t) => {
  const local = await isolated(t);
  const cloud = await isolated(t);
  for (const { id } of compact) {
    await t.test(id, () => {
      const brand = local.api.getBrandById(id);
      const pack = local.api.fullPack(brand);
      const deep = local.api.getDeepForCompact(brand);
      const full = local.api.getFullBrand(id);
      const files = fs.readdirSync(path.join(local.directory, 'brands'));
      const originals = new Map(files.map((file) => [file, fs.readFileSync(path.join(local.directory, 'brands', file), 'utf8')]));
      const editable = local.api.listEditableCaptionBrands().find((b) => b.id === id);
      local.api.updateSavedCaptionData(id, editable);
      assert.equal(local.api.fullPack(local.api.getBrandById(id)), pack);
      assert.deepEqual(local.api.getDeepForCompact(brand), deep);
      assert.deepEqual(local.api.getDeepBrand(id), deep);
      assert.deepEqual(local.api.getFullBrand(id), full);
      for (const [file, text] of originals) assert.equal(fs.readFileSync(path.join(local.directory, 'brands', file), 'utf8'), text);
      const bundle = local.api.exportFedBrandsBundle();
      for (const entry of bundle.customEntries) assert.deepEqual(entry.captionOverrides, {});
      assert.deepEqual(bundle.deepFiles, {});
      cloud.api.hydrateFedBrandsBundle(bundle);
      assert.equal(cloud.api.fullPack(cloud.api.getBrandById(id)), pack);
      assert.deepEqual(cloud.api.getDeepForCompact(cloud.api.getBrandById(id)), deep);
      assert.deepEqual(cloud.api.getFullBrand(id), full);
    });
  }
});

test('partial edits retain nested research, tag rules and compact-ID owner corrections', async (t) => {
  const { api } = await isolated(t);
  const brand = api.getBrandById('reshine_clinic');
  const before = api.getDeepForCompact(brand);
  const editable = api.listEditableCaptionBrands().find((b) => b.id === brand.id);
  api.updateSavedCaptionData(brand.id, { tone: 'Calm, precise' });
  const after = api.getDeepBrand(brand.id);
  assert.equal(after.brand_id, before.brand_id);
  assert.deepEqual(api.getDeepBrand(before.brand_id), after);
  assert.deepEqual(after.writing_direction, { ...before.writing_direction, tone: ['Calm', 'precise'] });
  assert.deepEqual(after.suggested_hashtag_bank, before.suggested_hashtag_bank);
  const edited = api.listEditableCaptionBrands().find((b) => b.id === brand.id);
  for (const key of ['footer', 'kw', 'phones', 'address']) assert.deepEqual(edited[key], editable[key]);
  api.learnBrand(brand.id, { correction: 'OWNER_COMPACT_SENTINEL: no diagnosis' });
  const pack = api.fullPack(api.getBrandById(brand.id));
  for (const pattern of [/OWNER_COMPACT_SENTINEL/, /HydraFacial/, /PRP for hair concerns/, /Consultation and skin analysis/, /diagnos/i, /guarantee/i]) assert.match(pack, pattern);
});

test('full-only MAP and Luxxe preserve facts, restrictions and uncertainty after edits', async (t) => {
  const { api } = await isolated(t);
  for (const [id, patterns] of [
    ['map_clothing', [/Never funny/, /APPROVED FACTS/, /SOURCE PROVENANCE/]],
    ['luxxe_nail_studio', [/not_resolved/, /Only transformation content/, /Confirmed official Instagram page/]],
  ]) {
    api.updateSavedCaptionData(id, { tone: 'Specific and restrained' });
    assert.equal(api.getDeepBrand(id), null);
    const pack = api.fullPack(api.getBrandById(id));
    for (const pattern of patterns) assert.match(pack, pattern);
  }
});

test('legacy shallow editor bundles compose over research rather than shadowing all 47 brands', async (t) => {
  const local = await isolated(t);
  const fresh = await isolated(t);
  const baseline = new Map(local.api.loadBrands().map((brand) => [brand.id, {
    deep: local.api.getDeepForCompact(brand),
    full: local.api.getFullBrand(brand.id),
  }]));
  const editable = local.api.listEditableCaptionBrands();
  const bundle = { customEntries: [], deepFiles: {} };
  for (const brand of editable) {
    bundle.customEntries.push({ id: brand.id, name: brand.name, fed: true, ready: 'fed' });
    bundle.deepFiles[`auto-${brand.id}.json`] = {
      schema_version: '1.0', brand_id: brand.id, brand_name: brand.name,
      contact: { phones: brand.phones, full_address: brand.address },
      fixed_footer: { lines: brand.footer, user_edited: true },
      seo_keyword_bank: brand.kw,
      writing_direction: { tone: ['Owner voice'] },
      suggested_hashtag_bank: { brand: brand.hashtags },
    };
  }
  local.api.hydrateFedBrandsBundle(bundle);
  fresh.api.hydrateFedBrandsBundle(local.api.exportFedBrandsBundle());
  for (const store of [local.api, fresh.api]) {
    for (const brand of editable) {
      const original = baseline.get(brand.id);
      const deep = store.getDeepBrand(brand.id);
      if (original.deep) {
        assert.deepEqual(deep.established_content_knowledge, original.deep.established_content_knowledge, brand.id);
        assert.deepEqual(deep.writing_direction, { ...original.deep.writing_direction, tone: ['Owner voice'] }, brand.id);
        for (const key of ['rule', 'conditional', 'campaign_only_when_active']) {
          assert.deepEqual(deep.suggested_hashtag_bank?.[key], original.deep.suggested_hashtag_bank?.[key], brand.id);
        }
      } else assert.equal(deep, null, `${brand.id} must remain full-only`);
      assert.deepEqual(store.getFullBrand(brand.id).approved_facts, original.full.approved_facts, brand.id);
    }
    assert.match(store.fullPack(store.getBrandById('reshine_clinic')), /HydraFacial/);
    assert.match(store.fullPack(store.getBrandById('map_clothing')), /Never funny/);
    assert.match(store.fullPack(store.getBrandById('luxxe_nail_studio')), /not_resolved/);
  }
});

test('explicit empty edits stay empty locally and after fresh hydration', async (t) => {
  const { api } = await isolated(t);
  const fresh = await isolated(t);
  for (const id of ['reshine_clinic', 'devi_company', 'map_clothing']) {
    api.updateSavedCaptionData(id, { footer: [], kw: [], phones: [], address: '', hashtags: [], sampleCaption: '', ig: '' });
    api.updateSavedCaptionData(id, { tone: 'Clear' });
  }
  fresh.api.hydrateFedBrandsBundle(api.exportFedBrandsBundle());
  for (const store of [api, fresh.api]) {
    for (const id of ['reshine_clinic', 'devi_company', 'map_clothing']) {
      const edited = store.listEditableCaptionBrands().find((b) => b.id === id);
      for (const key of ['footer', 'kw', 'phones', 'hashtags']) assert.deepEqual(edited[key], []);
      assert.equal(edited.address, '');
      const full = store.getFullBrand(id);
      assert.ok(full.overridden_fields.includes('footer'));
      assert.ok(full.overridden_fields.includes('kw'));
      assert.deepEqual(full.footer_lines, []);
      assert.deepEqual(full.keyword_bank, []);
      assert.deepEqual(full.contacts.phone, []);
      assert.equal(full.contacts.address || '', '', 'null/absent baseline addresses must remain empty, never resurrect text');
      const compactBrand = store.getBrandById(id);
      assert.ok(compactBrand.overridden_fields.includes('footer'));
      assert.ok(compactBrand.overridden_fields.includes('kw'));
      assert.deepEqual(compactBrand.footer, []);
      assert.deepEqual(compactBrand.kw, []);
      const deep = store.getDeepBrand(id);
      if (deep) {
        assert.deepEqual(store.deepFooter(deep, { groupWide: true }), []);
        assert.equal(store.deepPhone(deep), '');
        assert.equal(store.deepAddress(deep), '');
      }
      assert.doesNotMatch(store.fullPack(store.getBrandById(id)), /Footer \(append exactly\)|^Phone:|^Address /m);
    }
  }
});

test('hashtag edits retain conditional/campaign metadata and nested writing knowledge through hydration', async (t) => {
  const local = await isolated(t);
  const fresh = await isolated(t);
  const brand = local.api.loadBrands().find((b) => {
    const bank = local.api.getDeepForCompact(b)?.suggested_hashtag_bank;
    return bank?.rule || bank?.conditional || bank?.campaign_only_when_active;
  });
  assert.ok(brand);
  const original = local.api.getDeepForCompact(brand);
  local.api.updateSavedCaptionData(brand.id, { hashtags: ['#OwnerTag'], tone: 'Owner voice' });
  fresh.api.hydrateFedBrandsBundle(local.api.exportFedBrandsBundle());
  const bank = fresh.api.getDeepBrand(brand.id).suggested_hashtag_bank;
  for (const key of ['rule', 'conditional', 'campaign_only_when_active']) assert.deepEqual(bank[key], original.suggested_hashtag_bank[key]);
  assert.deepEqual(bank.brand, ['#OwnerTag']);
});

test('authoritative empty snapshots remove only obsolete confirmed FED auto files', async (t) => {
  const { api, directory } = await isolated(t);
  const fed = api.feedBrand({ brandName: 'Owner Test Studio', rawText: 'Tone: Precise' });
  const auto = api.ensureAutoBrand({ brandParam: 'Unconfirmed Test Studio', brief: 'hair styling' });
  const builtin = path.join(directory, 'brands', 'reshine_skin_clinic.json');
  const original = fs.readFileSync(builtin, 'utf8');
  api.hydrateFedBrandsBundle({ version: 1, customEntries: [], deepFiles: {} });
  assert.equal(api.listFedBrands().length, 0);
  assert.equal(fs.existsSync(path.join(directory, 'brands', `auto-${fed.id}.json`)), false);
  assert.equal(fs.existsSync(path.join(directory, 'brands', `auto-${auto.brand.id}.json`)), true);
  assert.ok(api.getBrandById(auto.brand.id));
  assert.equal(fs.readFileSync(builtin, 'utf8'), original);
});

test('hydration validates file paths, linked identities and override fields before writing', async (t) => {
  const { api, directory } = await isolated(t);
  const entry = { id: 'safe_brand', name: 'Safe Brand', fed: true };
  for (const bundle of [
    { customEntries: [{ ...entry, id: '../escape' }] },
    { customEntries: [entry], deepFiles: { '../escape.json': { brand_id: entry.id } } },
    { customEntries: [entry], deepFiles: { 'auto-safe_brand.json': { brand_id: 'other_brand' } } },
    { customEntries: [entry], deepFiles: { 'auto-other_brand.json': { brand_id: 'other_brand' } } },
    { customEntries: [{ ...entry, captionOverrides: { id: 'other_brand' } }] },
  ]) assert.throws(() => api.hydrateFedBrandsBundle(bundle), /Invalid/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, 'brands.custom.json'), 'utf8')).brands, []);
});
