import { DEFAULT_SETTINGS, type Settings } from '../shared/contracts';
import { execute, query } from './sql';

const KEYS = ['riskBufferDays', 'openChildRatio', 'lookaheadDays'] as const satisfies readonly (keyof Settings)[];

/** Parse stored key/value rows over the defaults. Unknown keys and bad numbers are ignored. */
export function settingsFromRows(rows: ReadonlyArray<{ key: string; value: string }>): Settings {
  const settings: Settings = { ...DEFAULT_SETTINGS };
  for (const { key, value } of rows) {
    if (!(KEYS as readonly string[]).includes(key)) continue;
    const n = Number(value);
    if (Number.isFinite(n)) settings[key as keyof Settings] = n;
  }
  return settings;
}

export async function getSettings(): Promise<Settings> {
  const rows = await query<{ key: string; value: string }>('SELECT `key`, value FROM settings');
  return settingsFromRows(rows);
}

export async function saveSettings(s: Settings): Promise<Settings> {
  for (const key of KEYS) {
    await execute(
      'INSERT INTO settings (`key`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = ?',
      key,
      String(s[key]),
      String(s[key]),
    );
  }
  return getSettings();
}

export async function deleteAllSettings(): Promise<number> {
  return execute('DELETE FROM settings');
}
