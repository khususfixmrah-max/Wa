import fs from 'node:fs/promises';
import path from 'node:path';

const file = path.resolve('data/db.json');
let queue = Promise.resolve();
const initialDB = () => ({ users: [], transactions: [], deposits: [], callbacks: [], ledger: [], carts: [], priceOverrides: [], auditLogs: [], settings: { storeName: process.env.APP_NAME || 'KIOS DIGITAL', maintenance: false, allowRegistration: true, supportContact: '' } });

async function load() {
  try {
    const db = JSON.parse(await fs.readFile(file, 'utf8'));
    for (const key of ['users', 'transactions', 'deposits', 'callbacks', 'ledger', 'carts', 'priceOverrides', 'auditLogs']) if (!Array.isArray(db[key])) db[key] = [];
    db.settings ||= initialDB().settings; db.settings = { ...initialDB().settings, ...db.settings };
    return db;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return initialDB();
  }
}
async function persist(db) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temp, JSON.stringify(db, null, 2), { mode: 0o600 });
  await fs.rename(temp, file);
}
export async function readDB() { return load(); }
export async function writeDB(data) {
  const task = async () => persist(data);
  queue = queue.then(task, task);
  return queue;
}
export async function updateDB(mutator) {
  let result;
  const task = async () => { const db = await load(); result = await mutator(db); await persist(db); };
  queue = queue.then(task, task);
  await queue;
  return result;
}
