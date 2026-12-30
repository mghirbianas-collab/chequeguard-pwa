import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3456);
const DB_DIR = path.join(__dirname, 'database');
const DB_PATH = path.join(DB_DIR, 'cheques.db');
const SCHEMA_PATH = path.join(DB_DIR, 'schema.sql');
const SEED_PATH = path.join(DB_DIR, 'seed.sql');
const PUBLIC_DIR = path.join(__dirname, 'public');
const ALERT_WEBHOOK_URL = process.env.ALERT_WEBHOOK_URL || '';

// --- Helpers dates & formatage ---
function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function nowTimestamp() {
  const now = new Date();
  const date = todayISO();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `${date} ${hh}:${mm}:${ss}`;
}

function addDaysISO(days) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function computeDaysRemaining(dateEcheanceISO) {
  const today = new Date(`${todayISO()}T00:00:00`);
  const target = new Date(`${dateEcheanceISO}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const diffMs = target.getTime() - today.getTime();
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

function roundTND(val) {
  return Math.round((Number(val) + Number.EPSILON) * 1000) / 1000;
}

// --- Moteur de validation métier ---
function evaluateCheque({
  code_banque,
  code_agence,
  nom_banque,
  nom_agence,
  montant_max,
  montant_saisi,
  date_echeance,
  banque_depot,
  marge_securite_jours = 3
}) {
  const marge = Number(marge_securite_jours) === 2 ? 2 : 3;
  const maxVal = roundTND(montant_max);
  const saisiVal = roundTND(montant_saisi);
  const joursRestants = computeDaysRemaining(date_echeance);
  const timestamp = nowTimestamp();

  const anomalies = [];
  let montantDepasse = false;
  let dateInvalide = false;

  if (Number.isNaN(maxVal) || maxVal < 0) {
    throw new Error('Le montant maximum (plafond) est invalide.');
  }
  if (Number.isNaN(saisiVal) || saisiVal <= 0) {
    throw new Error('Le montant saisi doit être strictement positif.');
  }
  if (joursRestants === null) {
    throw new Error('La date d\'échéance doit être au format AAAA-MM-JJ.');
  }
  if (!['UBCI', 'UIB'].includes(banque_depot)) {
    throw new Error('La banque de dépôt doit être UBCI ou UIB.');
  }

  // Règle 1 : montant_saisi <= montant_max
  if (saisiVal > maxVal) {
    montantDepasse = true;
    const ecart = roundTND(saisiVal - maxVal).toFixed(3);
    anomalies.push(
      `Montant saisi (${saisiVal.toFixed(3)} DT) supérieur au montant maximum autorisé (${maxVal.toFixed(3)} DT) — dépassement de ${ecart} DT.`
    );
  }

  // Règle 2 : marge de sécurité de 2 à 3 jours avant fin de validité / échéance
  if (joursRestants < 0) {
    dateInvalide = true;
    anomalies.push(
      `Date d'échéance dépassée depuis ${Math.abs(joursRestants)} jour(s) (échéance : ${date_echeance}).`
    );
  } else if (joursRestants < marge) {
    dateInvalide = true;
    anomalies.push(
      `Marge de sécurité insuffisante : ${joursRestants} jour(s) restant(s) avant l'échéance (${date_echeance}), minimum requis : ${marge} jours.`
    );
  }

  const statut = anomalies.length > 0 ? 'REJETÉ' : 'APPROUVÉ';
  const motifRejet = anomalies.length > 0 ? anomalies.join(' | ') : null;

  let typeAlerte = null;
  if (montantDepasse && dateInvalide) typeAlerte = 'DOUBLE_ANOMALIE';
  else if (montantDepasse) typeAlerte = 'MONTANT_DEPASSE';
  else if (dateInvalide) typeAlerte = 'DATE_INVALIDE';

  // Dictionnaire JSON exact exigé par le cahier des charges
  const resultatJson = {
    banque: String(code_banque).padStart(2, '0'),
    'nom de la banque': nom_banque,
    agence: String(code_agence).padStart(3, '0'),
    "nom de l'agence": nom_agence,
    montant: maxVal,
    'montant saisi': saisiVal,
    "date d'échéance": date_echeance,
    'banque de dépôt': banque_depot,
    date: timestamp
  };

  return {
    marge,
    maxVal,
    saisiVal,
    joursRestants,
    statut,
    motifRejet,
    typeAlerte,
    anomalies,
    timestamp,
    resultatJson
  };
}

// --- Initialisation de la base SQLite ---
function initDatabase() {
  fs.mkdirSync(DB_DIR, { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA foreign_keys = ON;');

  const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(schemaSql);

  const seedSql = fs.readFileSync(SEED_PATH, 'utf8');
  db.exec(seedSql);

  // Ajouter 2 chèques de démonstration si la table cheques est vide
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM cheques').get();
  if (countRow.count === 0) {
    insertDemoData(db);
  }

  return db;
}

function insertDemoData(db) {
  const demo1Ech = addDaysISO(12);
  const demo2Ech = addDaysISO(1);

  const insertCheque = db.prepare(`
    INSERT INTO cheques (
      code_banque, code_agence, nom_banque, nom_agence,
      montant_max, montant_saisi, date_echeance, banque_depot,
      marge_securite_jours, jours_restants, statut, motif_rejet,
      source_ocr, texte_ocr_brut, resultat_json, date_enregistrement
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertAlerte = db.prepare(`
    INSERT INTO alertes (
      cheque_id, type_alerte, niveau, message, canal, statut_envoi, details_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // Démo 1 : Chèque BIAT approuvé -> dépôt UBCI
  const b1 = db.prepare('SELECT nom_banque FROM banques WHERE code_banque = ?').get('08');
  const a1 = db.prepare('SELECT nom_agence FROM agences WHERE code_banque = ? AND code_agence = ?').get('08', '045');
  const eval1 = evaluateCheque({
    code_banque: '08',
    code_agence: '045',
    nom_banque: b1.nom_banque,
    nom_agence: a1.nom_agence,
    montant_max: 5000.0,
    montant_saisi: 3250.5,
    date_echeance: demo1Ech,
    banque_depot: 'UBCI',
    marge_securite_jours: 3
  });

  insertCheque.run(
    '08', '045', b1.nom_banque, a1.nom_agence,
    eval1.maxVal, eval1.saisiVal, demo1Ech, 'UBCI',
    eval1.marge, eval1.joursRestants, eval1.statut, eval1.motifRejet,
    'DÉMONSTRATION', 'RIB 08 045 001234567890 | PLAFOND: 5000.000 DT | MONTANT: 3250.500 DT | ECHEANCE: ' + demo1Ech,
    JSON.stringify(eval1.resultatJson, null, 2),
    eval1.timestamp
  );

  // Démo 2 : Chèque Attijari rejeté (double anomalie) -> alerte critique générée
  const b2 = db.prepare('SELECT nom_banque FROM banques WHERE code_banque = ?').get('04');
  const a2 = db.prepare('SELECT nom_agence FROM agences WHERE code_banque = ? AND code_agence = ?').get('04', '009');
  const eval2 = evaluateCheque({
    code_banque: '04',
    code_agence: '009',
    nom_banque: b2.nom_banque,
    nom_agence: a2.nom_agence,
    montant_max: 2000.0,
    montant_saisi: 2450.0,
    date_echeance: demo2Ech,
    banque_depot: 'UIB',
    marge_securite_jours: 3
  });

  const res2 = insertCheque.run(
    '04', '009', b2.nom_banque, a2.nom_agence,
    eval2.maxVal, eval2.saisiVal, demo2Ech, 'UIB',
    eval2.marge, eval2.joursRestants, eval2.statut, eval2.motifRejet,
    'DÉMONSTRATION', 'RIB 04 009 009876543210 | PLAFOND: 2000.000 DT | MONTANT: 2450.000 DT | ECHEANCE: ' + demo2Ech,
    JSON.stringify(eval2.resultatJson, null, 2),
    eval2.timestamp
  );

  insertAlerte.run(
    res2.lastInsertRowid,
    eval2.typeAlerte,
    'CRITIQUE',
    eval2.motifRejet,
    'APPLICATION + NOTIFICATION + JOURNAL',
    'ENVOYÉE',
    JSON.stringify(eval2.resultatJson),
    eval2.timestamp
  );
}

const db = initDatabase();

if (process.argv.includes('--init-only')) {
  console.log(`Base SQLite initialisée avec succès : ${DB_PATH}`);
  db.close();
  process.exit(0);
}

// --- Utilitaires HTTP ---
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

function sendJSON(res, status, data) {
  const payload = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString();
      if (body.length > 2 * 1024 * 1024) {
        reject(new Error('Charge utile trop volumineuse.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error('JSON invalide.'));
      }
    });
    req.on('error', reject);
  });
}

async function dispatchWebhook(alertPayload) {
  if (!ALERT_WEBHOOK_URL) {
    return { sent: false, reason: 'Aucun ALERT_WEBHOOK_URL configuré (alerte journalisée localement).' };
  }
  try {
    const response = await fetch(ALERT_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(alertPayload)
    });
    return { sent: response.ok, status: response.status };
  } catch (err) {
    return { sent: false, reason: err.message };
  }
}

// --- Routeur REST API ---
async function handleApi(req, res, url) {
  const method = req.method;
  const pathname = url.pathname;

  try {
    if (method === 'GET' && pathname === '/api/health') {
      return sendJSON(res, 200, {
        status: 'ok',
        database: 'sqlite (node:sqlite)',
        foreignKeys: true,
        timestamp: nowTimestamp()
      });
    }

    if (method === 'GET' && pathname === '/api/schema') {
      const sql = fs.readFileSync(SCHEMA_PATH, 'utf8');
      return sendJSON(res, 200, { schema: sql });
    }

    // --- Banques ---
    if (method === 'GET' && pathname === '/api/banques') {
      const rows = db.prepare(`
        SELECT b.*, COUNT(a.id_agence) AS nb_agences
        FROM banques b
        LEFT JOIN agences a ON a.code_banque = b.code_banque
        GROUP BY b.code_banque
        ORDER BY b.code_banque ASC
      `).all();
      return sendJSON(res, 200, rows);
    }

    if (method === 'POST' && pathname === '/api/banques') {
      const body = await readBody(req);
      const code = String(body.code_banque || '').trim().padStart(2, '0');
      const nom = String(body.nom_banque || '').trim();
      const sigle = String(body.sigle || nom.slice(0, 8)).trim().toUpperCase();
      const estDepot = body.est_banque_depot ? 1 : 0;
      if (!/^\d{2}$/.test(code) || !nom) {
        return sendJSON(res, 400, { error: 'Le code banque (2 chiffres) et le nom sont obligatoires.' });
      }
      db.prepare(`
        INSERT INTO banques (code_banque, nom_banque, sigle, est_banque_depot)
        VALUES (?, ?, ?, ?)
      `).run(code, nom, sigle, estDepot);
      const created = db.prepare('SELECT * FROM banques WHERE code_banque = ?').get(code);
      return sendJSON(res, 201, created);
    }

    // --- Agences ---
    if (method === 'GET' && pathname === '/api/agences') {
      const codeBanque = url.searchParams.get('code_banque');
      let rows;
      if (codeBanque) {
        rows = db.prepare(`
          SELECT a.*, b.nom_banque, b.sigle
          FROM agences a
          INNER JOIN banques b ON b.code_banque = a.code_banque
          WHERE a.code_banque = ?
          ORDER BY a.code_agence ASC
        `).all(codeBanque.padStart(2, '0'));
      } else {
        rows = db.prepare(`
          SELECT a.*, b.nom_banque, b.sigle
          FROM agences a
          INNER JOIN banques b ON b.code_banque = a.code_banque
          ORDER BY a.code_banque ASC, a.code_agence ASC
        `).all();
      }
      return sendJSON(res, 200, rows);
    }

    if (method === 'POST' && pathname === '/api/agences') {
      const body = await readBody(req);
      const codeBanque = String(body.code_banque || '').trim().padStart(2, '0');
      const codeAgence = String(body.code_agence || '').trim().padStart(3, '0');
      const nomAgence = String(body.nom_agence || '').trim();
      const ville = String(body.ville || 'Tunis').trim();
      const adresse = String(body.adresse || '').trim();

      if (!/^\d{2}$/.test(codeBanque) || !/^\d{3}$/.test(codeAgence) || !nomAgence) {
        return sendJSON(res, 400, { error: 'code_banque (2 chiffres), code_agence (3 chiffres) et nom_agence sont obligatoires.' });
      }

      db.prepare(`
        INSERT INTO agences (code_agence, code_banque, nom_agence, ville, adresse)
        VALUES (?, ?, ?, ?, ?)
      `).run(codeAgence, codeBanque, nomAgence, ville, adresse);

      const created = db.prepare(`
        SELECT a.*, b.nom_banque, b.sigle
        FROM agences a
        INNER JOIN banques b ON b.code_banque = a.code_banque
        WHERE a.code_banque = ? AND a.code_agence = ?
      `).get(codeBanque, codeAgence);
      return sendJSON(res, 201, created);
    }

    // --- Chèques ---
    if (method === 'GET' && pathname === '/api/cheques') {
      const statut = url.searchParams.get('statut');
      const depot = url.searchParams.get('banque_depot');
      const clauses = [];
      const params = [];

      if (statut && ['APPROUVÉ', 'REJETÉ'].includes(statut)) {
        clauses.push('statut = ?');
        params.push(statut);
      }
      if (depot && ['UBCI', 'UIB'].includes(depot)) {
        clauses.push('banque_depot = ?');
        params.push(depot);
      }

      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const rows = db.prepare(`SELECT * FROM cheques ${where} ORDER BY id DESC`).all(...params);
      const parsed = rows.map((row) => ({
        ...row,
        resultat_dict: JSON.parse(row.resultat_json)
      }));
      return sendJSON(res, 200, parsed);
    }

    if (method === 'POST' && pathname === '/api/cheques') {
      const body = await readBody(req);
      const codeBanque = String(body.code_banque || '').trim().padStart(2, '0');
      const codeAgence = String(body.code_agence || '').trim().padStart(3, '0');

      const banque = db.prepare('SELECT * FROM banques WHERE code_banque = ?').get(codeBanque);
      if (!banque) {
        return sendJSON(res, 400, { error: `Banque introuvable pour le code '${codeBanque}' (violation FK).` });
      }
      const agence = db.prepare('SELECT * FROM agences WHERE code_banque = ? AND code_agence = ?').get(codeBanque, codeAgence);
      if (!agence) {
        return sendJSON(res, 400, { error: `Agence '${codeAgence}' introuvable pour la banque '${codeBanque}' (violation FK).` });
      }

      // Attribution automatique si non spécifiée
      let banqueDepot = body.banque_depot;
      if (!banqueDepot || banqueDepot === 'AUTO') {
        if (banque.sigle === 'UBCI') banqueDepot = 'UBCI';
        else if (banque.sigle === 'UIB') banqueDepot = 'UIB';
        else banqueDepot = 'UBCI';
      }

      const evaluation = evaluateCheque({
        code_banque: codeBanque,
        code_agence: codeAgence,
        nom_banque: banque.nom_banque,
        nom_agence: agence.nom_agence,
        montant_max: body.montant_max,
        montant_saisi: body.montant_saisi,
        date_echeance: body.date_echeance,
        banque_depot: banqueDepot,
        marge_securite_jours: body.marge_securite_jours ?? 3
      });

      const insertRes = db.prepare(`
        INSERT INTO cheques (
          code_banque, code_agence, nom_banque, nom_agence,
          montant_max, montant_saisi, date_echeance, banque_depot,
          marge_securite_jours, jours_restants, statut, motif_rejet,
          source_ocr, texte_ocr_brut, resultat_json, date_enregistrement
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        codeBanque,
        codeAgence,
        banque.nom_banque,
        agence.nom_agence,
        evaluation.maxVal,
        evaluation.saisiVal,
        body.date_echeance,
        banqueDepot,
        evaluation.marge,
        evaluation.joursRestants,
        evaluation.statut,
        evaluation.motifRejet,
        String(body.source_ocr || 'SCAN_OCR'),
        String(body.texte_ocr_brut || ''),
        JSON.stringify(evaluation.resultatJson, null, 2),
        evaluation.timestamp
      );

      const chequeId = Number(insertRes.lastInsertRowid);
      let alerte = null;

      if (evaluation.statut === 'REJETÉ') {
        const webhookStatus = await dispatchWebhook({
          event: 'CHEQUE_REJETE',
          cheque_id: chequeId,
          type_alerte: evaluation.typeAlerte,
          message: evaluation.motifRejet,
          resultat: evaluation.resultatJson,
          created_at: evaluation.timestamp
        });

        const canal = webhookStatus.sent
          ? 'APPLICATION + NOTIFICATION + WEBHOOK (OK)'
          : 'APPLICATION + NOTIFICATION + JOURNAL';

        const alertRes = db.prepare(`
          INSERT INTO alertes (
            cheque_id, type_alerte, niveau, message, canal, statut_envoi, details_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          chequeId,
          evaluation.typeAlerte,
          'CRITIQUE',
          evaluation.motifRejet,
          canal,
          'ENVOYÉE',
          JSON.stringify(evaluation.resultatJson),
          evaluation.timestamp
        );

        alerte = {
          id: Number(alertRes.lastInsertRowid),
          type_alerte: evaluation.typeAlerte,
          niveau: 'CRITIQUE',
          message: evaluation.motifRejet,
          canal,
          webhook: webhookStatus,
          created_at: evaluation.timestamp
        };
      }

      const savedRow = db.prepare('SELECT * FROM cheques WHERE id = ?').get(chequeId);
      return sendJSON(res, evaluation.statut === 'REJETÉ' ? 201 : 201, {
        cheque: { ...savedRow, resultat_dict: evaluation.resultatJson },
        anomalies: evaluation.anomalies,
        alerte
      });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/cheques/')) {
      const id = Number(pathname.split('/').pop());
      if (!Number.isInteger(id) || id <= 0) {
        return sendJSON(res, 400, { error: 'Identifiant de chèque invalide.' });
      }
      db.prepare('DELETE FROM cheques WHERE id = ?').run(id);
      return sendJSON(res, 200, { deleted: true, id });
    }

    // --- Alertes ---
    if (method === 'GET' && pathname === '/api/alertes') {
      const rows = db.prepare(`
        SELECT al.*, c.code_banque, c.code_agence, c.nom_banque, c.banque_depot, c.montant_max, c.montant_saisi, c.date_echeance
        FROM alertes al
        LEFT JOIN cheques c ON c.id = al.cheque_id
        ORDER BY al.id DESC
      `).all();
      return sendJSON(res, 200, rows);
    }

    // --- Export JSON exact ---
    if (method === 'GET' && pathname === '/api/export/json') {
      const rows = db.prepare('SELECT resultat_json FROM cheques ORDER BY id DESC').all();
      const list = rows.map((r) => JSON.parse(r.resultat_json));
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="cheques-export.json"'
      });
      return res.end(JSON.stringify(list, null, 2));
    }

    return sendJSON(res, 404, { error: 'Endpoint API introuvable.' });
  } catch (err) {
    const status = /UNIQUE|FOREIGN KEY|CHECK/i.test(err.message) ? 409 : 400;
    return sendJSON(res, status, { error: err.message });
  }
}

// --- Serveur de fichiers statiques PWA ---
function serveStatic(req, res, url) {
  let reqPath = decodeURIComponent(url.pathname);
  if (reqPath === '/') reqPath = '/index.html';

  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);

  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Accès interdit');
  }

  fs.stat(fullPath, (err, stats) => {
    if (err || !stats.isFile()) {
      const indexFile = path.join(PUBLIC_DIR, 'index.html');
      fs.readFile(indexFile, (indexErr, content) => {
        if (indexErr) {
          res.writeHead(404);
          return res.end('Fichier introuvable');
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(content);
      });
      return;
    }

    const ext = path.extname(fullPath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    const cacheHeader = ext === '.html' || safePath === '/sw.js' ? 'no-cache' : 'public, max-age=3600';
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': cacheHeader });
    fs.createReadStream(fullPath).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url);
  } else {
    serveStatic(req, res, url);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`ChequeGuard PWA démarrée sur http://localhost:${PORT}`);
  console.log(`Base SQLite active : ${DB_PATH}`);
});
