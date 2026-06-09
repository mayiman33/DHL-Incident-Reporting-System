import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dbPath = path.join(__dirname, '..', '..', 'db.json');
const seedPath = path.join(__dirname, '..', 'data', 'db.json');

const seed = JSON.parse(fs.readFileSync(seedPath, 'utf-8'));
fs.writeFileSync(dbPath, JSON.stringify(seed, null, 2));
console.log('Database reset successfully.');
