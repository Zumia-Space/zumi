// check:memory-archive (T-31 alpha.16 L1, nightly memory tidy-up). Plain Node 24, no window, no network.
// The archive file (tauri/sidecar/memory-archive.mjs) and the notes store's archive / unarchive / archived: an archived note leaves
// memory.db, so recall, the list, the search, the chat tool, the count and the export cannot see it; a restore is exact (text and time);
// the app never deletes an archived note; a crash between the archive write and the note removal leaves exactly one copy; and every file
// the store writes is listed in docs/migration/data-schema.json.
//   node scripts/check-memory-archive.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
let pass = 0, fail = 0;
const ok = (c, name, detail = '') => { if (c) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name} ${detail}`); } };
// Imported by name inside try, so a missing module or export is a FAIL line, not a crash.
const load = async (rel) => { try { return await import(new URL(rel, import.meta.url)); } catch (e) { console.log(`FAIL import ${rel}: ${(e && e.message) || e}`); fail++; return {}; } };
const notesMod = await load('../tauri/sidecar/memory-notes.mjs');
const archiveMod = await load('../tauri/sidecar/memory-archive.mjs');
const chatMod = await load('../tauri/sidecar/memory-chat.mjs');
const { createMemoryNotes, MIGRATION_0001 } = notesMod;
const { ARCHIVE_FILE, noteKey, createArchive } = archiveMod;
const { applyMemoryCall, newMemoryTurn } = chatMod;

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zumi-archive-check-'));
let n = 0;
const T0 = Date.parse('2026-10-01T12:00:00');
const DAY = 86400000;
const fresh = (o = {}) => {
  const dataDir = path.join(tmpRoot, `d${++n}`); fs.mkdirSync(dataDir);
  let t = T0;
  const clock = { now: () => t, set: (v) => { t = v; } };
  return { dataDir, clock, mem: createMemoryNotes({ dataDir, now: clock.now, ...o }) };
};
const call = (fn, ...a) => { try { return fn(...a); } catch (e) { return { ok: false, error: `threw: ${(e && e.message) || e}` }; } };
const fnOk = (obj, name) => obj && typeof obj[name] === 'function';
const liveNotes = (mem) => mem.list({ kind: 'note', limit: 200 }).items;

try {
  ok(typeof createMemoryNotes === 'function', 'the notes store loads');
  ok(crypto.createHash('sha256').update(String(MIGRATION_0001), 'utf8').digest('hex') === 'c20032c339f8991306effeb7347b95427d9fe9ac5c850d9e31de7e3b06be3a32',
    'schema untouched: MIGRATION_0001 is still the crate 0001 (sha256 c20032c3...)');
  ok(ARCHIVE_FILE === 'archive.ndjson' && typeof noteKey === 'function' && typeof createArchive === 'function', 'memory-archive.mjs exports ARCHIVE_FILE, noteKey, createArchive');

  // ---------- an archived note is invisible to every reader ----------
  {
    const { dataDir, clock, mem } = fresh();
    ok(['archive', 'unarchive', 'archived'].every((k) => fnOk(mem, k)), 'the store has archive, unarchive and archived');
    const a = mem.add('Tôi có con mèo tên Mochi màu cam').item;
    clock.set(T0 + DAY);
    const b = mem.add('My favourite durian stall is on Pasteur street').item;
    clock.set(T0 + 2 * DAY);
    mem.add('I play guitar on Fridays');
    mem.addTurn('t1', 'what about my cat?', 'You have a cat.');
    const before = mem.status().count;
    clock.set(T0 + 3 * DAY);
    const r = fnOk(mem, 'archive') ? call(mem.archive, b.id, { reason: 'merged', run: 'run-1', into: a.id }) : { ok: false };
    ok(r.ok === true && typeof r.aid === 'string' && r.aid.length > 0, 'archive(id) -> ok with an archive id', JSON.stringify(r));
    ok(!liveNotes(mem).some((x) => x.text === b.text), 'archived: the list does not show it');
    ok(mem.list({ search: 'durian Pasteur', limit: 50 }).items.length === 0, 'archived: the search does not find it');
    ok(!String(mem.recall('where is my favourite durian stall?') || '').includes('Pasteur'), 'archived: recall does not quote it');
    ok(mem.status().count === before - 1, 'archived: the count drops by one', `${before} -> ${mem.status().count}`);
    const exp = mem.exportFile();
    ok(!fs.readFileSync(exp.path, 'utf8').includes('Pasteur'), 'archived: the export does not carry it');
    mem.close();
    const dbBytes = Buffer.concat(['memory.db', 'memory.db-wal'].map((f) => path.join(dataDir, 'memory', f)).filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f)));
    ok(!dbBytes.includes(Buffer.from('Pasteur')), 'archived: the text has left memory.db and its WAL (no reader can see it by construction)');
    const archFile = path.join(dataDir, 'memory', 'archive.ndjson');
    ok(fs.existsSync(archFile) && fs.readFileSync(archFile, 'utf8').includes('Pasteur street'), 'archived: the text is in memory/archive.ndjson');
    const again = createMemoryNotes({ dataDir, now: clock.now });
    const list = fnOk(again, 'archived') ? again.archived() : { items: [] };
    const it = (list.items || [])[0] || {};
    ok(list.ok === true && list.items.length === 1 && it.text === b.text && it.createdAt === b.createdAt && it.reason === 'merged' && it.run === 'run-1' && it.into === a.id && it.archivedAt === T0 + 3 * DAY && it.id === b.id,
      'archived() lists it after a reopen: id, text, createdAt, archivedAt, reason, run, into', JSON.stringify(list));
    ok(again.correct('durian Pasteur', 'x').error === 'not_found', 'archived: the chat correction cannot reach it (not_found)');
    const turn = newMemoryTurn ? newMemoryTurn('forget my durian stall on Pasteur street') : null;
    const res = applyMemoryCall ? applyMemoryCall(again, { action: 'forget', old_text: 'durian Pasteur' }, turn) : { forgot: true };
    ok(res.forgot === false && liveNotes(again).length === 2 && list.items.length === 1, 'archived: the chat tool cannot name it, and changes nothing else');
    ok(fs.existsSync(archFile) && fs.statSync(archFile).mode & 0o200, 'the archive file is writable by its owner (mode 0600 asked; Windows reports 0666)');
    again.close();
  }

  // ---------- round trip: restore is exact; nothing is deleted ----------
  {
    const { dataDir, clock, mem } = fresh();
    const a = mem.add('Mẹ tôi sinh ngày 25-11').item;
    clock.set(T0 + 5 * DAY);
    const ar = fnOk(mem, 'archive') ? call(mem.archive, a.id, { reason: 'duplicate', run: 'run-2' }) : { ok: false };
    clock.set(T0 + 9 * DAY);
    const back = fnOk(mem, 'unarchive') ? call(mem.unarchive, ar.aid) : { ok: false };
    const live = liveNotes(mem);
    ok(back.ok === true && live.length === 1 && live[0].text === a.text && live[0].createdAt === a.createdAt, 'round trip: the restored note has its exact text and created time', JSON.stringify(back));
    ok(fnOk(mem, 'archived') && mem.archived().items.length === 0, 'round trip: the restored note leaves the archived list');
    const again = fnOk(mem, 'unarchive') ? call(mem.unarchive, ar.aid) : { ok: true };
    ok(again.ok === false && again.error === 'already_restored' && liveNotes(mem).length === 1, 'round trip: a second restore answers already_restored and adds no copy', JSON.stringify(again));
    ok(fnOk(mem, 'unarchive') && call(mem.unarchive, 'nope').error === 'not_found', 'restore of an unknown archive id: not_found');
    const archText = fs.existsSync(path.join(dataDir, 'memory', 'archive.ndjson')) ? fs.readFileSync(path.join(dataDir, 'memory', 'archive.ndjson'), 'utf8') : '';
    ok(archText.includes('Mẹ tôi sinh ngày 25-11'), 'nothing is deleted: the archive keeps the text after the restore');
    const kept = fnOk(mem, 'archived') ? mem.archived().kept : null;
    ok(Array.isArray(kept) && typeof noteKey === 'function' && kept.includes(noteKey(a.text)), 'a restored note is remembered as kept (the tidy-up must not archive it again)', JSON.stringify(kept));
    ok(typeof noteKey === 'function' && noteKey('I like  Jazz') === noteKey('i like jazz') && noteKey('a') !== noteKey('b'), 'noteKey: equal for folded-equal text, different otherwise');
    const j = mem.handlers['memory.journal']({ limit: 10 }).items;
    ok(j.some((row) => row.kind === 'archived' && row.via === 'tidy' && row.run === 'run-2'), 'journal: the archive is a row via tidy with its run', JSON.stringify(j.map((x) => [x.kind, x.via, x.run])));
    ok(fnOk(mem, 'archive') && call(mem.archive, 424242, { reason: 'merged', run: 'r' }).error === 'not_found', 'archive of an unknown note: not_found');
    const t = mem.addTurn('turn-x', 'hello there', 'hi');
    ok(fnOk(mem, 'archive') && call(mem.archive, t.id, { reason: 'merged', run: 'r' }).error === 'not_found', 'a chat turn cannot be archived (notes only)');
    const c = mem.add('x note').item;
    ok(fnOk(mem, 'archive') && call(mem.archive, c.id, { reason: 'deleted', run: 'r' }).error === 'bad_reason', 'archive reason is duplicate | merged | superseded only');
    mem.close();
  }

  // ---------- a journal undo of a tidy archive puts the note back ----------
  {
    const { mem } = fresh();
    const a = mem.add('I sold the Honda Civic').item;
    if (fnOk(mem, 'archive')) call(mem.archive, a.id, { reason: 'superseded', run: 'run-3' });
    const row = mem.handlers['memory.journal']({ limit: 5 }).items.find((x) => x.kind === 'archived');
    const u = row ? mem.handlers['memory.undo'](row.id) : { ok: false };
    const live = liveNotes(mem);
    ok(u.ok === true && live.length === 1 && live[0].text === a.text && live[0].createdAt === a.createdAt && fnOk(mem, 'archived') && mem.archived().items.length === 0,
      'journal undo of an archived row restores the exact note and empties the archived list', JSON.stringify(u));
    mem.close();
  }

  // ---------- crash safety ----------
  {
    // 1. The note removal fails after the archive row is written (a crash at that point): after a reopen exactly one copy, live.
    const { DatabaseSync } = require('node:sqlite');
    let armed = false;
    class Crashy extends DatabaseSync {
      prepare(sql) { if (armed && /^DELETE FROM memory_item/.test(sql)) throw new Error('simulated crash before the note removal'); return super.prepare(sql); }
    }
    const { dataDir, mem } = fresh({ loadSqlite: () => ({ DatabaseSync: Crashy }) });
    const a = mem.add('Tôi làm việc ở Đà Nẵng').item;
    armed = true;
    if (fnOk(mem, 'archive')) call(mem.archive, a.id, { reason: 'merged', run: 'run-c' });
    armed = false;
    mem.close();
    const again = createMemoryNotes({ dataDir });
    const live = liveNotes(again).filter((x) => x.text === a.text);
    const arch = fnOk(again, 'archived') ? again.archived().items.filter((x) => x.text === a.text) : [{}, {}];
    ok(live.length + arch.length === 1 && live.length === 1, 'crash after the archive write, before the removal: exactly one copy after reopen (live)', `live=${live.length} archived=${arch.length}`);
    again.close();
  }
  {
    // 1b. The archive write itself fails (disk full, a locked file: here the file is read-only after a first archive): the note must stay live.
    const { dataDir, mem } = fresh();
    const first = mem.add('Tôi thích phở bò').item;
    const a = mem.add('Tôi bị dị ứng tôm').item;
    const archFile = path.join(dataDir, 'memory', 'archive.ndjson');
    const r0 = fnOk(mem, 'archive') ? call(mem.archive, first.id, { reason: 'merged', run: 'run-e' }) : { ok: false };
    if (fs.existsSync(archFile)) fs.chmodSync(archFile, 0o444);
    const r = fnOk(mem, 'archive') ? call(mem.archive, a.id, { reason: 'merged', run: 'run-e' }) : { ok: true };
    ok(r0.ok === true && r.ok === false && liveNotes(mem).some((x) => x.text === a.text), 'the archive write fails: the note stays in memory.db (written first, removed after)', JSON.stringify(r));
    if (fs.existsSync(archFile)) fs.chmodSync(archFile, 0o666);
    mem.close();
  }
  {
    // 2. A restore whose note insert landed but whose "restored" row did not (a crash between the two): exactly one copy, live.
    const { dataDir, clock, mem } = fresh();
    const a = mem.add('我在上海工作').item;
    clock.set(T0 + DAY);
    const ar = fnOk(mem, 'archive') ? call(mem.archive, a.id, { reason: 'merged', run: 'run-d' }) : {};
    mem.close();
    const { DatabaseSync } = require('node:sqlite');
    const raw = new DatabaseSync(path.join(dataDir, 'memory', 'memory.db'));
    raw.prepare("INSERT INTO memory_item (agent_id, kind, turn_id, text, reply, text_norm, created_at) VALUES ('zumi', 'note', NULL, ?, NULL, ?, ?)").run(a.text, notesMod.fold(a.text), a.createdAt);
    raw.close();
    const again = createMemoryNotes({ dataDir });
    const live = liveNotes(again).filter((x) => x.text === a.text);
    const arch = fnOk(again, 'archived') ? again.archived().items : [{}];
    ok(ar.ok === true && live.length === 1 && arch.length === 0, 'crash inside a restore (note back, row not marked): exactly one copy after reopen', `live=${live.length} archived=${arch.length}`);
    again.close();
  }

  // ---------- L2 follow-up (GATE-OPUS-L3 ruling 4): a restored note that is then deleted leaves no text in archive.ndjson ----------
  // Only the rows of the archive entries the deleted note came back from (its id lineage, the M2 rule: a restore into an id counts only while
  // that id was this note's) go; every other entry, and a note still set aside, stays. The rewrite is a temp file and a rename.
  {
    const archFile = (dataDir) => path.join(dataDir, 'memory', ARCHIVE_FILE);
    const archText = (dataDir) => { try { return fs.readFileSync(archFile(dataDir), 'utf8'); } catch { return ''; } };
    const SECRET = 'My locker code is 4417';
    // 1. archived, restored (a new id), deleted
    {
      const { dataDir, clock, mem } = fresh();
      clock.set(T0 + DAY); const a = mem.add(SECRET).item.id;
      clock.set(T0 + 2 * DAY); const other = mem.add('I play chess on Fridays').item.id;
      clock.set(T0 + 3 * DAY); mem.add('Keep this one set aside');
      clock.set(T0 + 40 * DAY);
      mem.archive(a, { reason: 'superseded', run: 'tidy-1', into: other });
      const aside = mem.add('Set aside for good').item.id; mem.archive(aside, { reason: 'duplicate', run: 'tidy-1', into: other });
      const back = mem.unarchive(mem.archived().items.find((x) => x.text === SECRET).aid);
      ok(back.ok && archText(dataDir).includes(SECRET), 'positive control: archive.ndjson holds the restored note\'s text before the delete');
      const before = archText(dataDir).split('\n').filter(Boolean).filter((l) => !l.includes(SECRET) && !l.includes(JSON.parse(archText(dataDir).split('\n').find((x) => x.includes(SECRET))).aid));
      clock.set(T0 + 41 * DAY);
      mem.handlers['memory.delete'](back.item.id);
      ok(!archText(dataDir).includes(SECRET), 'deleting a restored note removes its text from archive.ndjson', archText(dataDir).slice(0, 200));
      const after = archText(dataDir).split('\n').filter(Boolean);
      ok(JSON.stringify(after) === JSON.stringify(before), 'every other archive line is kept byte for byte', JSON.stringify({ before: before.length, after: after.length }));
      ok(mem.archived().items.some((x) => x.text === 'Set aside for good'), 'a note still set aside stays restorable');
      ok(!fs.existsSync(`${archFile(dataDir)}.tmp`), 'the rewrite leaves no temp file');
      mem.close();
    }
    // 2. two restores deep (SQLite reuses the freed id), then deleted
    {
      const { dataDir, clock, mem } = fresh();
      clock.set(T0 + DAY); mem.add('I like tea');
      clock.set(T0 + 2 * DAY); const a = mem.add(SECRET).item.id;
      clock.set(T0 + 40 * DAY);
      mem.archive(a, { reason: 'merged', run: 'tidy-1', into: null });
      const r1 = mem.unarchive(mem.archived().items[0].aid);
      clock.set(T0 + 41 * DAY);
      mem.archive(r1.item.id, { reason: 'merged', run: 'tidy-2', into: null });
      const r2 = mem.unarchive(mem.archived().items[0].aid);
      mem.handlers['memory.delete'](r2.item.id);
      ok(!archText(dataDir).includes(SECRET), 'two restores deep: the delete removes every archive entry of the note', archText(dataDir).slice(0, 200));
      mem.close();
    }
    // 3. M2: the freed id goes to a new note at once; deleting THAT note keeps the set-aside note it is not
    {
      const { dataDir, clock, mem } = fresh();
      clock.set(T0 + DAY); mem.add('I like tea');
      clock.set(T0 + 2 * DAY); const x = mem.add(SECRET).item.id;
      clock.set(T0 + 40 * DAY);
      mem.archive(x, { reason: 'superseded', run: 'tidy-1', into: null });
      clock.set(T0 + 40 * DAY + 1000);
      const y = mem.add('I live in Hanoi').item.id;
      ok(y === x, 'setup: SQLite gave the set-aside note\'s id to a new note', JSON.stringify({ x, y }));
      mem.handlers['memory.delete'](y);
      ok(archText(dataDir).includes(SECRET) && mem.archived().items.some((i) => i.text === SECRET), 'deleting the note that reused the id keeps the set-aside note and its archive entry');
      // and a restore of the set-aside note (a new id), then deleting the reuser of a LATER freed id, keeps it too
      const back = mem.unarchive(mem.archived().items[0].aid);
      clock.set(T0 + 42 * DAY);
      ok(back.ok && archText(dataDir).includes(SECRET), 'positive control: restored, its archive entry is there');
      mem.handlers['memory.delete'](back.item.id);
      ok(!archText(dataDir).includes(SECRET), 'then deleting the restored note itself removes it');
      mem.close();
    }
    // 4. forget-all still removes the whole file
    {
      const { dataDir, clock, mem } = fresh();
      clock.set(T0 + DAY); const a = mem.add(SECRET).item.id;
      mem.archive(a, { reason: 'duplicate', run: 'tidy-1', into: null });
      mem.deleteAll();
      ok(!fs.existsSync(archFile(dataDir)), 'deleteAll still removes archive.ndjson');
      mem.close();
    }
    // 5. gate M1 (GATE-OPUS-L2F): forget-all also removes a leftover archive.ndjson.tmp (a crash or a failed rename between write and rename)
    {
      const { dataDir, clock, mem } = fresh();
      clock.set(T0 + DAY); const a = mem.add(SECRET).item.id;
      mem.archive(a, { reason: 'duplicate', run: 'tidy-1', into: null });
      fs.writeFileSync(`${archFile(dataDir)}.tmp`, `${JSON.stringify({ type: 'archived', aid: 'x', id: 9, text: SECRET })}\n`);
      mem.deleteAll();
      ok(!fs.existsSync(`${archFile(dataDir)}.tmp`) && !fs.existsSync(archFile(dataDir)), 'gate M1: deleteAll removes a leftover archive.ndjson.tmp too');
      mem.close();
    }
    // 6. gate S1: a purge that cannot write fails BEFORE the note is deleted: the delete reports the error and nothing changed; once it can
    // write, the same delete works and purges
    {
      const { dataDir, clock, mem } = fresh();
      clock.set(T0 + DAY); const a = mem.add(SECRET).item.id;
      clock.set(T0 + 2 * DAY); mem.add('I like tea');
      clock.set(T0 + 40 * DAY);
      mem.archive(a, { reason: 'superseded', run: 'tidy-1', into: null });
      const back = mem.unarchive(mem.archived().items[0].aid);
      const archBefore = archText(dataDir);
      fs.mkdirSync(`${archFile(dataDir)}.tmp`); // the temp path cannot be opened for writing (EISDIR)
      const r = call(mem.handlers['memory.delete'], back.item.id);
      ok(r && r.ok === false && liveNotes(mem).some((x) => x.text === SECRET) && archText(dataDir) === archBefore, 'gate S1: a purge that cannot write fails the delete explicitly; the note and the archive are unchanged', JSON.stringify(r));
      fs.rmdirSync(`${archFile(dataDir)}.tmp`);
      const r2 = call(mem.handlers['memory.delete'], back.item.id);
      ok(r2 && r2.ok === true && r2.deleted === 1 && !archText(dataDir).includes(SECRET), 'gate S1: once the archive can be written, the same delete works and purges', JSON.stringify(r2));
      mem.close();
    }
  }

  // ---------- every file the store writes is in the data schema ----------
  {
    const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'migration', 'data-schema.json'), 'utf8'));
    const matchers = (schema.userDataFiles || []).map((e) => new RegExp(e.match));
    const written = [];
    (function walk(dir, rel) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) walk(path.join(dir, e.name), r); else written.push(r);
      }
    })(tmpRoot, '');
    const files = [...new Set(written.map((f) => f.split('/').slice(1).join('/')))]; // drop the per-case d<N> folder
    const missing = files.filter((f) => !matchers.some((m) => m.test(f)));
    ok(files.includes('memory/archive.ndjson') && missing.length === 0, 'data-schema.json lists every file the memory store wrote (archive.ndjson included)', `missing: ${missing.join(', ')}`);
  }
} catch (e) {
  fail++; console.log(`FAIL unexpected: ${(e && e.stack) || e}`);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
