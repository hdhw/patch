import { expect, it } from 'vitest';
import { FILES, FINDINGS } from '../src/components/site/demo-data.ts';

it('puts each example finding on the line it talks about', () => {
  const code = Object.fromEntries(FINDINGS.map((f) => [f.id, FILES.find((x) => x.path === f.path)!.lines.find((l) => l.new === f.line)!.text.trim()]));
  expect(code).toEqual({
    loop: 'for (let i = 0; i <= order.items.length; i++) {', null: 'const customer = await findCustomer(order.customerId);',
    percent: 'return orderTotal(order) * (1 - customer.discount);', retry: 'const id = await insertOrder(req.body, total);',
  });
});
