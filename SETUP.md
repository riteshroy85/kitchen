# Kitchen Inventory & Prep: Setup Guide

About 20 minutes, once. You need a Google account and a free GitHub account.

The app has two parts:
- **Backend:** a Google Sheet with a small script (`backend/Code.gs`). This is where all data lives.
- **App:** the files in this folder, hosted free on GitHub Pages. Chefs open it from their phone's home screen.

## 1. Create the backend (Google Sheet + Apps Script)

1. Go to <https://sheets.new> to create a blank Google Sheet. Name it **Kitchen Inventory**.
2. Click **Extensions → Apps Script**.
3. Delete the code that is there. Open `backend/Code.gs` from this folder, copy everything, and paste it in.
4. At the top, change `OWNER_NAME` and `OWNER_PIN` to your own name and a 4-digit PIN. You'll log in with that PIN first.
5. In the function dropdown at the top, choose **setup**, then click **Run**. Approve the permissions when Google asks. (It says "unverified app" because you wrote it: click *Advanced → Go to project*.)
   - This creates the tabs in your sheet and fills in the item lists for each section.
6. Click **Deploy → New deployment**. Click the gear and choose **Web app**.
   - **Execute as:** Me
   - **Who has access:** Anyone
7. Click **Deploy** and copy the **Web app URL** (it ends in `/exec`).

> "Anyone" only means the link works without a Google login. Every action needs a valid PIN, and no names are shown on the login screen.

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

## 4. Add your team

1. Open the app link on your phone and log in with your PIN. The app opens straight to a PIN pad, and the PIN tells it who you are.
2. Go to **Manage → Team → Add person**. Add each chef with a name, a 4-digit PIN and their sections. **Every person needs a different PIN.** The app refuses a PIN that someone else already uses.
3. Go to **Manage → Items** to check each section's list. Add, rename or remove items, and set a "warn when below" level if you want low-stock alerts.
4. Go to **Manage → Prep list** to edit the quick-pick prep buttons.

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

- **Edit lists or people:** use the Manage screens, or edit the Google Sheet tabs directly (`Items`, `PrepTemplates`, `Users`).
- **Change the backend code:** edit it in Apps Script, then **Deploy → Manage deployments → Edit → New version → Deploy**. The URL stays the same.
- **Change the app files:** upload the new files to GitHub and change `VERSION` in `sw.js` (for example `v2`) so phones pick up the update.
- **Forgot the owner PIN:** in Apps Script, run `setup` after clearing the `Users` tab rows. Or ask me to add a reset function.
- **Data:** every count and prep task is in the `Counts` and `Prep` tabs. You can filter, chart or download them from Google Sheets.
