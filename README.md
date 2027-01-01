# Tesla Cloudbox

**English** | [ภาษาไทย](README.th.md)

Watch YouTube in the **Tesla web browser** while a Linux machine at home does the browsing. It streams picture and sound to the car over the internet and takes your touches back. No box or phone in the car, nothing to install in the car.

![YouTube on a Tesla Model 3 screen](docs/screenshots/car-watch.jpg)

> [!WARNING]
> **For passengers, or while parked.** The driver must never watch or operate the screen while driving. This project does not lock video while the car is moving. Follow the traffic laws of your country.

A personal project, not affiliated with Tesla, YouTube or Tailscale. The on-screen text is in Thai. To use a spare Android phone in the car instead, see [Tesla Android Box](https://github.com/thana19/tesla-android-box).

## Features

- **One tap to continue** the last video from where you left it
- **30 fps with sound in sync**: H.264 + Opus over a single HTTPS connection
- **Copes with a shaky connection**: adapts the bitrate (400-1200 kbps) and the sound buffer, reconnects by itself
- **Touch, scroll and type** with the car's own keyboard
- **Shortcuts** you can add, remove and reorder; each opens on the Cloudbox, or directly in the car's browser (for sites that need the microphone)
- **Pauses the video** when nobody has been watching for 30 seconds
- **6-digit PIN, once per device**; five wrong tries lock pairing for 15 minutes; forget all devices at once
- **The browser cannot reach your home network**: it runs behind its own firewall

## Screenshots

| Home in the car (night) | Home (day) |
|---|---|
| ![Home screen in the car](docs/screenshots/car-home.jpg) | ![Home screen by day](docs/screenshots/home-day.png) |

| PIN, first time only | Adding a shortcut |
|---|---|
| ![PIN screen](docs/screenshots/pin.png) | ![Adding a site](docs/screenshots/add-site.png) |

## Requirements

| Item | Details |
|---|---|
| Linux machine | Always on, with Docker and Compose. No GPU needed. In use on a Ryzen 5 notebook with 8 GB RAM (about 1-2 of 8 threads, 0.7 GB RAM); has also run on ARM64 |
| Home internet | A steady upload of more than 2 Mbps |
| Car | A Tesla with a web browser and its own data connection. **Tested only on a Model 3 Highland** |
| Tailscale account | [Funnel](https://tailscale.com/kb/1223/funnel) is the HTTPS entrance; no router ports to open |

The car uses roughly 0.5-0.6 GB per hour (calculated from the maximum bitrate).

## Usage

### 1. Install on the Linux machine

```sh
git clone https://github.com/thana19/tesla-cloudbox.git
cd tesla-cloudbox
cp deploy/.env.example deploy/.env      # machine name and memory limit
docker compose -f deploy/compose.yml build
docker compose -f deploy/compose.yml up -d
```

It now answers only on that machine, at http://localhost:18480. For a machine without a screen, use SSH from another computer:

```sh
ssh -N -L 18480:127.0.0.1:18480 <user>@<linux-machine>
```

### 2. Pair and sign in

Read your PIN:

```sh
docker exec tesla-cloudbox-box-1 cat /data/pairing.json
```

Open the page, enter the PIN, tap **เริ่ม** (Start) and sign in to YouTube if you like. Use a **separate Google account**: every paired device can use it.

### 3. Let the car in

```sh
docker compose -f deploy/compose.yml -f deploy/funnel.yml up -d
docker exec -it tesla-cloudbox-tunnel-1 tailscale up --hostname=cloudbox --accept-dns=false
docker exec -it tesla-cloudbox-tunnel-1 tailscale funnel --bg http://net:8080
```

The second command prints a Tailscale login link, the third your address, such as `https://cloudbox.<tailnet>.ts.net`. Both are needed only once.

> The address is open to the whole internet and only the PIN protects it. Keep both to yourself.

### 4. In the car

1. Open the address in the car's browser, enter the PIN once, and save it as a favourite.
2. Tap **เริ่ม** (Start) to continue YouTube, or a shortcut.
3. No sound yet? Tap **แตะเพื่อเปิดเสียง** (Tap for sound) in the bottom bar.
4. The bottom bar holds Home, Back, Search, Sound and Menu.

### Stop

```sh
docker compose -f deploy/compose.yml -f deploy/funnel.yml down
```

**Never add `-v`**: it deletes the sign-in, the pairings and the PIN.

## Deploying updates

**Try it first (UAT):** clone into another folder and, in `deploy/compose.yml`, change `name:`, the image name and port `18480` so that they do not clash with the real one. Build it and try it over SSH.

**The real one (PRD),** while nobody is watching:

```sh
docker tag tesla-cloudbox:dev tesla-cloudbox:previous   # to go back
git pull
docker compose -f deploy/compose.yml build
docker compose -f deploy/compose.yml -f deploy/funnel.yml up -d
```

Then reload the page in the car once.

**Start at boot** (systemd; the code must be in `~/tesla-cloudbox`):

```sh
sudo loginctl enable-linger $USER
sh deploy/autostart/install.sh
```

**Your own first shortcuts:** create `server/links.local.json` before building:

```json
[{ "id": "news", "name": "News", "url": "https://news.example.com/", "direct": false }]
```

## Measured results

Model 3 Highland on the car's own connection, the machine at home in Thailand:

| What | Result |
|---|---|
| 18.9 minutes of driving | median 30 fps, 11 sound cuts (0.58 per minute) |
| Another 12-minute drive | 30 fps, 0.75 sound cuts per minute, the picture stopped for over 2 s twice |
| Picture delay behind the home machine (parked) | about 0.9 s |

The latest fix for freezes after a network dropout has been tested in simulation, not yet measured on a drive.

## Limitations

- When the car's connection drops, the picture freezes; it resumes by itself afterwards
- One screen at a time; a new one replaces the old
- The picture is 960 px wide, less sharp than opening a site directly
- Copy-protected video (Netflix, Disney+ and so on) does not work, and no workaround is planned
- Sites opened through the Cloudbox cannot use a microphone, a camera or downloads

## How it works

```text
Car browser ── HTTPS / WebSocket ── Tailscale Funnel ── Cloudbox at home
  draws H.264 (WebCodecs)                                Chromium on a virtual display
  plays Opus                                             GStreamer captures picture + sound
  sends touches back ───────────────────────────────►    Chrome DevTools Protocol
```

**Tech stack:** Node.js, Chromium, GStreamer (x264 + Opus), Xvfb, PulseAudio, Docker, Tailscale Funnel. The web pages are plain JavaScript.

| Folder | Purpose |
|---|---|
| `server/` | Web and WebSocket server, PIN, shortcuts, resume, bitrate control |
| `browser/` | Controls Chromium |
| `media/` | Captures picture and sound |
| `web/home/` | Home screen, PIN screen, keyboard |
| `web/player/` | Picture, sound and touch in the car |
| `deploy/` | Docker, firewall, Funnel, start at boot |
| `docs/adr/` | Why the main decisions were made (in Thai) |

Tests: `npm install && npm test`

## Credits and license

[MIT](LICENSE). `web/player/` is adapted from [WebMirror](https://github.com/danyk20/WebMirror) by Daniel Košč ([MIT](web/player/LICENSE-webmirror.txt)). The Anuphan font is under the [OFL](web/home/fonts/OFL.txt).
