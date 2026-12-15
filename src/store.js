import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validate } from '../vote-rules.mjs';

export const digest = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const read = (file, fallback) => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback;
const initial = {
  enabled: false, groups: [], keywords: 'Partido', mode: 'first', answer: '', delayMs: 2500
};

export class Store {
  constructor(dir) {
    this.db = new DatabaseSync(dir ? join(dir, 'auto-vote.sqlite') : ':memory:');
    this.db.exec(`
      PRAGMA synchronous=FULL;
      PRAGMA busy_timeout=1000;
      PRAGMA cache_size=-1024;
      CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, config TEXT, selected TEXT);
      CREATE TABLE IF NOT EXISTS claims (key TEXT PRIMARY KEY, at INTEGER);
      CREATE TABLE IF NOT EXISTS activity (
        seq INTEGER PRIMARY KEY, ref TEXT UNIQUE, outgoing TEXT UNIQUE, record TEXT NOT NULL
      );
      CREATE TRIGGER IF NOT EXISTS trim_log AFTER INSERT ON activity BEGIN
        DELETE FROM activity WHERE seq <= NEW.seq - 500;
      END;
    `);
    if (!this.db.prepare('SELECT 1 FROM settings').get()) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const old = dir && read(join(dir, 'config.json'), null);
        const ids = dir ? read(join(dir, 'voted-polls.json'), []) : [];
        if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) throw new Error('Historial no válido.');
        const config = { ...initial };
        if (old) {
          config.groups = old.groupId ? [old.groupId] : [];
          config.keywords = old.keyword?.split(',').map(s => s.trim()).filter(Boolean).join(', ') || initial.keywords;
        }
        this.save(validate(config), []);
        for (const id of ids) this.claim(digest('legacy', id));
        if (old) this.add({ tipo: 'info', text: 'Configuración importada. Revisa los grupos antes de activar.' });
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        this.db.close();
        throw error;
      }
    }
    const row = this.db.prepare('SELECT * FROM settings WHERE id=1').get();
    this.config = validate(JSON.parse(row.config));
    this.selected = JSON.parse(row.selected);
    for (const { ref, record } of this.db.prepare('SELECT ref, record FROM activity WHERE ref IS NOT NULL').all()) {
      if (JSON.parse(record).tipo === 'pending') {
        this.update(ref, { tipo: 'unknown', detail: 'Reinicio durante la operación. Sin reenvío.' });
      }
    }
    this.prune();
  }

  prune() {
    // Solo se admiten encuestas de hasta un minuto. La reserva dura treinta días.
    this.db.prepare('DELETE FROM claims WHERE at < ?').run(Date.now() - 30 * 86400_000);
  }

  save(config, selected) {
    this.db.prepare('INSERT OR REPLACE INTO settings VALUES (1, ?, ?)').run(
      JSON.stringify(config), JSON.stringify(selected));
    this.config = config;
    this.selected = selected;
  }

  claim(key) {
    return this.db.prepare('INSERT OR IGNORE INTO claims VALUES (?, ?)').run(key, Date.now()).changes === 1;
  }

  reserve({ chat, id }) {
    if (this.db.prepare('SELECT 1 FROM claims WHERE key=?').get(digest('legacy', id))) return null;
    const ref = digest(chat, id);
    return this.claim(ref) ? ref : null;
  }

  add(data, ref = null, outgoing = null) {
    this.db.prepare('INSERT INTO activity (ref, outgoing, record) VALUES (?, ?, ?)')
      .run(ref, outgoing, JSON.stringify({ at: Date.now(), ...data }));
  }

  update(ref, patch, outgoing = null) {
    this.db.prepare('UPDATE activity SET record=json_patch(record,?), outgoing=coalesce(?,outgoing) WHERE ref=?')
      .run(JSON.stringify(patch), outgoing, ref);
  }

  find(outgoing) {
    const row = this.db.prepare('SELECT ref, record FROM activity WHERE outgoing=?').get(outgoing);
    return row && { ref: row.ref, ...JSON.parse(row.record) };
  }

  report() {
    const rows = this.db.prepare('SELECT record FROM activity ORDER BY seq DESC').all().map(row => JSON.parse(row.record));
    const sent = rows.filter(r => r.sendMs != null);
    const stats = {
      sent: sent.length,
      delivered: sent.filter(r => r.deliveryMs != null || r.readMs != null).length,
      errors: rows.filter(r => r.tipo === 'error').length,
      unknown: rows.filter(r => r.tipo === 'unknown').length,
      avgSendMs: sent.length ? Math.round(sent.reduce((sum, r) => sum + r.sendMs, 0) / sent.length) : null
    };
    return { stats, activity: rows.slice(0, 100).map(({ started, ...data }) => data) };
  }

  close() { this.db.close(); }
}
