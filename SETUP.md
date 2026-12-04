# Kitchen Inventory & Prep: Setup Guide

About 20 minutes, once. You need a Google account and a free GitHub account.

The app has two parts:
- **Backend:** a Google Sheet with a small script (`backend/Code.gs`). This is where all data lives.
- **App:** the files in this folder, hosted free on GitHub Pages. Chefs open it from their phone's home screen.

## 1. Create the backend (Google Sheet + Apps Script)

1. Go to <https://sheets.new> to create a blank Google Sheet. Name it **Kitchen Inventory**.
2. Click **Extensions → Apps Script**.
3. Delete the code that is there. Open `backend/Code.gs` from this folder, copy everything, and paste it in.
4. At the top, fill in two settings:
   - `TIMESHEET_SHEET_ID`: open your **Timesheet** Google Sheet and copy the long id from its address bar (`docs.google.com/spreadsheets/d/<THIS PART>/edit`).
   - `OWNER_EMAIL`: your own email as it appears in the Timesheet `Users` tab. You become the first manager.

   Kitchen has no logins of its own. People sign in with the **same email and PIN as Timesheet**, and the Timesheet sheet must belong to the same Google account as this script.
5. In the function dropdown at the top, choose **setup**, then click **Run**. Approve the permissions when Google asks. (It says "unverified app" because you wrote it: click *Advanced → Go to project*.)
   - This creates the tabs in your sheet and fills in the item lists for each section.
6. Click **Deploy → New deployment**. Click the gear and choose **Web app**.
   - **Execute as:** Me
   - **Who has access:** Anyone
7. Click **Deploy** and copy the **Web app URL** (it ends in `/exec`).

> "Anyone" only means the link works without a Google login. Every action needs a valid login, and no names are shown on the login screen.
>
> If you already ran an older version of this script on the same sheet, clear the rows (not the header) of the `Users` tab before running **setup**. That tab now lists who may use Kitchen, not PINs.

## 2. Connect the app to the backend

Open `config.js` and paste your URL:

```js
API_URL: 'https://script.google.com/macros/s/XXXXXXXX/exec',
```

## 3. Publish the app on GitHub Pages

1. On <https://github.com>, click **New repository**. Name it `kitchen` and choose **Public**.
2. Click **uploading an existing file**. Drag in only these: `index.html`, `app.js`, `styles.css`, `sw.js`, `config.js`, `manifest.webmanifest` and the `icons` folder. Leave out `backend`, `dev` and this guide. Click **Commit**.
3. Go to **Settings → Pages**. Under *Branch*, choose **main** and **/ (root)**, then Save.
4. After a minute your app is live at `https://YOUR-USERNAME.github.io/kitchen/`.

The site is public but holds no data. It is only the app shell. Your data stays in your Google Sheet.

## 4. Choose who can use Kitchen

Not everyone in Timesheet should have Kitchen. You decide:

1. Open the app link on your phone and log in with your **Timesheet email and PIN**.
2. Go to **Manage → Team**. It lists everyone who is active in Timesheet. Tap a person, switch on **Can use Kitchen**, choose **Chef** (and tick their sections) or **Manager**, and Save.
3. To add a new person, first add them in the **Timesheet** app, then come back here and switch them on.
4. To remove someone, switch **Can use Kitchen** off. It takes effect straight away, even on phones that are already logged in. Switching someone off in Timesheet blocks them in Kitchen within a couple of minutes.
5. Go to **Manage → Items** to check each section's list, and **Manage → Prep list** to edit the quick-pick prep buttons.

PINs are never stored or changed in Kitchen. To reset a PIN, use Timesheet. Someone who types a wrong PIN 5 times is paused for 10 minutes, the same as in Timesheet.

> Indo-Chinese, Tandoor, Curries and Dosa come from your chefs' WhatsApp messages. **Biryani is a placeholder.** Please replace it once you have the real list.

## 5. Install on phones

Send chefs the app link. On the home screen there is an **Install on your phone** button with the steps.

- **Android (Chrome):** open the link, tap **⋮ → Install app**.
- **iPhone (Safari):** open the link, tap **Share → Add to Home Screen → Add**. It must be Safari.

## Everyday use

| Who | What |
|---|---|
| Chef, end of day | **Count Stock** → pick section → fill in quantities → **Submit**. |
| Chef, end of day | **Plan Prep** → pick section → tap prep items, set quantity → **Save**. |
| Everyone, morning | **Today's Prep** → tick items off as they're done. |
| Owner | **Dashboard** shows which sections have counted and what's low or out. **History** shows past days. |

Quantities accept fractions: tap the number and type `1 3/4`, or use the ¼ ½ ¾ buttons.

## Changing things later

- **Edit lists or people:** use the Manage screens, or edit the Google Sheet tabs directly (`Items`, `PrepTemplates`, and `Users` for access).
- **Change the backend code:** edit it in Apps Script, then **Deploy → Manage deployments → Edit → New version → Deploy**. The URL stays the same.
- **Change the app files:** upload the new files to GitHub and change `VERSION` in `sw.js` (for example `v2`) so phones pick up the update.
- **Locked out as manager:** reset your PIN in Timesheet. If the manager's access row was removed, type a row in the Kitchen `Users` tab: `your email | manager | all | TRUE`.
- **Data:** every count and prep task is in the `Counts` and `Prep` tabs. You can filter, chart or download them from Google Sheets.
