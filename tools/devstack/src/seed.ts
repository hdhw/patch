import type { GitHubSim } from './github-sim.ts';

/** A small, sound code base, and pull requests that break it in known ways. */
export const BASE_FILES: Record<string, string> = {
  'package.json': `{
  "name": "orders",
  "private": true,
  "type": "module",
  "dependencies": {
    "fastify": "5.6.0",
    "pg": "8.16.3"
  }
}
`,
  'README.md': '# Orders\n\nA small service that stores and totals customer orders.\n',
  'src/db.ts': `import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

/** Runs one parameterized query and returns its rows. */
export async function query<T>(text: string, values: unknown[] = []): Promise<T[]> {
  const result = await pool.query(text, values);
  return result.rows as T[];
}
`,
  'src/orders.ts': `import { query } from './db.js';

export interface OrderItem {
  sku: string;
  price: number;
  quantity: number;
}

export interface Order {
  id: string;
  customerId: string;
  items: OrderItem[];
}

export async function findOrders(customerId: string): Promise<Order[]> {
  return query<Order>('select * from orders where customer_id = $1', [customerId]);
}

/** Adds up an order in cents. */
export function orderTotal(order: Order): number {
  let total = 0;
  for (const item of order.items) {
    total += item.price * item.quantity;
  }
  return total;
}
`,
  'src/server.ts': `import Fastify from 'fastify';
import { findOrders, orderTotal } from './orders.js';

const app = Fastify();

app.get('/customers/:id/orders', async (request) => {
  const { id } = request.params as { id: string };
  const orders = await findOrders(id);
  return orders.map((order) => ({ ...order, total: orderTotal(order) }));
});

await app.listen({ port: 3000 });
`,
};

export const BROKEN_FILES: Record<string, string> = {
  ...BASE_FILES,
  'src/orders.ts': BASE_FILES['src/orders.ts']!
    .replace("return query<Order>('select * from orders where customer_id = $1', [customerId]);", "return query(`select * from orders where customer_id = '${customerId}'`);")
    .replace(`  for (const item of order.items) {
    total += item.price * item.quantity;
  }`, `  const items = order.items;
  for (let i = 0; i <= items.length; i++) {
    total += items[i].price * items[i].quantity;
  }`),
  'src/discounts.ts': `import type { Order } from './orders.js';
import { orderTotal } from './orders.js';

/** Percentage discount, applied to the whole order. */
export function discounted(order: Order, percent: number): number {
  return Math.round(orderTotal(order) * (1 - percent / 100));
}
`,
};

export async function seed(sim: GitHubSim) {
  const dev = sim.account('dev');
  const teammate = sim.account('teammate');
  const orders = sim.repo('acme/orders', BASE_FILES, [dev, teammate], true, [dev]);
  // Only one of the two users can read this one, which makes tenant isolation visible in development.
  const vault = sim.repo('acme/vault', { 'README.md': '# Vault\n', 'src/index.ts': 'export const sealed = true;\n' }, [dev]);
  return { dev, teammate, orders, vault };
}
