import type { Customer } from '../shared/contracts';
import { type CustomerRow, rowToCustomer, toDbDateTime } from './mappers';
import { execute, query } from './sql';

const COLUMNS =
  'id, name, arr_usd, owner_label, owner_account_id, confluence_page_id, confluence_page_url, created_at';

export async function listCustomers(): Promise<Customer[]> {
  const rows = await query<CustomerRow>(`SELECT ${COLUMNS} FROM customers ORDER BY name`);
  return rows.map(rowToCustomer);
}

export async function getCustomer(id: string): Promise<Customer | null> {
  const rows = await query<CustomerRow>(`SELECT ${COLUMNS} FROM customers WHERE id = ?`, id);
  return rows[0] ? rowToCustomer(rows[0]) : null;
}

export async function insertCustomer(c: Customer): Promise<void> {
  await execute(
    `INSERT INTO customers (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    c.id,
    c.name,
    c.arrUsd,
    c.ownerLabel,
    c.ownerAccountId,
    c.confluencePageId,
    c.confluencePageUrl,
    toDbDateTime(c.createdAt),
  );
}

export async function updateCustomer(c: Customer): Promise<void> {
  await execute(
    `UPDATE customers
        SET name = ?, arr_usd = ?, owner_label = ?, owner_account_id = ?,
            confluence_page_id = ?, confluence_page_url = ?
      WHERE id = ?`,
    c.name,
    c.arrUsd,
    c.ownerLabel,
    c.ownerAccountId,
    c.confluencePageId,
    c.confluencePageUrl,
    c.id,
  );
}

export async function deleteAllCustomers(): Promise<number> {
  return execute('DELETE FROM customers');
}

/** Case-insensitive exact name match (names are short; data volumes are small). */
export async function findCustomerByName(name: string): Promise<Customer | null> {
  const rows = await query<CustomerRow>(
    `SELECT ${COLUMNS} FROM customers WHERE LOWER(name) = LOWER(?) ORDER BY created_at LIMIT 1`,
    name.trim(),
  );
  return rows[0] ? rowToCustomer(rows[0]) : null;
}
