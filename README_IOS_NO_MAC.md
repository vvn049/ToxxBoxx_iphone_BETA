# Toxx iPhone Master App

This folder is now the zero-cost iPhone-master app shell. It is not a remote control for a PC node.

## Daily Goal

- Install the shell from a free HTTPS static host.
- Add it to the iPhone Home Screen.
- Keep memory on the iPhone in IndexedDB.
- Export JSON backups because the iPhone is the source of truth.

The hosted files contain only app code and static assets. They do not contain private Toxx memory.

## Local Preview

From the Toxx Boxx folder:

```powershell
Set-Location -LiteralPath "C:\Users\dtxng\Documents\Codex\2026-05-25\files-mentioned-by-the-user-toxxboxx\ToxxBoxx\ToxxBoxx"
.\Start_Toxx_Mobile.cmd
```

Open the printed `/toxxboxx` URL to preview the shell. This is only a local preview host. The app itself no longer calls `/api/chat`, `/api/status`, or any PC node.

## Free HTTPS Hosting

Deploy the contents of this `mobile_app` folder to a free HTTPS static host such as GitHub Pages or Cloudflare Pages. Then open the HTTPS URL in Safari and use Share -> Add to Home Screen.

## Backup

Use Export JSON inside the app. Enable encrypted export when the backup contains private memory. Keep the passphrase safe; it cannot be recovered by Toxx.
