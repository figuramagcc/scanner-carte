# Scanner carte Figurama

Web app per telefono che fotografa in automatico fronte e retro delle carte (One Piece e Pokémon), legge il codice della carta direttamente sul telefono e salva foto ed elenco su Google Drive oppure in un file ZIP con CSV.

**App online:** https://figuramagcc.github.io/scanner-carte/ (da aprire in Chrome sul telefono)

## File

| File | A cosa serve |
|---|---|
| `index.html` | L'app dello scanner (versione 2 del 28/11/2026). Si apre dal browser del telefono. |
| `script-drive-scanner-20261128.gs` | Script Google Apps che riceve le carte e le salva in una cartella Drive e in un foglio Google. |

## Pubblicazione

L'app è pubblicata con GitHub Pages (**Settings → Pages**, branch `main`, cartella `/ (root)`). Ogni modifica a `index.html` sul branch `main` va online da sola in circa un minuto.

L'indirizzo è HTTPS, e senza HTTPS il telefono non dà accesso alla fotocamera.

## Collegare Google Drive (facoltativo)

1. Apri [script.google.com](https://script.google.com), crea un **Nuovo progetto** e incolla il contenuto di `script-drive-scanner-20261128.gs`.
2. **Solo su Google**, sostituisci `CAMBIAMI` con una chiave tua di almeno 12 caratteri.
3. Seleziona la funzione `prepara`, premi **Esegui** e autorizza. Il log mostra i link alla cartella e al foglio creati.
4. **Distribuisci → Nuova distribuzione → App web**. Esegui come: *te stesso*. Chi ha accesso: *chiunque*.
5. Copia l'indirizzo che termina con `/exec`.
6. Nell'app apri **Collegamento a Google Drive** e inserisci l'indirizzo e la chiave.

> **Attenzione:** non scrivere mai la chiave vera nel file su GitHub. Nel repository deve restare `CAMBIAMI`. Indirizzo e chiave restano salvati solo nel browser del telefono.

## Uso

1. Fissa il telefono su un supporto sopra un tappetino a tinta unita.
2. Scegli il gioco e la lingua. Per i lotti Pokémon dello stesso set puoi indicare anche la sigla del set.
3. **Avvia fotocamera**, poi **Registra il tappetino vuoto**.
4. Appoggia il retro di una carta nella cornice e premi **Registra un campione di retro** (basta una volta per gioco).
5. **Avvia scansione**: appoggia ogni carta, prima su un lato e poi sull'altro. Un bip conferma ogni foto, due bip la carta completa.
6. Le carte con il codice letto con sicurezza diventano "Codice pronto". Le altre vanno corrette a mano e confermate con **OK**.
7. Invia a Drive, oppure scarica lo ZIP con foto e CSV prima di svuotare l'elenco.

Le carte acquisite restano salvate nel telefono (IndexedDB) anche se chiudi la pagina.

La lettura del codice usa [Tesseract.js](https://github.com/naptha/tesseract.js), che si carica da CDN, quindi serve la connessione internet.

## Stato

Provata solo con fotocamera e server simulati. La precisione va ancora misurata su carte vere.
