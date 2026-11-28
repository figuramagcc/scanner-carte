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

// Link diretto all'immagine, apribile da chiunque abbia il link (serve per importare il CSV in negozio)
function link_(file) {
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return 'https://drive.google.com/uc?export=view&id=' + file.getId();
}

// Da eseguire una volta: converte in link diretti le foto delle righe già presenti nel foglio
function aggiornaLink() {
  const a = archivio_();
  const last = a.sheet.getLastRow();
  if (last < 2) return;
  const r = a.sheet.getRange(2, 6, last - 1, 2);
  const v = r.getDisplayValues().map(function (riga) {
    return riga.map(function (u) {
      const m = String(u).match(/\/d\/([A-Za-z0-9_-]+)/) || String(u).match(/[?&]id=([A-Za-z0-9_-]+)/);
      return m ? link_(DriveApp.getFileById(m[1])) : u;
    });
  });
  r.setValues(v);
  Logger.log('Righe aggiornate: ' + v.length);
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
    const gia = ids.indexOf(id);
    if (gia !== -1) {   // già ricevuta: restituisce i link esistenti
      const l = a.sheet.getRange(gia + 2, 6, 1, 2).getDisplayValues()[0];
      return risposta_({ ok: true, fronte: l[0], retro: l[1] });
    }
    const base = String(d.base || id).replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 80);
    const salva = function (b64, lato) {
      const blob = Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', base + '_' + lato + '.jpg');
      return link_(a.folder.createFile(blob));
    };
    const fronte = salva(d.fronte, 'fronte'), retro = salva(d.retro, 'retro');
    a.sheet.appendRow([id, testo_(d.date), testo_(d.game), testo_(d.lang), testo_(d.code),
      fronte, retro, '',
      testo_(d.name), testo_(d.set), testo_(d.number), testo_(d.rarity)]);
    return risposta_({ ok: true, fronte: fronte, retro: retro });
  } catch (err) {
    return risposta_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}
