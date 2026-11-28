/*
 Script Google per lo scanner carte Figurama.
 1. Apri script.google.com, Nuovo progetto, incolla tutto questo testo.
 2. Scrivi una chiave tua, lunga almeno 12 caratteri, al posto di CAMBIAMI.
 3. Seleziona la funzione "prepara", premi Esegui e autorizza.
 4. Distribuisci > Nuova distribuzione > App web.
    Esegui come: te stesso. Chi ha accesso: chiunque.
 5. Copia l'indirizzo che termina con /exec e inseriscilo nell'app insieme alla chiave.
 Non condividere indirizzo e chiave.
*/
const CHIAVE = 'CAMBIAMI';
const NOME = 'Scanner carte Figurama';

function prepara() {
  const a = archivio_();
  Logger.log('Cartella: ' + a.folder.getUrl());
  Logger.log('Foglio: ' + a.sheet.getParent().getUrl());
}

function archivio_() {
  const props = PropertiesService.getScriptProperties();
  let folderId = props.getProperty('folder');
  if (!folderId) {
    folderId = DriveApp.createFolder(NOME).getId();
    props.setProperty('folder', folderId);
  }
  const folder = DriveApp.getFolderById(folderId);
  let sheetId = props.getProperty('sheet');
  if (!sheetId) {
    const ss = SpreadsheetApp.create(NOME + ' - elenco');
    const s = ss.getSheets()[0];
    s.getRange('A:L').setNumberFormat('@');
    s.appendRow(['id', 'data', 'gioco', 'lingua', 'codice', 'foto fronte', 'foto retro', 'note', 'nome', 'set', 'numero', 'rarità']);
    s.setFrozenRows(1);
    sheetId = ss.getId();
    DriveApp.getFileById(sheetId).moveTo(folder);
    props.setProperty('sheet', sheetId);
  }
  return { folder: folder, sheet: SpreadsheetApp.openById(sheetId).getSheets()[0] };
}

function risposta_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function testo_(v) {
  const s = String(v || '').slice(0, 100);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const d = JSON.parse(e.postData.contents);
    if (CHIAVE.length < 12 || d.key !== CHIAVE) return risposta_({ ok: false, error: 'chiave errata o troppo corta' });
    lock.waitLock(30000);
    const a = archivio_();
    // fogli creati con la prima versione: aggiunge le colonne del nome
    if (a.sheet.getRange(1, 9).getValue() !== 'nome') {
      a.sheet.getRange('I:L').setNumberFormat('@');
      a.sheet.getRange(1, 9, 1, 4).setValues([['nome', 'set', 'numero', 'rarità']]);
    }
    const id = testo_(d.id);
    const last = a.sheet.getLastRow();
    const ids = last > 1 ? a.sheet.getRange(2, 1, last - 1, 1).getDisplayValues().map(function (r) { return r[0]; }) : [];
    if (ids.indexOf(id) !== -1) return risposta_({ ok: true });
    const base = String(d.base || id).replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 80);
    const salva = function (b64, lato) {
      const blob = Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', base + '_' + lato + '.jpg');
      return a.folder.createFile(blob).getUrl();
    };
    a.sheet.appendRow([id, testo_(d.date), testo_(d.game), testo_(d.lang), testo_(d.code),
      salva(d.fronte, 'fronte'), salva(d.retro, 'retro'), '',
      testo_(d.name), testo_(d.set), testo_(d.number), testo_(d.rarity)]);
    return risposta_({ ok: true });
  } catch (err) {
    return risposta_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}
