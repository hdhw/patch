import type { Category, Effort, Severity } from '@patch/core/shared';
import { parsePatch } from '../../lib/diff.ts';

export const FILES = [
  { path: 'src/orders.ts', lines: parsePatch(`@@ -1,6 +1,15 @@
 import { findCustomer } from './customers';
 import type { Order } from './types';
 
 export function orderTotal(order: Order) {
-  return order.items.reduce((sum, i) => sum + i.price, 0);
+  let total = 0;
+  for (let i = 0; i <= order.items.length; i++) {
+    total += order.items[i].price * order.items[i].quantity;
+  }
+  return total;
+}
+
+export async function priceOrder(order: Order) {
+  const customer = await findCustomer(order.customerId);
+  return orderTotal(order) * (1 - customer.discount);
 }`)[0]!.lines },
  { path: 'src/routes/checkout.ts', lines: parsePatch(`@@ -21,4 +21,4 @@
 router.post('/checkout', async (req, res) => {
-  const total = orderTotal(req.body);
+  const total = await priceOrder(req.body);
   const id = await insertOrder(req.body, total);
   res.json({ id, total });`)[0]!.lines },
];
export interface DemoFinding { id: string; from: Effort; path: string; line: number; severity: Severity; category: Category; title: string; body: string; read?: string; fix?: string[] }
/** Written by hand to show what each level can and cannot see. The page says so. */
export const FINDINGS: DemoFinding[] = [
  { id: 'loop', from: 'instant', path: 'src/orders.ts', line: 6, severity: 'high', category: 'bug', title: 'The loop reads one item past the end', body: 'When i equals order.items.length, order.items[i] is undefined and reading price throws. Every order fails.', fix: ['  for (let i = 0; i < order.items.length; i++) {'] },
  { id: 'null', from: 'standard', path: 'src/orders.ts', line: 13, severity: 'medium', category: 'error-handling', title: 'findCustomer can return null', body: 'It returns null for a deleted customer, and the next line reads customer.discount without a check.', read: 'src/customers.ts', fix: ['  const customer = await findCustomer(order.customerId);', "  if (!customer) throw new Error('Unknown customer');"] },
  { id: 'percent', from: 'deep', path: 'src/orders.ts', line: 14, severity: 'high', category: 'bug', title: 'Discount is a percentage, not a fraction', body: 'The admin form stores 0 to 100. A 20% discount multiplies the total by -19, so the order total is negative.', read: 'src/admin/discounts.ts', fix: ['  return orderTotal(order) * (1 - customer.discount / 100);'] },
  { id: 'retry', from: 'max', path: 'src/routes/checkout.ts', line: 23, severity: 'medium', category: 'concurrency', title: 'A retried checkout inserts the order twice', body: 'The request now waits for a customer lookup first, and the web client retries after a timeout. Nothing ties the second request to the first, so both insert. This needs an idempotency key, which is a design choice, so there is no one-line fix.', read: 'src/client/api.ts' },
];
