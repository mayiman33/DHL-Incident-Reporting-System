import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dbPath = path.join(__dirname, '..', '..', 'db.json');

function defaultDb() {
  return {
    users: [],
    incidents: [],
    automationLogs: [],
    knowledgeBase: []
  };
}

export function readDb() {
  if (!fs.existsSync(dbPath)) {
    fs.writeFileSync(dbPath, JSON.stringify(defaultDb(), null, 2));
  }
  const raw = fs.readFileSync(dbPath, 'utf-8');
  const parsed = JSON.parse(raw || '{}');
  return {
    ...defaultDb(),
    ...parsed,
    users: Array.isArray(parsed.users) ? parsed.users : [],
    incidents: Array.isArray(parsed.incidents) ? parsed.incidents : [],
    automationLogs: Array.isArray(parsed.automationLogs) ? parsed.automationLogs : [],
    knowledgeBase: Array.isArray(parsed.knowledgeBase) ? parsed.knowledgeBase : []
  };
}

export function writeDb(data) {
  const safe = {
    ...defaultDb(),
    ...(data || {}),
    users: Array.isArray(data?.users) ? data.users : [],
    incidents: Array.isArray(data?.incidents) ? data.incidents : [],
    automationLogs: Array.isArray(data?.automationLogs) ? data.automationLogs : [],
    knowledgeBase: Array.isArray(data?.knowledgeBase) ? data.knowledgeBase : []
  };
  fs.writeFileSync(dbPath, JSON.stringify(safe, null, 2));
}

export { dbPath };
