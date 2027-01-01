# Entry Manager 2.0

A browser-based WhatsApp community contact organizer. Screenshot OCR runs locally with Tesseract.js and a bundled English model; contacts, batches, groups, and invitation status are stored in the browser's IndexedDB.

## GitHub Pages

The app is configured to publish separately from the Iris notebook at [https://hett002.github.io/Iris/](https://hett002.github.io/Iris/). After the Pages workflow is merged into `main` and its first deployment succeeds, updates to this folder are built and deployed automatically.

## Run locally

```sh
npm install
npm run dev
```

## Main workflows

- Add JPG, PNG, or WebP WhatsApp screenshots, choose a phone-country mode, review OCR results, correct numbers, and save valid unique contacts.
- Entry numbers are allocated from one persistent counter. Deleting contacts does not recycle numbers.
- Search and edit contacts, filter by batch/country, assign contacts to saved groups, and download Google Contacts CSV or VCF.
- Save WhatsApp group names and links, prepare invitation messages, open WhatsApp's supported share flow, and manually record member statuses.
- Download/restore a JSON backup or clear local data from Settings.

## Privacy and validation notes

Screenshot pixels and the bundled English OCR model are processed in the browser; this application does not send images or contacts to a server. The English trained-data asset is redistributed from `@tesseract.js-data/eng` and `naptha/tessdata`; see `public/ocr/NOTICE.txt` and the adjacent license files. The current phone validator is deliberately conservative, supports a curated set of calling codes, and flags unknown/local numbers for review; it is not a substitute for a full numbering-plan library. Joining, sending invitations, and membership verification are not automated.

## Checks

```sh
npm run build
npm run lint
```
