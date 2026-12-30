# ChequeGuard PWA — Gestion & Contrôle OCR des Chèques Scannés

Application Web Progressive (PWA) complète pour numériser, contrôler et journaliser des chèques bancaires (environnement Tunisie : **UBCI** / **UIB**), avec base de données relationnelle **SQLite**, traitement **OCR**, stockage au format **dictionnaire JSON** exact et **alertes automatiques** en cas de rejet.

## Fonctionnalités

1. **Base de données relationnelle SQLite (`database/schema.sql` & `database/cheques.db`)**
   - Table `banques` (clé primaire `code_banque` à 2 chiffres).
   - Table `agences` (clé primaire `id_agence`, contrainte `UNIQUE(code_banque, code_agence)` et clé étrangère `code_banque -> banques.code_banque`).
   - Table `cheques` (stockage du dictionnaire JSON exact + statut + motif de rejet + clés étrangères).
   - Table `alertes` (journal des alertes envoyées lors des rejets).
   - Intégrité référentielle forcée (`PRAGMA foreign_keys = ON`).

2. **Traitement OCR & Contrôle de conformité**
   - Import d'image par glisser-déposer ou capture caméra mobile (`capture="environment"`).
   - Reconnaissance OCR via **Tesseract.js** (`fra+eng`) + analyseur regex adapté aux chèques tunisiens (RIB, plafond, montant, date d'échéance).
   - 4 spécimens interactifs générés sur Canvas pour tester immédiatement les cas valides et les cas de rejet.
   - Règles métier vérifiées en temps réel et côté serveur :
     - `montant_saisi <= montant_max`
     - Marge de sécurité de **2 ou 3 jours** (par défaut 3 jours) avant la fin de validité / date d'échéance.
     - Attribution de la banque de dépôt : **`UBCI`** ou **`UIB`**.

3. **Format du dictionnaire JSON enregistré**
   ```json
   {
     "banque": "08",
     "nom de la banque": "Banque Internationale Arabe de Tunisie",
     "agence": "045",
     "nom de l'agence": "Agence Tunis Centre - Av. Habib Bourguiba",
     "montant": 5000,
     "montant saisi": 3250.5,
     "date d'échéance": "2027-01-13",
     "banque de dépôt": "UBCI",
     "date": "2026-12-30 21:30:00"
   }
   ```

4. **Rejet automatique & envoi d'alerte**
   - Si le montant saisi dépasse le plafond ou si la date d'échéance ne respecte pas la marge de sécurité, l'opération est automatiquement **REJETÉE**.
   - Déclenchement simultané : modale critique + signal sonore discret + notification système PWA (`Notification API`) + journalisation dans la table `alertes` + envoi Webhook optionnel (`ALERT_WEBHOOK_URL`).

## Lancement rapide (zéro dépendance npm)

Nécessite **Node.js ≥ 22** (utilise le module natif `node:sqlite`).

```bash
cd chequeguard-pwa
npm start
```

Ouvrez ensuite `http://localhost:3456`.

### Option Webhook d'alerte

```bash
ALERT_WEBHOOK_URL="https://votre-endpoint-webhook.example/alertes" npm start
```

### Utilisation sur smartphone (caméra QR Code) & PC

Le lecteur QR intégré utilise **l'API native `BarcodeDetector`** (Chrome Android) avec bascule automatique sur **`jsQR`** (iOS Safari / Firefox / PC). Lors de l'import d'une photo, la détection QR est exécutée **en priorité** avant l'OCR Tesseract.

> **Important pour la caméra sur smartphone :** les navigateurs mobiles exigent **HTTPS** pour autoriser l'accès caméra (`getUserMedia`) hors `localhost`.
> - En développement local : exposez le port `3456` en HTTPS (ex. `cloudflared tunnel --url http://localhost:3456` ou `ngrok http 3456`), puis ouvrez l'URL `https://...` sur votre téléphone.
> - Formats QR pris en charge : **JSON**, **URL avec paramètres**, **format pipe** (`08|045|5000.000|2027-01-20`), **clé=valeur** (`RIB=...;MAX=...;ECHEANCE=...`), ou **RIB tunisien (20 chiffres)**.
