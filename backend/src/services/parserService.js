import fs from 'fs';
import path from 'path';
import pdf from 'pdf-parse';
import mammoth from 'mammoth';
import Tesseract from 'tesseract.js';

function normalizeText(text = '') {
  return String(text)
    .replace(/[\u0000\ufffd\u0080-\u009f]/g, ' ')
    .replace(/[\t\r]+/g, ' ')
    .replace(/ +/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function repairCommonOcrWords(line = '') {
  return String(line || '')
    .replace(/\b(CN[A-Z0-9]{8,})(scheduled)\b/gi, '$1 scheduled')
    .replace(/\b(Lumpur)(Kuala)\b/gi, '$1 $2')
    .replace(/\b(Hote)\b/gi, 'Hotel')
    .replace(/\b(Jin)\b/gi, 'Jalan')
    .replace(/\bDat\s+Ok\b/gi, 'Datuk')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksLikeUsefulLine(line = '') {
  const value = repairCommonOcrWords(line);
  if (!value || value.length < 2) return false;
  const letters = (value.match(/[A-Za-z\u4e00-\u9fff]/g) || []).length;
  const digits = (value.match(/\d/g) || []).length;
  const safe = (value.match(/[A-Za-z\u4e00-\u9fff\d\s@:/#,+().'\-]/g) || []).length;
  const useful = /(ABX|DHL|Express|parcel|package|delivery|scheduled|confirm|availability|delay|thank you|find|found|lost|damaged|tracking|order|awb|waybill|customer|contact|address|Kuala Lumpur|Wilayah|Persekutuan|Keramat|Residence|Hotel|Jalan|Maktab|运单|订单|客户|地址|包裹|签收|派送|延误|损坏)/i.test(value);
  if (/[\ufffd\u0080-\u009f]/.test(value)) return false;
  const ratio = safe / value.length;
  const repeated = /(.)\1{5,}/.test(value);
  const gibberishBlock = /[^A-Za-z\u4e00-\u9fff\d\s]{6,}/.test(value);
  if (repeated) return false;
  if (useful) return true;
  if (ratio < 0.72 && letters + digits < 6) return false;
  if (gibberishBlock && letters < 3 && digits < 3) return false;
  return letters >= 2 || digits >= 4;
}

function extractReadableSegments(line = '') {
  const allowed = /[A-Za-z0-9\u4e00-\u9fff\s@:/#,+().'\-]/g;
  const cleaned = repairCommonOcrWords((String(line || '').match(allowed) || []).join(''));
  if (!cleaned) return [];
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const segments = [];
  let current = [];
  for (const token of tokens) {
    const letters = (token.match(/[A-Za-z\u4e00-\u9fff]/g) || []).length;
    const digits = (token.match(/\d/g) || []).length;
    const usefulToken = looksLikeUsefulLine(token) || /^(?:\d{1,2}:\d{2}|[A-Z]{2,}[A-Z0-9-]{5,}|\+?\d[\d -]{6,})$/i.test(token);
    const junkToken = /^[A-Z]{1,4}$/i.test(token) && !usefulToken;
    if ((letters >= 2 || digits >= 3 || usefulToken) && !junkToken) current.push(token);
    else if (current.length) {
      segments.push(repairCommonOcrWords(current.join(' ')));
      current = [];
    }
  }
  if (current.length) segments.push(repairCommonOcrWords(current.join(' ')));
  return segments.filter(looksLikeUsefulLine);
}

export function sanitizeExtractedText(text = '') {
  const candidates = String(text || '')
    .replace(/([.!?])\s*/g, '$1\n')
    .replace(/(\d{1,2}:\d{2})/g, '\n$1 ')
    .split(/\r?\n/)
    .flatMap((line) => extractReadableSegments(line.replace(/[|¦_~]+/g, ' ')))
    .map(repairCommonOcrWords)
    .filter(Boolean)
    .filter(looksLikeUsefulLine);

  const deduped = [];
  const seen = new Set();
  for (const line of candidates) {
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(line);
  }

  return normalizeText(deduped.join('\n'));
}

export async function extractTextFromFile(filePath, mimeType) {
  const ext = path.extname(filePath).toLowerCase();

  if (mimeType === 'text/plain' || ext === '.txt') {
    return normalizeText(fs.readFileSync(filePath, 'utf-8'));
  }

  if (mimeType === 'application/pdf' || ext === '.pdf') {
    const buffer = fs.readFileSync(filePath);
    const parsed = await pdf(buffer);
    return sanitizeExtractedText(parsed.text);
  }

  if (
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    ext === '.docx'
  ) {
    const result = await mammoth.extractRawText({ path: filePath });
    return sanitizeExtractedText(result.value);
  }

  if (mimeType.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
    const result = await Tesseract.recognize(filePath, 'eng');
    return sanitizeExtractedText(result.data.text);
  }

  return '';
}
