/**
 * Teamwork Graph persisted query keys, stored in the key/value `settings` table under
 * `twg:*` keys. Set them on the admin page after registering the queries in the TWG Query Builder.
 */
import type { IntegrationSettings } from '../shared/contracts';
import { execute, query } from './sql';

const KEYS: Record<keyof IntegrationSettings, string> = {
  twgLinkedPagesQueryKey: 'twg:linkedPagesQueryKey',
  twgOwningTeamQueryKey: 'twg:owningTeamQueryKey',
};

export async function getIntegrationSettings(): Promise<IntegrationSettings> {
  const rows = await query<{ key: string; value: string }>(
    'SELECT `key`, value FROM settings WHERE `key` LIKE ?',
    'twg:%',
  );
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  return {
    twgLinkedPagesQueryKey: byKey.get(KEYS.twgLinkedPagesQueryKey) || null,
    twgOwningTeamQueryKey: byKey.get(KEYS.twgOwningTeamQueryKey) || null,
  };
}

export async function saveIntegrationSettings(s: IntegrationSettings): Promise<IntegrationSettings> {
  for (const field of Object.keys(KEYS) as (keyof IntegrationSettings)[]) {
    const value = s[field];
    if (value) {
      await execute(
        'INSERT INTO settings (`key`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = ?',
        KEYS[field],
        value,
        value,
      );
    } else {
      await execute('DELETE FROM settings WHERE `key` = ?', KEYS[field]);
    }
  }
  return getIntegrationSettings();
}
