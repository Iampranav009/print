// Isolated PostgreSQL regression check; never connects to production database.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PGlite } = require("../.agent-build/test-runtime/node_modules/@electric-sql/pglite");

const db = new PGlite();

await db.exec(`
  create table public.shops (
    id uuid primary key,
    name text not null,
    virtual_mode boolean not null default false,
    commission_rate numeric not null default 0.10
  );
  create table public.vendor_bank_details (
    shop_id uuid primary key,
    verified boolean not null default false
  );
  create table public.print_jobs (
    id uuid primary key,
    shop_id uuid not null references public.shops(id),
    price_paise integer not null,
    status text not null,
    payment_method text not null default 'online',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create table public.payout_requests (
    id uuid primary key default gen_random_uuid(),
    shop_id uuid not null references public.shops(id),
    requested_by uuid not null,
    amount_paise bigint not null,
    platform_fee_paise bigint not null,
    net_payout_paise bigint not null,
    status text not null default 'pending',
    note text,
    created_at timestamptz not null default now()
  );
`);

const virtualShopId = "11111111-1111-1111-1111-111111111111";
const realShopId = "22222222-2222-2222-2222-222222222222";
const userId = "33333333-3333-3333-3333-333333333333";

await db.exec(`
  insert into public.shops (id, name, virtual_mode) values
    ('${virtualShopId}', 'Virtual Shop', true),
    ('${realShopId}', 'Real Shop', false);
  insert into public.vendor_bank_details (shop_id, verified) values
    ('${virtualShopId}', true),
    ('${realShopId}', true);
  insert into public.print_jobs (id, shop_id, price_paise, status, payment_method) values
    ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '${virtualShopId}', 5000, 'printed', 'online'),
    ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '${realShopId}', 10000, 'printed', 'online');
`);

// Apply base payout RPC then SEC-10 payout guard + spooler_job_id + commission_rate migrations in order
await db.exec(fs.readFileSync("supabase/migrations/20261202000001_payout_request_rpc.sql", "utf8"));
await db.exec(fs.readFileSync("supabase/migrations/20261203000000_virtual_mode_payout_guard.sql", "utf8"));
await db.exec(fs.readFileSync("supabase/migrations/20261203000001_spooler_job_id.sql", "utf8"));
await db.exec(fs.readFileSync("supabase/migrations/20261204000000_payout_commission_rate.sql", "utf8"));

// 0. Existing shop commission_rate was reset to 0 and default is 0
const shopRates = (
  await db.query(`select id, commission_rate from public.shops order by name asc`)
).rows;
assert.equal(Number(shopRates[0].commission_rate), 0);
assert.equal(Number(shopRates[1].commission_rate), 0);

const defaultRateShopId = "44444444-4444-4444-4444-444444444444";
await db.query(`insert into public.shops (id, name) values ($1, 'Default Rate Shop')`, [
  defaultRateShopId,
]);
const defaultRow = (
  await db.query(`select commission_rate from public.shops where id = $1`, [defaultRateShopId])
).rows[0];
assert.equal(Number(defaultRow.commission_rate), 0);

// 1. Existing jobs from virtual_mode shops are backfilled with is_virtual = true
const jobsAfter = (
  await db.query(`select id, is_virtual, spooler_job_id from public.print_jobs order by price_paise asc`)
).rows;
assert.equal(jobsAfter[0].is_virtual, true);
assert.equal(jobsAfter[0].spooler_job_id, null);
assert.equal(jobsAfter[1].is_virtual, false);

// 2. spooler_job_id accepts OS spooler identifiers cleanly
await db.query(
  `update public.print_jobs set spooler_job_id = $1 where id = $2`,
  ["cups-1234", "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"]
);
const updatedSpooler = (
  await db.query(`select spooler_job_id from public.print_jobs where id = $1`, [
    "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
  ])
).rows[0];
assert.equal(updatedSpooler.spooler_job_id, "cups-1234");

// 3. Payout request is blocked while shop.virtual_mode = true
await assert.rejects(
  db.query(`select * from public.create_vendor_payout_request($1, $2, $3, null)`, [
    virtualShopId,
    userId,
    1000,
  ]),
  /VIRTUAL_MODE_BLOCKED/
);

// 4. Even after toggling virtual_mode to false, previously virtual jobs stay excluded
await db.query(`update public.shops set virtual_mode = false where id = $1`, [virtualShopId]);
await assert.rejects(
  db.query(`select * from public.create_vendor_payout_request($1, $2, $3, null)`, [
    virtualShopId,
    userId,
    1000,
  ]),
  /INSUFFICIENT_BALANCE:0/
);

// 5. Rate 0: full online collection (10000) is available with 0 fee, repeated request cannot exceed collection
const payoutRate0 = await db.query(
  `select * from public.create_vendor_payout_request($1, $2, $3, $4)`,
  [realShopId, userId, 6000, "First settlement"]
);
assert.equal(payoutRate0.rows.length, 1);
assert.equal(Number(payoutRate0.rows[0].amount_paise), 6000);
assert.equal(Number(payoutRate0.rows[0].platform_fee_paise), 0);
assert.equal(Number(payoutRate0.rows[0].net_payout_paise), 6000);

const payoutRate0Second = await db.query(
  `select * from public.create_vendor_payout_request($1, $2, $3, $4)`,
  [realShopId, userId, 4000, "Remainder settlement"]
);
assert.equal(Number(payoutRate0Second.rows[0].amount_paise), 4000);
assert.equal(Number(payoutRate0Second.rows[0].platform_fee_paise), 0);
assert.equal(Number(payoutRate0Second.rows[0].net_payout_paise), 4000);

await assert.rejects(
  db.query(`select * from public.create_vendor_payout_request($1, $2, $3, null)`, [
    realShopId,
    userId,
    1,
  ]),
  /INSUFFICIENT_BALANCE:0/
);

// 6. Rate 2% (0.02): single deduction at request time, gross already_requested prevents fee-remainder exploit
const rate2ShopId = "55555555-5555-5555-5555-555555555555";
await db.exec(`
  insert into public.shops (id, name, virtual_mode, commission_rate) values
    ('${rate2ShopId}', 'Commission Shop', false, 0.02);
  insert into public.vendor_bank_details (shop_id, verified) values
    ('${rate2ShopId}', true);
  insert into public.print_jobs (id, shop_id, price_paise, status, payment_method) values
    ('cccccccc-cccc-cccc-cccc-cccccccccccc', '${rate2ShopId}', 10000, 'printed', 'online');
`);

const payoutRate2First = await db.query(
  `select * from public.create_vendor_payout_request($1, $2, $3, $4)`,
  [rate2ShopId, userId, 6000, "Partial 2%"]
);
assert.equal(Number(payoutRate2First.rows[0].amount_paise), 6000);
assert.equal(Number(payoutRate2First.rows[0].platform_fee_paise), 120);
assert.equal(Number(payoutRate2First.rows[0].net_payout_paise), 5880);

// Trying to request 4001 must fail because 10000 - 6000 = 4000 (gross accounting)
await assert.rejects(
  db.query(`select * from public.create_vendor_payout_request($1, $2, $3, null)`, [
    rate2ShopId,
    userId,
    4001,
  ]),
  /INSUFFICIENT_BALANCE:4000/
);

const payoutRate2Second = await db.query(
  `select * from public.create_vendor_payout_request($1, $2, $3, $4)`,
  [rate2ShopId, userId, 4000, "Final 2%"]
);
assert.equal(Number(payoutRate2Second.rows[0].amount_paise), 4000);
assert.equal(Number(payoutRate2Second.rows[0].platform_fee_paise), 80);
assert.equal(Number(payoutRate2Second.rows[0].net_payout_paise), 3920);

await assert.rejects(
  db.query(`select * from public.create_vendor_payout_request($1, $2, $3, null)`, [
    rate2ShopId,
    userId,
    1,
  ]),
  /INSUFFICIENT_BALANCE:0/
);

// 7. Concurrent-safe & security attributes on create_vendor_payout_request
const concurrentShopId = "66666666-6666-6666-6666-666666666666";
await db.exec(`
  insert into public.shops (id, name, virtual_mode, commission_rate) values
    ('${concurrentShopId}', 'Concurrent Shop', false, 0);
  insert into public.vendor_bank_details (shop_id, verified) values
    ('${concurrentShopId}', true);
  insert into public.print_jobs (id, shop_id, price_paise, status, payment_method) values
    ('dddddddd-dddd-dddd-dddd-dddddddddddd', '${concurrentShopId}', 10000, 'printed', 'online');
`);

const concurrentResults = await Promise.allSettled([
  db.query(`select * from public.create_vendor_payout_request($1, $2, $3, null)`, [
    concurrentShopId,
    userId,
    6000,
  ]),
  db.query(`select * from public.create_vendor_payout_request($1, $2, $3, null)`, [
    concurrentShopId,
    userId,
    6000,
  ]),
]);
const fulfilled = concurrentResults.filter((r) => r.status === "fulfilled");
const rejected = concurrentResults.filter((r) => r.status === "rejected");
assert.equal(fulfilled.length, 1);
assert.equal(rejected.length, 1);
assert.match(String(rejected[0].reason), /INSUFFICIENT_BALANCE:4000/);

const fnMeta = (
  await db.query(
    `select prosecdef, proconfig, pg_get_functiondef(oid) as def
     from pg_proc
     where proname = 'create_vendor_payout_request'`
  )
).rows[0];
assert.equal(fnMeta.prosecdef, true);
assert.ok((fnMeta.proconfig ?? []).includes("search_path=public"));
assert.match(fnMeta.def, /for update/i);

await db.close();
console.log("Virtual payout guard & commission_rate Postgres migration checks passed.");
