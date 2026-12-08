# 0029 Linking Bale, the notifications page and Excel exports

Date: 2026-12-08. Planned for 0.3 phase 7.

## Decision
- Settings → «اتصال بله» works for staff and party users alike:
  - «گرفتن کد» gives an eight-digit code. The code lasts 15 minutes and is stored only as a SHA-256 hash.
  - The person sends the code to the company's Bale bot.
  - The worker reads the bot's new messages (getUpdates, while a code is waiting), links the chat that sent a matching code, and sends a short confirmation that does not contain the code.
  - A chat that sends five wrong codes in an hour is ignored for that hour.
  - Unlinking takes one tap.
  - The bot's username comes from `BALE_BOT_USERNAME` and its token from `BALE_BOT_TOKEN`. Without the token, the page says the bot is not set up yet.
- «اعلان‌ها» lists the person's in-app notices (a party user also sees the party's), newest first, with unread ones marked. Opening a notice marks it read, and «همه را خواندم» marks all of them. The menu shows the unread count for staff and parties.
- The dashboard has «خروجی اکسل». It produces one .xlsx with these sheets:
  - cases, obligations and free tasks (reports.read);
  - account balances (only with ledger.read).
  Sheets are right to left, amounts are in toman and days use the Persian calendar. Text is written as text, never as a formula. Every export is audited. Sealed fields are never exported.
- The .xlsx is written by a small built-in writer (`server/src/lib/xlsx.ts`, ZIP STORE plus SpreadsheetML), because no new library could be added. It was checked by opening it with openpyxl and LibreOffice.

## Not done
- The real Bale getUpdates call is tested only with a fake messenger. It needs the owner's bot token on the server.
