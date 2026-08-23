# Day Planner

A free, personal web app for scheduling your day, tracking finances/health/schedule progress, and getting reminders — usable on your phone and computer from the same URL.

## How it works (and why it's free)

- **Hosting:** a static site on **GitHub Pages** (free forever for public repos).
- **Data sync across devices:** your data is stored as one JSON file inside a **private GitHub Gist** that only you can read/write, using a personal access token scoped to *just* gists. No database, no server, no monthly cost.
- **Reminders:** instead of a push-notification server (which isn't free to run reliably), the app hands scheduled tasks to your phone's own calendar app — via a "add to calendar" button (Google Calendar) or a downloadable `.ics` file (Apple/Outlook/anything else). Your calendar app's native notifications are free and rock-solid.
- **Charts:** rendered client-side with Chart.js from the tasks and daily log entries you enter.

You can also skip the sync setup entirely and use it on a single device — everything still works from your browser's local storage, you just won't see the same data on your phone and computer.

## One-time setup (about 5 minutes)

### 1. Put the app on GitHub Pages

1. Create a free GitHub account if you don't have one: https://github.com/signup
2. Create a new **public** repository (e.g. `day-planner`).
3. Upload all the files in this folder to that repository (drag-and-drop on the GitHub website works, or use `git push` if you're comfortable with git).
4. In the repo, go to **Settings → Pages**, set "Source" to your main branch (root), and save.
5. GitHub gives you a URL like `https://yourusername.github.io/day-planner/` — that's your app, on any device.

### 2. Create the private Gist that will hold your data

1. Go to https://gist.github.com/
2. Filename: `day-planner-data.json`
3. Content: `{}`
4. Click **Create secret gist** (secret = not listed publicly; still readable by anyone with the exact link and your token controls write access).
5. Copy the Gist ID from the URL — it's the string after your username, e.g. `https://gist.github.com/yourusername/3f1b2c...` → the Gist ID is `3f1b2c...`.

### 3. Create a personal access token (scoped to Gists only)

1. Go to https://github.com/settings/personal-access-tokens (fine-grained tokens).
2. Click **Generate new token**.
3. Under **Account permissions**, set **Gists**
