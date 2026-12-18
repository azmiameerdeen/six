# Six

Your messaging services in one quiet home. Six is a small Linux desktop app that puts Discord, WhatsApp, Threads, Instagram, Teams, Telegram and Duck.ai side by side as compact tabs, and keeps them light on memory and CPU.

![Six home screen](docs/screenshot.png)

*The home screen, shown with sample data. Services you have not opened yet say "Open your space".*

## Services

| Service | Address | Notes |
|---|---|---|
| WhatsApp | web.whatsapp.com | Starts with Six and never sleeps |
| Telegram | web.telegram.org | Starts with Six and never sleeps; a **Latest ↓** button jumps to the newest messages |
| Teams | teams.microsoft.com | Microphone, camera and screen sharing for calls |
| Threads | threads.com | |
| Instagram | instagram.com | |
| Discord | discord.com | |
| Duck.ai | duck.ai | DuckDuckGo's AI chat |

Each service has its own saved login, kept separate from the others.

## Light on resources

- **Starts small.** Only WhatsApp and Telegram load at startup, including when Six starts hidden in the tray. The others load when you open them.
- **Pauses what you are not using.** A service you have not used for 5 minutes is paused: its page and drafts stay in memory, but background work stops.
- **Frees memory.** After 5 more minutes (10 in total) a paused service is closed to give its memory back. It reloads when you open it again, and you stay signed in.
- **Quicker when memory runs short.** If the system has less than about 2 GB of memory free, idle services are paused after 2 minutes and closed a minute later (3 in all), until more than about 2.5 GB is free again. When memory is fine, nothing changes.
- **Free memory on demand.** Each open service's card has a **Free memory** button. It reloads WhatsApp, Telegram, pinned services and the one you are in, and closes any other service completely. It asks first for Teams, Discord and anything playing sound, and it refuses while Teams is in a call or sharing.
- **Never closed:** WhatsApp, Telegram, services you set to **Keep awake**, services with a sign-in popup open, calls, and anything playing audio.
- **Capped cache.** Each service's web cache is limited to 256 MB.
- **Quiet in the tray.** Closing the window keeps Six running in the tray. Six stops refreshing its own screen while hidden.
- **Hardware video.** Video decoding and encoding run on the graphics chip through VA-API (on Intel, install `intel-media-va-driver`). If video glitches or shows black frames, add `"_hardwareVideo":false` to `~/.config/Six/settings.json` and restart Six.
- **A fresh look once after start.** Ten seconds after Six starts it reloads every open tab, once, because pages that come up at login can be half loaded before the network is ready. It skips a tab that is playing sound or in a Teams call. `"_startupRefresh":false` in `~/.config/Six/settings.json` turns it off.
- **Self-healing.** If an always-awake, pinned or open service crashes, Six restarts it, up to 3 times in 10 minutes.

The memory figure on the home screen is Six's real footprint: it uses the kernel's PSS numbers, which count memory shared between processes once. (A system monitor that adds up each process's resident memory shows a much bigger total, around 50% more.) Each open service's card also shows how much its page uses, and the same breakdown is written to `~/.config/Six/diagnostics.log` every 10 minutes, so you can see which service is growing.

## Notifications and sound

- With a service open, **Alerts on/off** controls its desktop notifications, and **Sound on / Muted** controls all of its audio, including call audio.
- The tray menu has **Pause all notifications**, **Mute all audio** and **Block ads and trackers**. A global setting overrides the per-service one.
- A paused or closed service cannot deliver notifications. Set a service to **Keep awake** if you need its alerts or calls.
- Some sites ask for a notification to stay on screen until you click it. Six removes that request and also closes such a notification after 5 seconds. Ordinary notifications are not touched.

## Ads, scrollbars and menus

- **Ad and tracker blocking.** Requests to known ad and tracking servers are blocked using [Peter Lowe's list](https://pgl.yoyo.org/adservers/) (bundled in `adblock-hosts.txt`, about 3,500 hosts). Pages you open are never blocked, only what they load. Switch it off from the tray menu. (YouTube Music is exempt unless its own ad switch is on.) The hosts blocked for each service are written to `~/.config/Six/adblock-blocked.txt`; if a page breaks, find its host there and remove it from `adblock-hosts.txt`.
- **Links open outside.** A link that leaves a service opens in your default browser, never in a Six window. Sign-in stays inside, because identity providers (Google, Microsoft, Apple, and Facebook's login pages) talk to the page that opened them, and so does the pass through a company's own login during a sign-in. A service's own pages stay in its tab, and so do Teams meeting links. Links that are not web addresses (`javascript:`, `file:`, `mailto:` and the like) are blocked. Connecting a third-party account from inside a chat app can therefore need doing in your browser.
- **Hidden scrollbars.** Scrollbars are hidden everywhere; scrolling with the wheel, touchpad and keyboard still works.
- **Right-click menu.** Spelling suggestions, open or copy a link, copy an image, and undo, redo, cut, copy, paste, paste as plain text and select all.

## Teams calls

Teams microphone, camera and speaker-selection permissions are allowed automatically on official Teams HTTPS addresses. Teams audio starts unmuted unless global mute is on. Nothing joins a call or switches on your camera by itself.

Screen sharing opens a chooser for the screen or window, with an **Include system audio** option. Linux audio capture and publishing into a Teams meeting still need a full test in a real meeting.

To avoid dropping a call, Six watches only whether a call is active (a yes or no from WebRTC and live media tracks, including muted ones). It does not read, record or send call contents. Teams stays awake during calls and sharing, and for 5 idle minutes after they end.

## Teams with a passkey on your phone

A passkey that lives on your phone signs you in through a "use your phone" screen (a QR code and Bluetooth). Brave and Chrome draw that screen themselves; Electron, which Six is built on, does not on Linux, so that sign-in cannot work inside Six. Two ways round it:

- Inside Six, Microsoft's sign-in pages (`login.microsoftonline.com` and its siblings) are told this browser has no passkey support, so they offer the Authenticator app or a password instead of waiting forever for a "security window" that never opens. Only those pages are changed. `"_teamsHidePasskeys":false` in `~/.config/Six/settings.json` turns this off. If your organization allows only passkeys, there is then nothing to offer inside Six; use the switch below.
- In Microsoft's sign-in page choose **Sign-in options** and use the Authenticator app (you type a number into the app) or a password, if your organization allows it. This works inside Six.
- Tick the tray switch **Teams: open in Brave (for passkey sign-in)**. The Teams card then opens Teams as its own window in Brave (or Chrome, or Chromium, in that order of preference; the default browser if none is installed) and uses that browser's own sign-in, where the phone passkey works. Teams is then outside Six, with no shared tab bar and none of its idle pausing, memory controls or notification settings. Ticking it closes Teams inside Six; it refuses while Teams is in a call or sharing.

## Sign-in, protected media and the diagnostics log

Six runs on [castlabs' Electron build](https://github.com/castlabs/electron-releases) (the `+wvcus` releases), which includes Widevine. No service in Six needs protected playback today, but the build is kept so one that does can work.

If something misbehaves, Six keeps a small local log in `~/.config/Six/diagnostics.log`: when a service was paused or closed for being idle, refused permissions, and a memory breakdown every 10 minutes. A service that played sound in the last 3 minutes is never paused for being idle, so the silent gap between songs cannot freeze it. The log stays on your laptop and is trimmed at 200 KB.

Google rejects sign-in from many embedded apps. On `accounts.google.com` and `accounts.youtube.com` Six presents a plain browser identity so the sign-in goes through.

## Install

Requires Linux (built and used on Ubuntu with GNOME and Wayland) and Node 22.12 or newer.

**For daily use (recommended).** This puts Six in your home folder, where it can update its own Electron:

```bash
npm install
node node_modules/electron/install.js
sudo ./setup-apparmor.sh      # one time: lets Six's Electron use Chromium's sandbox (see "Electron updates")
./install-user.sh --switch    # copies Six, Electron and the launcher, and adds or updates the app-menu entry
```

Then start Six from the app menu. Quit it from the tray first if an older copy is running, because two copies cannot share the same settings. `./install-user.sh` without `--switch` installs but leaves the menu alone, and `./install-user.sh --revert` points the menu and autostart back at a `/opt` copy.

**System-wide instead.** `install-update.sh` copies the app into `/opt/six-messenger` and keeps a small rollback copy of the previous files in a `.rollback-<date>` folder. Run it as your normal user; it asks for your password. This copy cannot update its own Electron without your password (see below).

**For development.** `npm test` runs the tests and `npm start` starts Six straight from this folder.

## Electron updates

Six runs on Electron, which is also the browser engine, so it needs regular security updates. Six checks castlabs' releases a minute after it starts, and then once a day.

**User install (recommended): fully automatic, always the newest stable build.** Six lives in `~/.local/share/six`, which it can write to.

- The newest **stable** build is followed, **new major versions included** (a pre-release is never installed). It is downloaded, checked against the SHA-256 that GitHub publishes for it, unpacked and test-run, all in the background with no prompt.
- It is used the next time Six starts. A notification says so (and warns when it is a new major version), and the tray menu has **Restart Six to use Electron X** if you want it now.
- If the new Electron crashes before Six has been running for 20 seconds, the launcher puts the previous one back, starts that instead, and remembers the bad version so it is not tried again.
- The build in use and the one before it are kept; older ones are removed. If a new build starts but something misbehaves, the tray item **Go back to Electron X…** restarts Six on the previous build and does not install the one you left again (a later build is still offered).

Set it up as described under **Install** above. The AppArmor rule it asks for is the same kind Ubuntu ships for Discord, Chrome and Brave: it only lets Electron under `~/.local/share/six/electron/` use user namespaces, which Chromium's sandbox needs, and restricts nothing else.

**System-wide (`/opt`) install: one click.** The root-owned copy cannot update itself, and only offers builds of the same major version. Six shows a dialog (or a notification and tray item when hidden); **Update now** asks for your password and `update-electron.sh` downloads, verifies and swaps in the build, keeping the previous one in `/opt/six-messenger/.electron-previous` (undo with `pkexec /opt/six-messenger/update-electron.sh rollback`).

To turn the check off, add `"_electronUpdateCheck":false` to `~/.config/Six/settings.json`. The check sends one request to GitHub's public API and nothing else.

## Security

- Service pages run in sandboxed renderers with context isolation and web security on, and have no Node access.
- Each service has its own stored session. Six never handles your passwords itself.
- Camera and microphone requests ask for approval (except on Teams addresses, above). Pages may write to the clipboard, so Copy buttons work, but they cannot read it. WhatsApp may ask to keep its offline data from being cleaned up. Other permissions are denied, and the first refusal for each service and site is noted in `~/.config/Six/diagnostics.log`.
- Sign-in windows open inside Six, in a sandbox that shares the service's session; every other link opens in your system browser (see **Links open outside**).
- Teams adds a small page script for call status, and every service gets one for notifications. They do nothing else.

## What is where

| File | Purpose |
|---|---|
| `main.js` | App window, tray, service views, sleeping and closing, permissions |
| `policy.js` | The service list and the sleep and close rules |
| `adblock.js`, `adblock-hosts.txt` | Ad and tracker blocking |
| `no-passkeys-preload.js` | Hides passkey support from Microsoft's sign-in pages inside Six |
| `browser-launch.js` | Opens a site as its own Brave or Chrome app window |
| `link-policy.js` | Which links stay in Six (sign-in, a service's own pages) and which open in the default browser |
| `notification-policy.js` | Notification, audio and popup rules, Google sign-in identity |
| `notification-preload.js`, `notification-sw-preload.js` | Auto-hide for notifications that stay on screen |
| `teams-call-preload.js`, `screen-sharing.js`, `media-policy.js` | Teams calls and screen sharing, and which pages may use the clipboard and persistent storage |
| `electron-update.js`, `self-update.js`, `six-launcher.sh` | Finds newer Electron builds, stages them silently, switches at start-up and rolls back on a crash |
| `install-user.sh`, `setup-apparmor.sh` | User install and its one-time AppArmor rule |
| `update-electron.sh`, `install-update.sh` | The `/opt` install: one-click Electron update, and the copy-into-`/opt` installer |
| `context-menu.js`, `content-style.js` | Right-click menu and page styling |
| `index.html`, `renderer.js`, `preload.js`, `style.css` | Six's own window: the tab bar and home screen |
| `memory.js` | Memory figures (PSS) for the home screen and the log |
| `service-views.js`, `rendering-priority.js`, `telegram-latest.js` | Showing and hiding service pages, background throttling, the Telegram **Latest** button |
| `*.test.js` | Tests, run with `npm test` |
