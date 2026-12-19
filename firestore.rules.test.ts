import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rulesContent = fs.readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8');

test('Firestore rules include global default-deny catch-all', () => {
  assert.match(rulesContent, /match \/{document=\*\*\} \{\s*allow read, write: if false;/);
});

test('Firestore rules enforce email_verified == true and bootstrapped admin allowlist', () => {
  assert.match(rulesContent, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesContent, /taskeenf978@gmail\.com/);
});

test('Firestore rules enforce path variable hardening and schema validators on all collections', () => {
  const collections = [
    'users', 'categories', 'products', 'sales', 'sale_items',
    'customers', 'customer_payments', 'suppliers', 'purchases',
    'purchase_items', 'stock_movements', 'returns', 'expenses',
    'settings', 'audit_logs', 'lending_items', 'lending_transactions',
    'delivery_orders'
  ];
  for (const col of collections) {
    assert.match(rulesContent, new RegExp(`match /${col}/\\{`), `Missing match block for ${col}`);
  }
  assert.match(rulesContent, /function isValidId\(id\)/);
  assert.match(rulesContent, /function isValidProduct\(data\)/);
  assert.match(rulesContent, /function isValidSale\(data\)/);
  assert.match(rulesContent, /function isValidLendingTransaction\(data\)/);
  assert.match(rulesContent, /function isValidDeliveryOrder\(data\)/);
});

test('Financial, delivery order, and lending history collections forbid delete', () => {
  const immutableDeleteBlocks = [
    'sales', 'sale_items', 'customers', 'customer_payments',
    'purchases', 'purchase_items', 'stock_movements', 'returns',
    'expenses', 'audit_logs', 'lending_transactions', 'delivery_orders'
  ];
  for (const col of immutableDeleteBlocks) {
    const section = rulesContent.split(`match /${col}/{`)[1]?.split('\n    }')[0] ?? '';
    assert.match(section, /allow delete: if false;/, `${col} must forbid delete`);
  }
});
