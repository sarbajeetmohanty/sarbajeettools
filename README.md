# Hooksmith

Research a topic or script, write hooks and a script in your format, see the video behind each hook, and learn from retention graphs.

## Run

Needs Node 22.13 or newer. There is nothing to install.

```powershell
npm start
```

Open http://localhost:4600. On the first run, open http://localhost:4600/app and create the main admin using the
setup code shown in the terminal (also saved in `data/setup-code.txt`).

## Roles

| Role | Can do |
|---|---|
| Main admin | Everything: sub admins, permissions, plans, users, all hooks |
| Sub admin | Add hooks, edit their own, run unlimited. Optional: manage users, manage every hook |
| User | Run within the plan limit. Browse templates if the plan allows |

When saving hooks you choose **Everyone** (used for all runs) or **Admins only**.

## How a run works

1. Deep research plans collect Google and YouTube autocomplete searches and try Gemini live web search.
2. The audience, reach ladder, creative angles and reverse engineering are written.
3. 15 hooks are written. You choose how many come from the hook bank (saved hooks, each with its reference video), how many follow a format, and the rest are creative.
4. A script is written in the best saved format, a chosen format, a free structure, or skipped ("Hooks only").

## Adding hooks with reference videos

One hook per line. Put the link after the hook, or on the line below it:

```
Nobody tells you this about saving money | https://www.instagram.com/reel/XXXX/
```

Pasting a saved hook again with a link adds the link to it. YouTube, Instagram and TikTok links play inside the app.

## Formats

Under **Formats**, give a name and an example script (the description and reference video are optional) and choose
**Everyone** or **Admins only**. Users see the name, description and video, never your example.

## What works (learning loop)

After posting, open **What works** and add the script with a retention graph screenshot or the numbers. The review
shows where people left, why, and a rewrite. Lessons build a personal playbook that guides that person's next runs.
An admin can mark a review **Everyone's results** so its lessons guide all users. One review counts as one run.

## Reel transcripts

Under **Reel transcripts**, paste Instagram reel links (up to 40) and get the script with timestamps. Links are found
through Apify (one run per group of 6), then transcribed four at a time. View it with or without timestamps, in the
original language or as **Hinglish**, and copy it or download TXT, SRT, VTT or CSV. Finished transcripts are saved per
user; a link already transcribed is reused and costs nothing.

- With `GROQ_API_KEYS` set, Groq Whisper transcribes with exact timestamps and Hinglish is available.
- Without it, Gemini transcribes with approximate timestamps, and Hinglish is off.

## Settings (`.env`)

See `.env.example`. Keys are rotated automatically and models fall back when busy. Never commit `.env`.

## Prices and plan requests

Each plan has a rupee price and a dollar price (edit under **Plans**). Visitors in India see rupees, others see
dollars, and both can switch. Online payment is not connected: a user requests a plan from **Account** and an admin
approves it under **Team & users**.

## Before going live

1. **Gemini key:** use a paid key. Google's terms require paid services for users in the EEA, UK and Switzerland,
   and free-tier content may be used to improve Google's products. Paid use should also reduce slow, busy runs.
2. **Settings:** set `SITE_URL`, `CONTACT_EMAIL` and `LEGAL_NAME` in `.env`.
3. **Legal pages:** `public/privacy.html` and `public/terms.html` are drafts. Have a lawyer review them.
4. **Hosting:** serve over HTTPS and set `HOST=0.0.0.0` and `TRUST_PROXY=1`. Run one server instance only.
5. **Backups:** copy the `data` folder regularly. It holds the whole database.
6. **Payments:** connect a gateway (for example Razorpay for India and a global provider for other countries), then
   add a refund policy.
7. **Email:** email verification and "forgot password" are not built. An admin can reset a password.
8. **Name:** check that the brand name and domain are free to use. The link preview image (`public/img/og.png`) has
   the name drawn into it.
