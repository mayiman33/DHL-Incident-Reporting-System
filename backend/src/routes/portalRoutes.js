import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { upload } from '../middleware/upload.js';
import { readDb, writeDb } from '../utils/db.js';
import { nowIso } from '../utils/time.js';
import { sha256 } from '../utils/hash.js';
import { generateIncidentDraft, detectLanguage } from '../services/aiService.js';
import { extractTextFromFile, sanitizeExtractedText } from '../services/parserService.js';
import {
  publicIncidentView,
  normalizeIncident,
  normalizeSteps,
  calculateCompensation,
  buildAttachmentMeta,
  applyIncidentAutomation
} from '../utils/incidentUtils.js';

const router = Router();

async function bundleFiles(files = []) {
  let combinedText = '';
  const attachments = [];
  for (const file of files || []) {
    const extracted = sanitizeExtractedText(await extractTextFromFile(file.path, file.mimetype));
    if (extracted) combinedText += `\n\n${extracted}`;
    attachments.push(buildAttachmentMeta(file, extracted));
  }
  return { combinedText: combinedText.trim(), attachments };
}

router.get('/lookup', (req, res) => {
  const db = readDb();
  const trackingNumber = String(req.query.trackingNumber || '').trim();
  const orderNumber = String(req.query.orderNumber || '').trim();
  if (!trackingNumber && !orderNumber) {
    return res.status(400).json({ message: 'Please enter a tracking number or order number.' });
  }
  const matches = (db.incidents || [])
    .map(normalizeIncident)
    .filter((item) => (trackingNumber && item.trackingNumber === trackingNumber) || (orderNumber && item.orderNumber === orderNumber))
    .map(publicIncidentView);
  res.json(matches);
});


router.post('/draft-from-upload', upload.array('files', 10), async (req, res) => {
  try {
    const db = readDb();
    const title = String(req.body.title || '').trim();
    const description = String(req.body.description || '').trim();
    const customerName = String(req.body.customerName || '').trim();
    const customerContact = String(req.body.customerContact || '').trim();
    const trackingNumber = String(req.body.trackingNumber || '').trim();
    const orderNumber = String(req.body.orderNumber || '').trim();
    const textInput = String(req.body.textInput || '').trim();
    const fileBundle = await bundleFiles(req.files || []);
    const rawText = sanitizeExtractedText([title, description, textInput, fileBundle.combinedText].filter(Boolean).join('\n\n'));
    if (!rawText.trim()) {
      return res.status(400).json({ message: 'Please provide incident details or upload supporting files.' });
    }
    const aiDraft = await generateIncidentDraft(rawText, db.incidents || []);
    const duplicateHash = sha256(rawText.trim());
    const duplicate = (db.incidents || []).find((item) => item.duplicateHash === duplicateHash);
    res.json({
      aiDraft,
      textPreview: rawText.slice(0, 3000),
      attachments: fileBundle.attachments,
      duplicateHash,
      duplicateIncidentId: duplicate?.id || '',
      sourceLanguage: aiDraft.sourceLanguage || detectLanguage(rawText),
      fields: {
        title: title || aiDraft.title || '',
        description: description || aiDraft.description || aiDraft.summary || rawText.slice(0, 1200),
        customerName: customerName || aiDraft.customerName || '',
        customerContact: customerContact || aiDraft.customerContact || '',
        trackingNumber: trackingNumber || aiDraft.trackingNumber || '',
        orderNumber: orderNumber || aiDraft.orderNumber || '',
        textInput: textInput || rawText.slice(0, 1200)
      }
    });
  } catch (error) {
    res.status(500).json({ message: error.message || 'Failed to auto analyze customer upload.' });
  }
});

router.post('/incidents', upload.array('files', 10), async (req, res) => {
  const db = readDb();
  const title = String(req.body.title || '').trim();
  const description = String(req.body.description || '').trim();
  const customerName = String(req.body.customerName || '').trim();
  const customerContact = String(req.body.customerContact || '').trim();
  const trackingNumber = String(req.body.trackingNumber || '').trim();
  const orderNumber = String(req.body.orderNumber || '').trim();
  const textInput = String(req.body.textInput || '').trim();

  const fileBundle = await bundleFiles(req.files || []);
  const rawText = sanitizeExtractedText([title, description, textInput, fileBundle.combinedText].filter(Boolean).join('\n\n'));
  if (!rawText.trim()) {
    return res.status(400).json({ message: 'Please provide incident details or upload supporting files.' });
  }

  const aiDraft = await generateIncidentDraft(rawText, db.incidents || []);
  const duplicateHash = sha256(rawText.trim());
  const compensation = calculateCompensation({
    incidentType: aiDraft.incidentType,
    shippingFee: Number(req.body.shippingFee || 0),
    declaredValue: Number(req.body.declaredValue || 0),
    insured: String(req.body.insured || '').toLowerCase() === 'true'
  });
  const timestamp = nowIso();

  const incident = applyIncidentAutomation({
    id: `inc_${uuidv4().replace(/-/g, '').slice(0, 8)}`,
    title: title || aiDraft.title,
    summary: aiDraft.summary,
    description: description || aiDraft.description || rawText.slice(0, 1200),
    incidentType: aiDraft.incidentType,
    priority: aiDraft.priority,
    status: 'draft',
    department: aiDraft.department || 'Customer Service',
    tags: aiDraft.tags || [],
    steps: normalizeSteps(aiDraft.steps || []),
    attachments: fileBundle.attachments,
    createdBy: { id: 'portal', name: customerName || 'Portal Customer', email: customerContact || 'portal@customer.local' },
    sourceChannel: 'Customer Portal',
    sourceLanguage: aiDraft.sourceLanguage || detectLanguage(rawText),
    version: 1,
    aiMeta: {
      language: aiDraft.language || detectLanguage(rawText),
      conflictWarnings: aiDraft.conflictWarnings || []
    },
    orderNumber,
    trackingNumber,
    customerName,
    customerContact,
    addressFragment: aiDraft.addressFragment || '',
    duplicateHash,
    claimStatus: 'claim_pending',
    claimAmountSuggested: compensation.amount,
    suggestedCompensation: compensation.amount,
    compensationRuleRef: compensation.ruleRef,
    compensationExplanation: compensation.explanation,
    insured: String(req.body.insured || '').toLowerCase() === 'true',
    shippingFee: Number(req.body.shippingFee || 0),
    declaredValue: Number(req.body.declaredValue || 0),
    customerSentiment: aiDraft.customerSentiment || 'neutral',
    priorityHint: aiDraft.priorityHint || aiDraft.priority,
    createdAt: timestamp,
    updatedAt: timestamp,
    history: [{ timestamp, action: 'created', from: null, to: 'draft', actor: 'Customer Portal', notes: 'Created from customer portal self-service form and sent to the agent queue.' }]
  });

  db.incidents = Array.isArray(db.incidents) ? db.incidents : [];
  db.incidents.unshift(incident);
  writeDb(db);
  res.status(201).json(publicIncidentView(incident));
});

router.patch('/feedback/:id', (req, res) => {
  const db = readDb();
  const incident = (db.incidents || []).find((item) => item.id === req.params.id);
  if (!incident) return res.status(404).json({ message: 'Incident not found.' });
  const score = Number(req.body.score || 0);
  if (!Number.isFinite(score) || score < 1 || score > 5) {
    return res.status(400).json({ message: 'Please provide a satisfaction score between 1 and 5.' });
  }
  incident.portalFeedback = {
    score,
    comments: String(req.body.comments || '').trim(),
    submittedAt: nowIso()
  };
  incident.updatedAt = nowIso();
  incident.history = Array.isArray(incident.history) ? incident.history : [];
  incident.history.push({
    timestamp: incident.updatedAt,
    action: 'portal_feedback',
    from: incident.status,
    to: incident.status,
    actor: 'Customer Portal',
    notes: `Customer satisfaction score submitted: ${score}/5.`
  });
  writeDb(db);
  res.json(publicIncidentView(incident));
});

export default router;
