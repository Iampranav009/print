// Isolated PostgreSQL regression check; never connects to production database.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PGlite } = require("../.agent-build/test-runtime/node_modules/@electric-sql/pglite");

const db = new PGlite();
await db.exec(`
  create table public.shops (id uuid primary key default gen_random_uuid(), name text not null);
  insert into public.shops (id, name) values ('11111111-1111-1111-1111-111111111111', 'Existing');
`);

const sql = fs.readFileSync("supabase/migrations/20261205000000_vendor_subscriptions.sql", "utf8");
await db.exec(sql);
await db.exec(sql); // idempotent: second run must not fail

const existing = (await db.query(`select * from public.shops`)).rows[0];
assert.equal(existing.plan, "none");
for (const c of ["trial_started_at", "trial_ends_at", "plan_period_start", "plan_period_end"]) {
  assert.equal(existing[c], null, c);
}

await assert.rejects(db.query(`update public.shops set plan = 'gold'`), /shops_plan_check|check/i);
await db.query(`update public.shops set plan = 'plus'`);

const shopId = existing.id;
await assert.rejects(
  db.query(`insert into public.subscription_orders (shop_id, plan, amount_paise) values ($1, 'none', 100)`, [shopId]),
  /check/i
);
await db.query(
  `insert into public.subscription_orders (shop_id, plan, amount_paise, cf_order_id) values ($1, 'pro', 59900, 'sub_x')`,
  [shopId]
);
const order = (await db.query(`select * from public.subscription_orders`)).rows[0];
assert.equal(order.status, "pending");
assert.equal(order.period_days, 30);
assert.equal(order.paid_at, null);
await assert.rejects(
  db.query(`insert into public.subscription_orders (shop_id, plan, amount_paise, cf_order_id) values ($1, 'pro', 59900, 'sub_x')`, [shopId]),
  /unique|duplicate/i
);
await assert.rejects(
  db.query(`update public.subscription_orders set status = 'weird'`),
  /check/i
);

await db.query(`insert into public.subscription_events (shop_id, kind) values ($1, 'trial_started')`, [shopId]);
assert.deepEqual((await db.query(`select details from public.subscription_events`)).rows[0].details, {});

const rls = (
  await db.query(
    `select relname, relrowsecurity from pg_class where relname in ('subscription_orders','subscription_events')`
  )
).rows;
assert.equal(rls.length, 2);
assert.ok(rls.every((r) => r.relrowsecurity === true));
const policies = (await db.query(`select count(*)::int as n from pg_policies where tablename like 'subscription_%'`)).rows[0].n;
assert.equal(policies, 0);

console.log("vendor subscriptions migration: ok");
