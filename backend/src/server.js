import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import authRoutes from './routes/authRoutes.js';
import userRoutes from './routes/userRoutes.js';
import incidentRoutes from './routes/incidentRoutes.js';
import automationRoutes from './routes/automationRoutes.js';
import knowledgeRoutes from './routes/knowledgeRoutes.js';
import portalRoutes from './routes/portalRoutes.js';

dotenv.config();

const app = express();
const port = process.env.PORT || 4000;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.join(__dirname, '..', '..');
const frontendRoot = path.join(projectRoot, 'frontend');
const uploadsRoot = path.join(__dirname, 'uploads');
const rpaArtifactsRoot = path.join(projectRoot, 'rpa', 'artifacts');

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(uploadsRoot));
app.use('/rpa-artifacts', express.static(rpaArtifactsRoot));
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/incidents', incidentRoutes);
app.use('/api/automation', automationRoutes);
app.use('/api/knowledge', knowledgeRoutes);
app.use('/api/portal', portalRoutes);
app.use(express.static(frontendRoot));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', app: 'AI Incident Reporting System', time: new Date().toISOString() });
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ message: 'API route not found.' });
  res.sendFile(path.join(frontendRoot, 'index.html'));
});

app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`);
});
