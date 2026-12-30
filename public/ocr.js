/**
 * Module OCR & Parseur de Chèques Tunisiens
 * Supporte :
 *  - OCR réel via Tesseract.js (si disponible / en ligne)
 *  - Analyse intelligente par expressions régulières (RIB, montant max, montant saisi, échéance)
 *  - Générateur de spécimens de chèques sur Canvas pour démonstration immédiate
 */

const TESSERACT_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
let tesseractLoadPromise = null;

function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractLoadPromise) return tesseractLoadPromise;
  tesseractLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TESSERACT_CDN;
    script.async = true;
    script.onload = () => resolve(window.Tesseract);
    script.onerror = () => reject(new Error('Tesseract.js inaccessible (hors-ligne ou bloqué).'));
    document.head.appendChild(script);
  });
  return tesseractLoadPromise;
}

function normalizeDateCandidate(str) {
  // Format AAAA-MM-JJ
  let m = str.match(/(\d{4})[-/](\d{2})[-/](\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  // Format JJ/MM/AAAA ou JJ-MM-AAAA
  m = str.match(/(\d{2})[-/.](\d{2})[-/.](\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return '';
}

function parseAmount(raw) {
  if (!raw) return null;
  const cleaned = raw
    .replace(/\s+/g, '')
    .replace(',', '.')
    .replace(/[^\d.]/g, '');
  const value = parseFloat(cleaned);
  return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null;
}

/**
 * Extrait les champs structurés depuis un texte OCR brut
 */
export function parseChequeText(rawText) {
  const text = (rawText || '').toUpperCase();
  const result = {
    code_banque: '',
    code_agence: '',
    montant_max: null,
    montant_saisi: null,
    date_echeance: '',
    confiance: 0
  };

  let hits = 0;

  // 1. RIB Tunisien (2 chiffres banque + 3 chiffres agence + 13/15 chiffres)
  const ribMatch = text.match(/RIB\s*[:\-]?\s*(\d{2})\s*[- ]?(\d{3})\s*[- ]?\d{6,}/);
  if (ribMatch) {
    result.code_banque = ribMatch[1];
    result.code_agence = ribMatch[2];
    hits += 2;
  } else {
    const banqueMatch = text.match(/(?:BANQUE|BQ|CODE\s*BANQUE)\s*[:\-]?\s*(\d{2})/);
    const agenceMatch = text.match(/(?:AGENCE|AG|CODE\s*AGENCE)\s*[:\-]?\s*(\d{3})/);
    if (banqueMatch) { result.code_banque = banqueMatch[1]; hits++; }
    if (agenceMatch) { result.code_agence = agenceMatch[1]; hits++; }
  }

  // 2. Montant maximum / plafond
  const maxMatch = text.match(/(?:PLAFOND|MONTANT[\s_]*MAX|MAX|LIMIT[EÉ])\s*[:\-]?\s*([\d\s.,]+)\s*(?:DT|TND|DINARS?)?/);
  if (maxMatch) {
    result.montant_max = parseAmount(maxMatch[1]);
    if (result.montant_max !== null) hits++;
  }

  // 3. Montant saisi / montant du chèque
  const saisiMatch = text.match(/(?:MONTANT[\s_]*SAISI|MONTANT|BP|PAYEZ|SOMME|MNT)\s*[:\-]?\s*([\d\s.,]+)\s*(?:DT|TND|DINARS?)?/);
  if (saisiMatch) {
    result.montant_saisi = parseAmount(saisiMatch[1]);
    if (result.montant_saisi !== null) hits++;
  }

  // 4. Date d'échéance / fin de validité
  const dateMatch = text.match(/(?:[EÉ]CH[EÉ]ANCE|VALIDIT[EÉ]|FIN\s*VALIDIT[EÉ]|DATE\s*LIMITE)\s*[:\-]?\s*(\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/.]\d{2}[-/.]\d{4})/);
  if (dateMatch) {
    result.date_echeance = normalizeDateCandidate(dateMatch[1]);
    if (result.date_echeance) hits++;
  } else {
    const fallbackDate = normalizeDateCandidate(text);
    if (fallbackDate) {
      result.date_echeance = fallbackDate;
      hits += 0.5;
    }
  }

  // Détection par nom de banque si code non lu
  if (!result.code_banque) {
    if (text.includes('BIAT')) result.code_banque = '08';
    else if (text.includes('UBCI')) result.code_banque = '11';
    else if (text.includes('UIB')) result.code_banque = '12';
    else if (text.includes('ATTIJARI')) result.code_banque = '04';
    else if (text.includes('BNA')) result.code_banque = '03';
    else if (text.includes('STB')) result.code_banque = '10';
    else if (text.includes('AMEN')) result.code_banque = '07';
    else if (text.includes('ZITOUNA')) result.code_banque = '25';
  }

  result.confiance = Math.min(99, Math.round((hits / 5) * 100));
  return result;
}

/**
 * Exécute l'OCR Tesseract.js sur un fichier image ou DataURL
 */
export async function runImageOCR(imageSource, onProgress = () => {}) {
  onProgress({ stage: 'init', progress: 0.1, label: 'Chargement du moteur OCR (Tesseract.js)…' });
  const Tesseract = await loadTesseract();
  const { data } = await Tesseract.recognize(imageSource, 'fra+eng', {
    logger: (msg) => {
      if (msg.status === 'recognizing text') {
        onProgress({
          stage: 'ocr',
          progress: 0.25 + msg.progress * 0.7,
          label: `Reconnaissance des caractères (${Math.round(msg.progress * 100)}%)…`
        });
      }
    }
  });

  onProgress({ stage: 'parse', progress: 0.98, label: 'Extraction des champs bancaires…' });
  const parsed = parseChequeText(data.text || '');
  return {
    rawText: (data.text || '').trim(),
    confidence: Math.round(data.confidence || parsed.confiance || 0),
    parsed
  };
}

/**
 * Génère une image réaliste de spécimen de chèque tunisien sur Canvas
 */
export function renderSampleChequeCanvas(sample) {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 430;
  const ctx = canvas.getContext('2d');

  // Fond papier sécurisé légèrement teinté
  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  grad.addColorStop(0, '#F7FAFC');
  grad.addColorStop(0.5, '#EDF4F7');
  grad.addColorStop(1, '#F2F7F5');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Lignes de guillochage discrètes
  ctx.strokeStyle = 'rgba(11, 79, 108, 0.06)';
  ctx.lineWidth = 1;
  for (let y = 18; y < canvas.height; y += 16) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(320, y - 6, 640, y + 6, canvas.width, y);
    ctx.stroke();
  }

  // Bordure de sécurité
  ctx.strokeStyle = '#0B4F6C';
  ctx.lineWidth = 3;
  ctx.strokeRect(18, 18, canvas.width - 36, canvas.height - 36);
  ctx.strokeStyle = 'rgba(11, 79, 108, 0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);

  // Bandeau haut
  ctx.fillStyle = sample.accentColor || '#0B4F6C';
  ctx.fillRect(24, 24, canvas.width - 48, 66);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 26px Inter, system-ui, sans-serif';
  ctx.fillText(sample.bankSigle, 48, 64);

  ctx.font = '500 14px Inter, system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fillText(sample.bankName, 48 + ctx.measureText(sample.bankSigle).width + 26, 62);

  // Numéro de chèque & Plafond
  ctx.textAlign = 'right';
  ctx.font = '600 13px "JetBrains Mono", monospace';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(`CHÈQUE N° ${sample.chequeNumber}`, canvas.width - 48, 52);
  ctx.font = '500 12px "JetBrains Mono", monospace';
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillText(`PLAFOND : ${Number(sample.montant_max).toFixed(3)} DT`, canvas.width - 48, 72);
  ctx.textAlign = 'left';

  // Corps : Agence & RIB
  ctx.fillStyle = '#334155';
  ctx.font = '600 13px Inter, system-ui, sans-serif';
  ctx.fillText(`AGENCE : ${sample.code_agence} — ${sample.agencyName}`, 48, 128);

  ctx.fillStyle = '#0F172A';
  ctx.font = '600 14px "JetBrains Mono", monospace';
  ctx.fillText(`RIB : ${sample.code_banque} ${sample.code_agence} ${sample.ribTail}`, 48, 152);

  // Encadré Montant saisi (DT)
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = '#0B4F6C';
  ctx.lineWidth = 2;
  ctx.fillRect(canvas.width - 310, 114, 262, 58);
  ctx.strokeRect(canvas.width - 310, 114, 262, 58);

  ctx.fillStyle = '#64748B';
  ctx.font = '600 11px Inter, system-ui, sans-serif';
  ctx.fillText('MONTANT (DT)', canvas.width - 296, 132);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 24px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`${Number(sample.montant_saisi).toFixed(3)} DT`, canvas.width - 62, 160);
  ctx.textAlign = 'left';

  // Ligne Payez contre ce chèque
  ctx.fillStyle = '#475569';
  ctx.font = '500 14px Inter, system-ui, sans-serif';
  ctx.fillText('Payez contre ce chèque à l\'ordre de :', 48, 218);

  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(48, 248);
  ctx.lineTo(canvas.width - 48, 248);
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = '600 18px Inter, system-ui, sans-serif';
  ctx.fillText(sample.beneficiaire, 64, 241);

  // Montant en lettres (simplifié)
  ctx.fillStyle = '#475569';
  ctx.font = '500 13px Inter, system-ui, sans-serif';
  ctx.fillText('La somme maximale autorisée :', 48, 286);
  ctx.fillStyle = '#0F172A';
  ctx.font = 'italic 16px Inter, system-ui, sans-serif';
  ctx.fillText(`${Number(sample.montant_max).toFixed(3)} Dinars Tunisiens (plafond imprimé)`, 260, 286);

  // Date d'échéance & signature
  ctx.fillStyle = '#0F172A';
  ctx.font = '600 14px Inter, system-ui, sans-serif';
  ctx.fillText('Échéance / Fin de validité :', 48, 336);
  ctx.fillStyle = sample.isDateBad ? '#B91C1C' : '#0B4F6C';
  ctx.font = 'bold 17px "JetBrains Mono", monospace';
  ctx.fillText(sample.date_echeance, 250, 336);

  // Signature stylisée
  ctx.strokeStyle = '#94A3B8';
  ctx.strokeRect(canvas.width - 280, 294, 232, 62);
  ctx.fillStyle = '#64748B';
  ctx.font = '500 10px Inter, system-ui, sans-serif';
  ctx.fillText('SIGNATURE', canvas.width - 268, 310);

  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(canvas.width - 235, 342);
  ctx.bezierCurveTo(canvas.width - 205, 312, canvas.width - 175, 355, canvas.width - 135, 330);
  ctx.bezierCurveTo(canvas.width - 115, 318, canvas.width - 95, 345, canvas.width - 70, 326);
  ctx.stroke();

  // Piste CMC7 en bas
  ctx.fillStyle = '#1E293B';
  ctx.font = '600 17px "JetBrains Mono", monospace';
  ctx.fillText(
    `⑆${sample.chequeNumber}⑆  ${sample.code_banque}${sample.code_agence}  ${sample.ribTail.replace(/\s/g, '')}⑈  ${Math.round(sample.montant_saisi * 1000)}`,
    48,
    396
  );

  // Tampon discret si anomalie (visuel pédagogique)
  if (sample.badgeText) {
    ctx.save();
    ctx.translate(canvas.width - 165, 224);
    ctx.rotate(-0.14);
    ctx.strokeStyle = sample.badgeColor || '#B91C1C';
    ctx.lineWidth = 2;
    ctx.strokeRect(-90, -18, 180, 36);
    ctx.fillStyle = sample.badgeColor || '#B91C1C';
    ctx.font = 'bold 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(sample.badgeText, 0, 5);
    ctx.restore();
  }

  return canvas;
}
