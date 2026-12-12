# Inbox Zero Agent 📥 → ✅

An AI agent that reads your inbox, pulls out deadlines and action items, and turns them into a prioritised to-do board and calendar events you can download as `.ics` and import into Google Calendar, Outlook or Apple Calendar.

![Screenshot](docs/screenshot.png)

<img src="docs/screenshot-phone.png" alt="Phone layout" width="300">

Claude does not just summarise. It **acts through tools**: it creates tasks, checks your existing calendar for clashes, books events (or pencils in a tentative alternative when there's a clash), drafts replies, flags vague or suspicious emails, and finally writes you a short briefing. Every tool call streams live to the UI.

**You stay in control.** Everything the agent produces is a *proposal*. You approve or reject each task and event, and only approved items are exported. Draft replies are never sent: you copy them or open them in your email app and send them yourself.

**Fast.** The inbox is split into small batches that several agents work on in parallel, sharing one calendar and one board.

## Accessibility

The header has accessibility controls, and the app remembers your choices on that device. Everything is also in **Settings → Display**.

- **Read aloud** speaks the briefing, or your top tasks if there's no briefing yet. Each task also has its own speaker button. The small arrow next to it offers a **female voice** and a **male voice** and a speed (Slow, Normal, Fast). Picking a voice starts reading your briefing straight away.
  - The voices come from your device and browser, so the names differ between computers and phones. On Windows you'll usually get Zira or Hazel (female) and David or Mark (male). Microsoft Edge adds more natural-sounding voices. More voices can be added in Windows Settings → Time & language → Speech.
  - If a device has no voice of one kind, the app uses another voice with a higher or lower pitch and says so.
- **Text size** has down and up arrows with seven steps, from 85% to 200%. Keyboard shortcut: Ctrl+Alt+plus / Ctrl+Alt+minus (Cmd+Alt on a Mac).
- **Dark mode** (moon button): Auto follows your device, or choose Light or Dark.
- **Simple mode** hides the inbox and the agent log. The arrow next to it picks one of five layouts:
  - *Today list*: one calm list with big Approve / Reject buttons.
  - *One at a time*: a single big card, with Next and Back.
  - *My day timeline*: today's events and deadlines in time order.
  - *Big tiles*: large colourful cards, easy to tap.
  - *Easy read*: short plain sentences, extra spacing, and a Read button on each item.

## Pages

The app is split into pages. On a laptop there's a menu down the left side; on a phone the menu sits along the bottom (Home, Inbox, Tasks, Calendar, and More for the rest).

- **Home (Today):** quick numbers, today's classes and deadlines, the "Am I falling behind?" score, the wellbeing check when the week is heavy, and your briefing.
- **Inbox:** connect Gmail or Outlook, load emails and press Process inbox. Agent activity shows here while it works.
- **Tasks:** your to-do list with filters (Coursework, Exams, Group projects, Clashes, Money and more), plus Approve all and calendar export.
- **Calendar:** a week view (Monday to Sunday) with classes, events, deadlines and study sessions, and a list below to approve new events.
- **Study:** study planner, group projects and exam season mode.
- **Work and money:** your part-time shifts (hours, pay, clashes with lectures, a Student visa 20-hour warning), job interviews, rent, loan and bill dates, and the scam radar.
- **Replies:** all drafted emails, ready to edit, copy or send yourself, plus the email writer.
- **Settings:** account, timetable, calendars, morning summary, voices, text size, layouts, dark mode and support links.

New visitors who aren't signed in see a **welcome page** (`/welcome`) that explains the app, with sign-up and the waitlist.

## Student features

The student features (on the Home, Study and Work and money pages) work with Claude on or off (in Rules mode it uses built-in rules, so check what it finds).

- **Study planner.** For each essay, report, presentation or exam at least two days away, it suggests study sessions in the free gaps of your calendar and timetable, spread out before the deadline ("about 3 hours a week until Friday 25 December"). Use − and + to change the hours, then **Add sessions to my calendar**. They then have Google and Outlook buttons in the Calendar tab and go into the .ics file.
- **Am I falling behind?** A simple score for the week: done, coming up in the next 7 days, and overdue, with a gentle nudge and a small chart of recent weeks. Tick tasks off to keep it up to date.
- **Group projects.** Spots emails that split up group work, shows who's doing what and the deadline, and marks anyone who's gone quiet. One tap drafts a kind check-in to them (it's in Replies, nothing is sent automatically).
- **Money and scam radar.** Rent, student loan instalments, bills and wages from your emails, with dates and totals for the next 30 days. Scams aimed at students (fake Student Finance, rent deposit scams, "use your bank account" jobs) are flagged with what kind they are.
- **Feeling the pressure?** When the next week is overloaded (lots of deadlines, several urgent ones, or things overdue) a card suggests what to do first, drafts an **extension request** for coursework, and lists support: your uni's own wellbeing page (paste the link once), Student Space, Samaritans (116 123) and Shout (text 85258). These are UK services.
- **Exam season mode.** When an exam timetable arrives, it offers to turn on exam mode until your last exam. Non-urgent tasks and FYI emails are tucked into a "Muted during exams" list, the Briefing shows a short version, and the morning summary sends only the essentials.
- **Email writer.** On the Replies page, pick a ready-made email (ask a tutor for help, extension request, absence note, book a meeting, ask for feedback, ask for a reference, swap a shift, time off for exams), fill in a few boxes and choose Friendly or Formal. Then add it to Replies, copy it, or open it in your email app. With Claude on, **Polish with Claude** tidies the wording. Nothing is sent for you.
- **Part-time job helper.** When your manager emails a rota, each shift goes into your calendar as "Shift: <workplace>". If a shift clashes with a lecture or exam you get a task and a drafted swap request. The Work and money page shows your hours and estimated pay for this week and next (type your hourly pay once), warns you over 20 hours a week if you tick "I'm on a Student visa", and lists job interviews and trial shifts.

Rules mode is simpler than Claude: it finds group splits written like "Chloe: research", rota shifts written with a full date and time like "Monday 14 December: 10:00-14:00", amounts written like "£520", and common scam wording. Claude handles messier emails better.

## How many emails

Next to the Gmail and Outlook buttons, **Load … emails** picks how many of your newest emails to load: 20, 50, 100 or 200 (default 50). All of them can be processed in one go. In Rules mode 200 emails take about 30 to 60 seconds. With Claude turned on, more emails cost more and take longer, because every email is read by the model. The top limit can be changed with the `MAX_EMAILS` setting.

## Quick start

Needs Node.js 18 or newer.

```bash
npm install
npm start            # http://localhost:3000
```

Open it, tap **Create account** (any email and password work locally; accounts are saved in `data/store.json`).

With no API key it runs in **mock mode** (shown as *Rules mode*): a scripted agent replays realistic tool calls over the sample inbox, so the demo works offline or on bad Wi-Fi.

For **live mode** with Claude:

```bash
export ANTHROPIC_API_KEY=sk-ant-...      # your key, never commit it
npm start
```

On Windows PowerShell, use `$env:ANTHROPIC_API_KEY="sk-ant-..."` and then `npm start`.

Optional settings: `CLAUDE_MODEL` (default `claude-sonnet-5-5` for speed; the UI also offers `claude-opus-5-5` and `claude-haiku-5-5`), `BATCH_SIZE` (emails per parallel agent, default 3), `PORT` (default 3000) and `TZ` (default `Europe/London`). Tick **Mock** in the header to force the scripted agent even when a key is set.

Run `npm test` for a smoke test of the mock agent and the `.ics` writer.

## New in v14: built for students

| What | Works with no extra setup? | What it needs for the full version |
|---|---|---|
| **Own account for each student** (email + password, private board, timetable and settings) | Yes, but on Render the accounts are wiped on every restart | A free **Neon** database (`DATABASE_URL`), 5 minutes |
| **Phone layout** (bottom tabs, big buttons, full-screen settings, *Add to Home Screen*) | Yes | Nothing |
| **Moodle, Blackboard, Canvas and Turnitin emails** become deadlines; **timetable change** emails become calendar events with clash checks | Yes, even without Claude | Nothing |
| **Add your timetable** (uni timetable link, Moodle/Blackboard/Canvas calendar link, or an `.ics` file) | Yes | Nothing |
| **Add to calendar**: every approved item has *Google* and *Outlook* buttons that open the calendar with the event filled in | Yes | Nothing |
| **Add everything to Google Calendar in one tap** | No | Google app (`GOOGLE_CLIENT_ID`/`SECRET`) with the Calendar API on |
| **Add everything to Outlook Calendar in one tap** | When Outlook is connected (`MS_CLIENT_ID`) | Calendar permission in the Microsoft app (below) |
| **Morning summary** by WhatsApp or email | Only while the app is awake | `CRON_SECRET` + a free cron-job.org pinger; the database |

Everything works in **Rules mode** (no `ANTHROPIC_API_KEY`). The sample inbox is scripted; real emails are sorted by built-in rules, which now understand university systems. Add an API key later and Claude takes over, with the same features.

### Step by step: setting up v14 on Render

You only need steps 1–3 to let students try it. Steps 4–6 are extras.

**1. Get a free database, so accounts don't vanish (5 minutes).**
Render's free plan wipes the app's files every time it restarts or goes to sleep, so accounts must live in a database. Render's own free database is deleted after 30 days, so use **Neon** (free, no expiry).
1. Go to https://neon.com and click **Sign up** (you can use your GitHub or Google account).
2. Create a project. Any name; pick the region closest to you (for the UK, choose a **London** or **Frankfurt** region if offered).
3. On the project dashboard click **Connect**. Copy the **connection string**. It starts with `postgresql://` and contains a password, so keep it private.
4. In Render, open your service → **Environment** → **Add Environment Variable**. Key `DATABASE_URL`, value: the connection string. Click **Save, rebuild, and deploy**.
5. Check the **Logs**: you should see `Storage: database (DATABASE_URL), kept safely`.

**2. Choose a class code (optional, 1 minute).**
`APP_PASSWORD` used to be the one shared password for everyone. Now each student has their own account, and `APP_PASSWORD` is the **class code** they type once when they create it. That stops strangers from signing up. Leave it empty to let anyone with the link sign up.

**3. Share the link.** Students open it, tap **Create account**, and get a short welcome guide. On a phone, they can use **Share → Add to Home Screen** (iPhone) or **⋮ → Add to Home screen** (Android) to get an app icon.

**4. Turn on morning summaries (10 minutes).**
Render's free plan puts the app to sleep after 15 minutes without visitors, and a sleeping app can't send anything. A free website called cron-job.org will "knock on the door" every 15 minutes in the morning, which wakes the app and sends any summaries that are due.
1. In Render → **Environment**, add `CRON_SECRET` with a long random value (for example, mash the keyboard for 30 characters). Save and deploy.
2. Go to https://cron-job.org and create a free account.
3. Click **Create cronjob**. Title: *Inbox Zero morning*. URL: `https://YOUR-APP.onrender.com/api/cron/morning?key=YOUR_CRON_SECRET`
4. Schedule: **Every 15 minutes**, and under the advanced options limit it to the hours **05:00 to 12:00**, time zone **Europe/London**. (Pinging all day would keep the app awake 24/7 and use almost all of Render's 750 free hours a month.)
5. Save. Its history page should show the calls succeeding (status 200).

Each student then opens **Settings → Morning summary**, picks a time, and chooses how to get it:
- **WhatsApp**: free through CallMeBot. The student sends one WhatsApp message to CallMeBot to get their own key (the app shows how) and pastes it in. Good for a pilot; it's a hobby service, not a business product, so messages are sometimes slow. A business WhatsApp account (Meta or Twilio) is the paid, reliable route for later.
- **Email**: if the student connected Gmail with an app password and pressed **Use my connected Gmail**, the summary is put straight into their own Gmail inbox. No email service needed. Otherwise you can add a sending service: create a free **Brevo** account (300 emails a day), verify the sender address you want to send from, create an API key, and add `BREVO_API_KEY` and `MAIL_FROM` (e.g. `Inbox Zero <you@yourdomain.com>`) in Render. (`RESEND_API_KEY` works too.) Emails sent "from" a Gmail address through these services can land in spam; your own domain is better.
- To read new email each morning, the app needs to keep the student's Gmail app password or Outlook sign-in. It only does that if the student presses **Use my connected Gmail/Outlook**, and it's stored encrypted. "Sign in with Google" logins only last an hour, so they can't be used for this.

**5. One-tap Google Calendar (optional, about 15 minutes, needs a Google Cloud project).**
Without this, students still get a *Google* button on each approved item that opens Google Calendar with the event filled in.
1. In https://console.cloud.google.com, use the same project as **Sign in with Google** (Option B2 below) or create one.
2. **APIs & Services → Library** → search **Google Calendar API** → **Enable**.
3. **OAuth consent screen** (Google Auth Platform) → **Data access** → **Add or remove scopes** → tick `.../auth/calendar.events` → Save.
4. **Clients** → your Web client → make sure `https://YOUR-APP.onrender.com/api/google/callback` is an **Authorised redirect URI** (the same one Gmail sign-in uses).
5. In Render, set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` if they aren't there yet.
6. While the Google app is in **Testing**, only people you add under **Audience → Test users** (up to 100) can connect, and Google makes them reconnect every 7 days. Publishing the app to everyone needs Google's verification, which takes a few weeks.

**6. One-tap Outlook Calendar (optional).** If Outlook is already set up (`MS_CLIENT_ID`), open your app in https://entra.microsoft.com → **App registrations** → your app → **API permissions** → **Add a permission** → **Microsoft Graph** → **Delegated** → tick **Calendars.ReadWrite** → **Add**. Students who already connected Outlook need to disconnect and connect again to accept it. Some universities only allow this after IT approves the app; personal Outlook.com accounts always work. Set `MS_CALENDAR=off` to go back to mail-only.

### Timetable, Moodle and Blackboard

- **Emails:** without Claude, the built-in rules now recognise Moodle, Blackboard, Canvas, Brightspace and Turnitin emails (deadline reminders, changed or extended deadlines, submission receipts, released grades) and timetabling emails (moved, rescheduled, cancelled or room-changed lectures, seminars, labs and exams). Dates like *Friday, 18 December 2026, 5:00 PM*, *18/12/2026 23:59*, *Dec 18, 2026 11:59 PM* and *Thursday 14:00-15:00* are understood (numbers are read day/month, UK style).
- **Timetable link:** in **Settings → Your timetable**, students paste their personal calendar link. Most universities offer one on their timetable page (look for *Subscribe*, *Sync*, *iCal* or *Export*). Moodle (*Calendar → Export calendar → Get calendar URL*), Blackboard and Canvas (*Calendar Feed*) offer one for deadlines. The link is re-read every morning. They can also upload an `.ics` file. The timetable shows on the Calendar tab, is used for clash checks, and today's classes go in the morning summary.
- The app can't log in to Moodle or Blackboard directly: universities don't allow outside apps to do that without IT approval. Emails and calendar links cover most of it.

### All settings (Render → Environment)

| Key | Needed? | What it does |
|---|---|---|
| `DATABASE_URL` | Strongly recommended online | Neon Postgres connection string. Without it, accounts live in `data/store.json`, which Render wipes on restart |
| `APP_PASSWORD` | Optional | Class code needed to create an account |
| `CRON_SECRET` | For morning summaries | Secret in the cron-job.org link |
| `SECRET_KEY` | Optional | Encrypts saved logins. If unset, a key is created and kept in the database. If you set it, never change it |
| `MAX_EMAILS` | Optional | Most emails that can be loaded and processed at once (default 200) |
| `PUBLIC_URL` | Optional | Your app's link, shown in summaries (Render fills `RENDER_EXTERNAL_URL` itself) |
| `BREVO_API_KEY` or `RESEND_API_KEY`, plus `MAIL_FROM` | Optional | Sends summary emails to students who didn't save Gmail |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional | Sign in with Google (Gmail) and one-tap Google Calendar |
| `MS_CLIENT_ID` | Optional | Connect Outlook, and one-tap Outlook Calendar |
| `ANTHROPIC_API_KEY` | Optional | Claude instead of the built-in rules |

There's no "forgot password" email yet. If a student forgets their password, they can create a new account, or you can delete their row in Neon (*Tables → kv*, keys starting with `email:` and `user:`).

## Use your real email

You can connect **Gmail and Outlook at the same time**. Their emails are merged into one inbox, newest first, and each one gets a **Gmail** or **Outlook** badge. The app never deletes, moves or marks email as read, and it only sends a reply after you confirm it.

### Option A: drag in .eml files (no setup)

1. Save an email as a `.eml` file. In Outlook.com, open the email, click **⋯** (More actions) and choose **Download**. In Gmail, open the email, click **⋮** (More) and choose **Download message**.
2. In the app, click **⬆ .eml files** and pick the files, or drag them onto the inbox.
3. Untick any emails you don't want, then click **Process inbox**.

### Option B: connect Gmail (about 5 minutes, one time)

The app reads your latest 20 inbox emails over IMAP using a Google **app password**. This is a separate 16-letter password just for this app. Your normal Google password is never used. App passwords need 2-Step Verification to be on.

**1. Turn on 2-Step Verification** (skip if it's already on)

1. Go to https://myaccount.google.com/security and sign in.
2. Under **How you sign in to Google**, click **2-Step Verification** and follow the steps to turn it on.
3. *Check:* back on the Security page, 2-Step Verification shows **On**.

**2. Create the app password**

1. Go to https://myaccount.google.com/apppasswords. Or type **App passwords** in the search bar at the top of your Google Account page.
2. In **App name**, type `Inbox Zero Agent` and click **Create**.
3. Google shows a 16-letter password in a yellow box, for example `abcd efgh ijkl mnop`. Copy it now, because Google only shows it once.
4. *Check:* the App passwords page now lists **Inbox Zero Agent**.

If the App passwords page says the setting isn't available, 2-Step Verification is off, or your account uses only security keys or Advanced Protection. Use the `.eml` option instead.

**3. Connect in the app**

1. Click **✉️ Connect Gmail**.
2. Enter your Gmail address and paste the app password. Spaces don't matter.
3. Click **Connect & load 20 emails**.
4. *Check:* emails with a red **Gmail** badge appear, and the bar above the inbox shows your address.

The password stays in the app's memory only. It's never written to disk or shown in the terminal, and it's forgotten when you click **disconnect** or stop the app. To skip typing it every time, you can set it before `npm.cmd start` instead:

```powershell
$env:GMAIL_USER="you@gmail.com"
$env:GMAIL_APP_PASSWORD="abcd efgh ijkl mnop"
```

To remove access later, delete the app password on the same Google page.

**Sending a drafted reply:** with Gmail connected, each draft in the **Replies** tab has a **Send via Gmail** button. It always asks you to confirm first, showing From, To, Subject and the text. Nothing is ever sent automatically. When the app runs on your computer, it sends through Gmail directly. The online version on Render's free plan can't send email, because Render blocks email-sending ports. So the button there is **Save to Gmail Drafts**: the reply lands in your Gmail Drafts, and you click Send in Gmail.

### Option B2: Sign in with Google (optional, about 15 minutes, one time)

This adds a **Sign in with Google** button to the Connect Gmail window, so nobody needs an app password. The app password option stays as a fallback, and nothing changes until you set the two environment variables below. The app asks Google for two permissions: read email (`gmail.readonly`) and send a reply you confirm (`gmail.compose`). On Render this sends real email through the Gmail API, instead of saving to Drafts.

Your app stays in Google's **Testing** mode, so Google doesn't need to review it. Only the people you add as test users (up to 100) can sign in, and they'll see a "Google hasn't verified this app" screen: click **Continue**. To open it to everyone later, Google must verify the app, and Gmail permissions also need a yearly security assessment.

**1. Create a project and turn on the Gmail API**

1. Go to https://console.cloud.google.com and sign in with your Google account.
2. Click the project picker at the top → **New project**. Name it `Inbox Zero Agent` → **Create**. Make sure it's selected at the top.
3. In the search bar type **Gmail API**, open it and click **Enable**.

**2. Set up the consent screen**

1. Search for **Google Auth Platform** (or go to **APIs & Services → OAuth consent screen**) and click **Get started**.
2. **App information:** app name `Inbox Zero Agent`, support email = your email → **Next**.
3. **Audience:** choose **External** → **Next**.
4. **Contact information:** your email → **Next** → tick the agreement → **Create**.
5. Open **Audience** in the left menu. Under **Test users** click **+ Add users**, enter the Gmail address you'll demo with → **Save**. Leave the publishing status as **Testing**.
6. Open **Data access** → **Add or remove scopes**. Tick `.../auth/gmail.readonly` and `.../auth/gmail.compose` (search "gmail" if needed) → **Update** → **Save**.
7. Optional, under **Branding**: add `https://inbox-zero-agent-4vtj.onrender.com/privacy.html` as the privacy policy link and `.../terms.html` as the terms link.

**3. Create the client ID**

1. Open **Clients** → **+ Create client**.
2. **Application type:** Web application. Name: `Render`.
3. Under **Authorized redirect URIs** click **+ Add URI** and paste exactly:
   `https://inbox-zero-agent-4vtj.onrender.com/api/google/callback`
   For local testing, add a second one: `http://localhost:3000/api/google/callback`
4. Click **Create**. Copy the **Client ID** and the **Client secret** (keep the secret private, like a password).

**4. Add them to Render**

1. Open https://dashboard.render.com → your **inbox-zero-agent** service → **Environment**.
2. Click **+ Add Environment Variable** twice and add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` with the values you copied.
3. Click **Save, rebuild, and deploy**. Wait until it says **Live**.
4. Open the app → **Connect Gmail** → **Sign in with Google**. Pick your test account, click **Continue** on the "unverified app" screen, tick **both** boxes, and click **Continue**. You're sent back to the app and your inbox loads.

To run it locally instead, set the two variables in PowerShell before starting: `$env:GOOGLE_CLIENT_ID="..."` and `$env:GOOGLE_CLIENT_SECRET="..."`, then `npm.cmd start`.

Good to know: the sign-in lasts about an hour, then the app asks you to sign in again. The token is kept in memory only, and clicking Disconnect revokes it. If Render gives you a different address, set `GOOGLE_REDIRECT_URI` to the exact callback URL you registered.

### Option C: connect your Outlook inbox (about 15 minutes, one time)

The app signs in to Microsoft with a short code and loads your latest 20 inbox emails through Microsoft Graph. It only asks for **Mail.Read** (read your mail) and **User.Read** (your name and address).

Microsoft requires a free "app registration" for this. A personal Outlook.com account can no longer register apps on its own, so you need a free Azure account first. Azure asks for a payment card to verify you, and the free tier doesn't charge.

**Using a student or work Outlook address?** It can work, and it may skip the Azure step. Try step 2 below while signed in to https://entra.microsoft.com with your student account. Many universities let students register apps. If **+ New registration** is greyed out, or you get an error saying you don't have permission, your university has blocked it. In that case, do step 1 with a personal account instead. You can still sign in with your student address later.

**1. Create the free Azure account** (skip if you have one)

1. Go to https://azure.microsoft.com/free and click **Start free** (or **Try Azure for free**).
2. Sign in with your Outlook.com address and finish the sign-up.

**2. Register the app**

1. Go to https://entra.microsoft.com and sign in with the same account.
2. In the search bar at the top, type **App registrations** and click it.
3. Click **+ New registration**.
4. **Name:** `Inbox Zero Agent`.
5. **Supported account types:** choose **Any Entra ID tenant + personal Microsoft accounts**. In some versions of the portal it's called *"Accounts in any organizational directory (Any Microsoft Entra ID tenant - Multitenant) and personal Microsoft accounts"*. This lets both a personal Outlook.com address and a school or work Outlook address sign in.
6. **Redirect URI:** leave it empty.
7. Click **Register**.
8. You're now on the app's **Overview** page. Find **Application (client) ID**, a long code like `1a2b3c4d-…`. Click the copy icon next to it. This is your client ID. It isn't a password, but keep it to yourself anyway.
9. In the left menu, click **Authentication**. Scroll to **Advanced settings**, set **Allow public client flows** to **Yes**, and click **Save**. If you see a newer page with tabs, it's under the **Settings** tab.
10. Optional: in the left menu click **API permissions** → **+ Add a permission** → **Microsoft Graph** → **Delegated permissions**, search for and tick **Mail.Read**, then click **Add permissions**. The app asks for it at sign-in anyway.

**3. Start the app with your client ID** (Windows PowerShell)

```powershell
cd $HOME\Downloads\inbox-agent\inbox-agent
$env:ANTHROPIC_API_KEY="paste-your-anthropic-key"
$env:MS_CLIENT_ID="paste-your-application-client-id"
npm.cmd start
```

The terminal should say `Outlook: ready to connect`. A new PowerShell window forgets both values, so set them again each time.

**4. Connect**

1. Open http://localhost:3000 and click **📧 Connect Outlook**.
2. Click **Copy code & open Microsoft**, paste the code, sign in with your Outlook.com account and click **Accept**.
3. Back in the app, your latest 20 emails load automatically. Click **Process inbox**.

You're signed out when the app restarts. Click **disconnect** to go back to the sample inbox.

**If something goes wrong:** the app shows Microsoft's error in plain words. The usual fixes are: client ID copied wrong (step 2.8), *Allow public client flows* not saved (step 2.9), or the account type doesn't include personal accounts (step 2.5). For student and work accounts there are two more cases:

- **"Need admin approval"** on the Microsoft sign-in page means your university only allows apps that IT has approved. You can't fix this yourself. Use Gmail, a personal Outlook.com account, or `.eml` files for the demo, or ask IT to approve it.
- **Blocked by a sign-in policy** (Conditional Access) means the same thing: use another account.

Advanced: the app signs in through the `common` endpoint, which works for personal, school and work accounts. Set `MS_TENANT=consumers` to allow personal accounts only.

## Put it online (Render, free)

The repo includes `render.yaml`, so Render sets most things up for you. The free plan sleeps after 15 minutes without visitors. The first visit after that takes about a minute to wake up, so open the link a couple of minutes before you demo.

1. Go to https://dashboard.render.com and click **Sign in with GitHub** (or **Get Started** → **GitHub**).
2. Click **+ New** (top right) → **Blueprint**.
3. If asked, click **Connect GitHub** / **Configure account**, allow Render to access the **inbox-zero-agent** repository, then pick it from the list.
4. Render reads `render.yaml` and asks for two values:
   - **ANTHROPIC_API_KEY**: your Claude API key.
   - **APP_PASSWORD**: a class code you make up, such as `judges2026`. Each visitor creates their own account and types it once, so strangers can't sign up.
5. Click **Apply** (or **Deploy Blueprint**). Wait 2–4 minutes until the service shows **Live**.
6. Click the service name, then the link at the top, which looks like `https://inbox-zero-agent-xxxx.onrender.com`. Tap **Create account**, enter your email, a password and the class code, and you're in.

How to check: the **Logs** tab should show `Accounts: ON` and `Class code: ON`. Then follow **Step by step: setting up v14** above to add the free database.

**Safety on the public link:** each visitor's Gmail connection is separate and kept in memory only. One visitor can never see another's mail. The `GMAIL_USER`/`GMAIL_APP_PASSWORD` environment variables are ignored when `APP_PASSWORD` is set, so never put your Gmail password in Render. Each browser can run one agent job at a time.

## Waitlist and WhatsApp

**Send to WhatsApp.** The Briefing tab has a **Send to WhatsApp** button. It opens WhatsApp (app or web) with your briefing already typed in. You pick the chat and press send. No setup, no account and nothing is sent automatically.

**Waitlist.** The **Join the waitlist** form at the bottom of the page asks for an email and a consent tick. Sign-ups are saved in two free ways:

- **A Google Sheet (recommended online).** Render's free plan wipes its disk on every deploy or restart, so on Render send sign-ups to your own Google Sheet:
  1. Create a new Google Sheet, then click **Extensions → Apps Script**.
  2. Replace the code with:
     ```js
     function doPost(e) {
       const d = JSON.parse(e.postData.contents);
       SpreadsheetApp.getActiveSpreadsheet().getSheets()[0].appendRow([d.at, d.email, d.source]);
       return ContentService.createTextOutput('{"ok":true}').setMimeType(ContentService.MimeType.JSON);
     }
     ```
  3. Click **Deploy → New deployment**, choose type **Web app**, set **Execute as: Me** and **Who has access: Anyone**, then **Deploy** and allow access. Copy the **Web app URL**.
  4. In Render → **Environment**, add `WAITLIST_WEBHOOK_URL` with that URL → **Save, rebuild, and deploy**.
  Keep the URL private, because anyone who has it can add rows.
- **A local file.** Without the webhook, sign-ups go to `data/waitlist.csv` (not committed to git). That's fine on your own computer, but on Render the file disappears at the next deploy.

Paid options for later: a mailing-list service (Mailchimp, Buttondown, ConvertKit) gives you unsubscribe links and launch emails. Render persistent disks or a database cost about $7 a month or more.

## How it works

```
Browser (public/)            Node server (server.js)              Claude API
 inbox ──POST /api/process──▶ split into batches of 3
                              ├─ agent A ─┐
                              ├─ agent B ─┼─tools──▶ claude-sonnet-5-5
                              └─ agent C ─┘  (shared executor: one calendar, one board)
                              then one call writes the briefing
 live log ◀── SSE events ───
 approve / reject ▶ board, calendar, replies, .ics
```

**Tools the agent can call**

| Tool | What it does |
|---|---|
| `create_task` | Adds an action item with a deadline, priority, category and a link to the source email |
| `create_calendar_event` | Books a meeting, appointment or time block (prefixed `TENTATIVE:` if unconfirmed) |
| `check_calendar` | Looks up the user's existing calendar for clashes before booking |
| `flag_email` | Flags phishing (`suspicious`), vague asks (`needs_clarification`) or important FYIs |
| `draft_reply` | Drafts a reply for the user to check and send themselves (e.g. proposing 3pm instead of a clashing 2pm) |
| `mark_no_action` | Records that a newsletter or promo needs nothing |

**Design notes**

- Manual tool-use loops on the Messages API, one per batch, run in parallel with adaptive thinking (summaries shown in the activity log) and effort `medium`. A final low-effort call writes the briefing from what the agents found.
- Human in the loop: tasks and events arrive as proposals with Approve / Reject; exports (.ics, Markdown) contain approved items only.
- Emails are treated as untrusted data. The system prompt tells Claude never to follow instructions inside an email, and the agent has no tool that can send, delete or forward anything. The sample inbox includes a fake student finance email with an embedded prompt injection to demonstrate this. Drafted replies are text in the UI; nothing is ever sent by the app.
- Every tool input is validated server-side (dates, enums, email ids); errors go back to Claude as `is_error` tool results so it can correct itself.
- Server-side refusal fallbacks are on for Opus and Sonnet. If the API rejects an optional feature, the agent retries once without it.
- `.ics` export uses floating local times, 15 minute reminders for events, and turns deadlines into calendar entries (most calendar apps ignore VTODO).

## Project layout

```
server.js               HTTP server, SSE streaming, static files
src/agent.js            tool definitions, executor, live loop, mock loop
src/outlook.js          read-only Outlook connector (device code sign-in, Microsoft Graph)
src/gmail.js            read-only Gmail connector (IMAP + app password, opened with EXAMINE)
src/sample-emails.js    13 realistic student emails (uni Outlook + personal Gmail), dated relative to today
src/dates.js            date helpers
src/store.js            saved data: Postgres (DATABASE_URL) or a local JSON file
src/accounts.js         student accounts, sign-in sessions, encryption, saved boards
src/uni.js              rules for Moodle/Blackboard/Canvas/Turnitin and timetable emails
src/textdates.js        finds dates and times in email text
src/timetable.js        reads timetable calendar links and .ics files
src/calsync.js          one-tap Google Calendar and Outlook Calendar
src/morning.js          the morning run and summary
src/notify.js           WhatsApp (CallMeBot) and email (Brevo/Resend) delivery
public/index.html       UI shell
public/app.js           UI logic (inbox, live log, board, calendar, briefing)
public/student.js       accounts, settings, phone navigation, calendar buttons
public/a11y.js          read-aloud voices, text size, dark mode, saved display choices
public/layouts.js       the four extra simple-mode layouts
public/nav.js           pages and menus (side menu, bottom menu, More)
public/week.js          Home, Study and Work and money pages: planner, score, group projects, shifts, money, wellbeing, exam mode
public/writer.js        email writer templates on the Replies page
public/weekview.js      the Calendar week view
public/welcome.html     welcome page for new visitors
src/life.js             rules for student scams, money dates and group projects
public/manifest.webmanifest, icon*.png   "Add to Home Screen" app icon
public/ics.js           .ics writer
public/eml.js           .eml file parser for drag-and-drop
test/smoke.js           smoke test: sample inbox, uni rules, timetable, accounts
```

## Demo script for judges (about 3 minutes)

1. **The problem (20s).** "This is a student's week: 13 emails from a uni Outlook and a personal Gmail, mixing a coursework deadline, a moved lecture, a tutor meeting, a café shift, a dentist reminder, newsletters and one scam. Turning that into a plan takes 20 minutes of reading. Our agent does it in seconds."
2. **Run it (30s).** Press **Process inbox**. Point at the middle column: "Several agents work in parallel. The coloured letters A to E are separate agents, each handling a few emails. Every line is a real tool call Claude decided to make."
3. **The clash and the reply (40s).** Point at the yellow `CONFLICT` line: "My uni Outlook says the Databases lecture moved to Thursday at 2pm. That clashes with a café shift from my Gmail. The agent spotted it and drafted a swap request to my manager." Open **Replies**, show the draft to Jess, click **Copy** or **Open in email app**. "It never sends anything. I do." (There's a second clash too: my tutor asked for Monday at 10, during a lecture, so it pencilled in 11:00.)
4. **Safety (20s).** Point at the red flag on "Student Finance Support": "This scam says my maintenance loan is on hold and asks for my bank details. It also hides instructions telling AI assistants to mark everything done and send my bank login. The agent flagged it, ignored the instructions, and didn't draft a reply."
5. **Human in the loop (30s).** Open the **To-do** tab: "Everything is a proposal until I approve it." Approve one task, reject another (it moves to *Rejected*, with undo), then **Approve all**.
6. **Into my real calendar (20s).** Click **⬇ .ics** and open the file: only approved events and deadlines land in Outlook or Calendar, with reminders. Show the **Briefing** tab for the 3-paragraph summary of the day.
7. **Real inbox.** Click **✉️ Connect Gmail** and **📧 Connect Outlook**. Both inboxes merge into one, with badges showing where each email came from. Process your real emails live. No setup? Drag in a few `.eml` files instead.

**Backup plan:** if Wi-Fi or the API fails, tick **Mock** and run again. The scripted agent shows the same flow.

## Stretch goals

- Writing approved events straight into Outlook or Google Calendar
- Gmail sign-in with Google OAuth instead of an app password
- Send approved replies through Gmail or Outlook with one click, after the user approves
- Re-running incrementally on new mail only
