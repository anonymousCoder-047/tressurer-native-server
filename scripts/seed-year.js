// Dev seed: wipes the Demo Workspace's financial data and backfills one full
// year of chained daily summaries with income + expense transactions — a few
// deliberately large amounts are included to surface number-overflow issues
// in the app's tables and exports.
// Usage: npm run db:seed-year
require('dotenv').config();
const db = require('../config/db');

const DAY = 24 * 60 * 60 * 1000;
const DAYS = 365;
const START_OPENING = 10000;

// ~1-in-60 entries is a big one to stress-test column overflow.
const BIG_AMOUNTS = [1500000, 9876543.21, 250000, 1250000.5, 750000];
const INCOME = [
  ['Client retainer', 'Retainers', 'Al Noor Traders'],
  ['Invoice payment', 'Invoices', 'Beacon Corp'],
  ['Cash deposit', 'Deposits', 'Walk-in'],
  ['Reimbursement', 'Reimbursement', 'Staff'],
  ['Service fee', 'Services', 'Crown Logistics'],
  ['Advance received', 'Advances', 'Metro Builders'],
];
const EXPENSE = [
  ['Fuel for site visit', 'Travel', 'PSO Pump'],
  ['Office supplies', 'Supplies', 'Stationery Mart'],
  ['Software subscription', 'Software', 'SaaS Vendor'],
  ['Courier charges', 'Logistics', 'TCS'],
  ['Utility bill', 'Utilities', 'K-Electric'],
  ['Hardware purchase', 'Equipment', 'TechZone'],
];

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const ymd = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function main() {
  const { rows: users } = await db.query(
    `SELECT * FROM users WHERE email = 'dev@tressurer.local'`
  );
  if (!users[0]) throw new Error('Run npm run db:seed first — dev user not found');
  const user = users[0];

  const { rows: wss } = await db.query(
    `SELECT w.* FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id
     WHERE w.name = 'Demo Workspace' AND m.user_id = $1`,
    [user.id]
  );
  const ws = wss[0];
  if (!ws) throw new Error('Demo Workspace not found — run npm run db:seed first');

  await db.withTransaction(async (client) => {
    // Wipe all workspace data (proofs cascade via transactions).
    await client.query(`DELETE FROM trash WHERE workspace_id = $1`, [ws.id]);
    await client.query(`DELETE FROM audit_approval_requests WHERE workspace_id = $1`, [ws.id]);
    await client.query(`DELETE FROM transactions WHERE workspace_id = $1`, [ws.id]);
    await client.query(`DELETE FROM audit_log WHERE workspace_id = $1`, [ws.id]);
    await client.query(`DELETE FROM daily_summaries WHERE workspace_id = $1`, [ws.id]);

    let closing = START_OPENING;
    let txCount = 0;
    for (let i = DAYS; i >= 1; i--) {
      const d = new Date(Date.now() - i * DAY);
      const date = ymd(d);
      const opening = closing;

      const { rows: sums } = await client.query(
        `INSERT INTO daily_summaries (workspace_id, business_date, opening_balance, closing_balance, opened_by)
         VALUES ($1, $2, $3, $3, $4) RETURNING id`,
        [ws.id, date, opening, user.id]
      );
      const summaryId = sums[0].id;

      // ~15% of days are quiet (no entries) for realism.
      const n = Math.random() < 0.15 ? 0 : 1 + Math.floor(Math.random() * 3);
      let net = 0;
      for (let k = 0; k < n; k++) {
        const big = Math.random() < 0.017;
        const amount = big
          ? pick(BIG_AMOUNTS)
          : Math.round((50 + Math.random() * 24950) * 100) / 100;
        const income = Math.random() < 0.45;
        const [description, category, party] = income ? pick(INCOME) : pick(EXPENSE);
        await client.query(
          `INSERT INTO transactions
             (workspace_id, summary_id, created_by, type, amount, category, description, received_from, paid_to)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            ws.id, summaryId, user.id,
            income ? 'income' : 'expense', amount, category, description,
            income ? party : null, income ? null : party,
          ]
        );
        net += income ? amount : -amount;
        txCount++;
      }

      closing = Math.round((opening + net) * 100) / 100;
      await client.query(
        `UPDATE daily_summaries SET closing_balance = $2 WHERE id = $1`,
        [summaryId, closing]
      );
    }
    console.log(`Seeded ${DAYS} days, ${txCount} transactions into "${ws.name}".`);
  });

  await db.pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
