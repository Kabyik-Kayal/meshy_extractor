# Meshy 3D Model Extractor

![Client-side WebAssembly DRM breakdown cover](docs/assets/cover.jpg)

[![Live Demo](https://img.shields.io/badge/Demo-meshy--extractor.vercel.app-blue?style=flat)](https://meshy-extractor.vercel.app/)
[![Advisory](https://img.shields.io/badge/Fix_Guide-fix.md-orange?style=flat)](fix.md)
[![Writeup](https://img.shields.io/badge/Writeup-Medium-black?style=flat)](https://medium.com/@KabyikKayal/i-reverse-engineered-a-1-5b-ai-startups-3d-asset-loader-here-s-how-it-works-and-why-it-breaks-4361d804a6a6)
[![Node.js](https://img.shields.io/badge/Node.js-22.x-green.svg?style=flat)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat)](https://opensource.org/licenses/MIT)
[![Sponsor](https://img.shields.io/badge/Sponsor-GitHub_Sponsors-ea4aaa.svg?style=flat)](https://github.com/sponsors/Kabyik-Kayal)

Security research PoC, CLI, and browser-based WebAssembly viewer demonstrating how paywalled glTF 2.0 (`.glb`) 3D assets can be reconstructed from public Meshy AI share links because the full production mesh and decryption key are both delivered to the browser.

**Quick links:** [Live Demo](https://meshy-extractor.vercel.app) · [Remediation Advisory (`fix.md`)](fix.md) · [Full Writeup (Medium)](https://medium.com/@KabyikKayal/i-reverse-engineered-a-1-5b-ai-startups-3d-asset-loader-here-s-how-it-works-and-why-it-breaks-4361d804a6a6)

---

## Research Summary

While raw `.glb` downloads are paywalled on public share pages, the web viewer streams the full-resolution production asset inside an encrypted `.meshy` container and unpacks it locally via WebAssembly (`mesh_loader.wasm`).

Three core issues make client-side recovery straightforward:

1. **Next.js RSC edge bypass:** Public share URLs requested from cloud IPs with `Accept: text/html` hit Cloudflare Turnstile. Sending App Router prefetch headers (`RSC: 1`, `Accept: text/x-component`) returns the serialized payload containing the signed `api.meshy.ai` `.meshy` CDN URL directly. Stripping referral `utm_*` tracking parameters improves resolution reliability.
2. **Hardcoded client-side authorization:** `mesh_loader.wasm` requires `instance.authorize(hostname, timestamp, signature)`. That signature is computed locally in JavaScript using a static string (`"Meshy_Crypto_Key"`) with 64-bit FNV-1a hashing and a Murmur3 avalanche finalizer, so valid tokens can be generated offline.
3. **Full geometry unpacked in linear memory:** `processMeshyFile()` writes the complete glTF 2.0 binary and embedded PBR textures contiguously into WebAssembly linear memory rather than rendering a decimated web preview (e.g., a `9.06 MB` `.meshy` sample unpacks into a `21.82 MB` `.glb` in `0.76s` inside browser WASM).

![Client-side WASM obfuscation vs. dual-asset architecture](docs/assets/architecture.png)

### Disclosure Timeline

- **November 18, 2026:** Reported the findings and architectural remediation guide ([`fix.md`](fix.md)) to Meshy AI's security contact.
- **December 7, 2026:** Sent a follow-up after verifying the pipeline remained unchanged; received no reply.
- **December 26, 2026:** Public release updated at 38 days without a response.

---

## Demo & Production Engineering Notes

![Live browser WebAssembly decryption of the ISRO Astronaut model](docs/assets/demo.png)

Building the hosted viewer surfaced two practical runtime lessons:

- **V8 WebAssembly memory retention (Node.js):** Decrypting a single `73.9 MB` `.glb` inside the main Express thread on a `512 MB` container pinned Node RSS at `456 MB` because V8 does not eagerly return grown `WebAssembly.Memory` pages to the OS. The local server (`local-server.mjs`) isolates each decryption in a disposable `worker_threads` worker that writes to `os.tmpdir()` and terminates immediately to reclaim the entire isolate heap.
- **Origin bandwidth & abuse hardening (Vercel):** Streaming unpacked `.glb` files twice per visitor (preview + download) exhausted Render's `5 GB` free monthly cap. The Vercel deployment flips decryption into the user's browser: `/api/proxy-meshy` streams only the smaller compressed `.meshy` payload once behind a 5-minute HMAC-SHA256 token (`PROXY_SIGNING_SECRET`), same-origin checks (`Origin` / `Sec-Fetch-Site`), Vercel WAF rate limiting (`30 req / 300s` per IP across `/api/`), and managed Bot Protection (`Challenge`). One local `blob:` URL feeds both `<model-viewer>` and the `.glb` download.

---

## Features

- **Link Resolution**: Resolves both canonical URLs (`https://www.meshy.ai/3d-models/...`) and shortened links (`https://www.meshy.ai/s/...`).
- **In-Browser WebAssembly Decryption**: Decrypts `.meshy` binary containers directly in the user's browser using the Emscripten WebAssembly runtime (`public/vendor/mesh_loader.wasm`), cutting server bandwidth and allowing local `.meshy` uploads with zero network traffic.
- **Web Interface**: Browser-based UI with interactive 3D model inspection (via `<model-viewer>`) and local file upload support.
- **CLI Utility**: Command-line tool for headless model extraction and batch scripting.
- **REST API**: HTTP endpoints for metadata extraction, decryption, caching, and asset streaming.
- **Asset Preservation**: Preserves embedded geometry, UV layouts, and PBR textures (base color, metallic, roughness, and normal maps).

---

## Installation

### Prerequisites

- Node.js 20.0.0 or higher (22.x recommended; matches `package.json` `engines`)
- npm 9.0.0 or higher

### Setup

```bash
git clone https://github.com/Kabyik-Kayal/meshy_extractor.git
cd meshy_extractor
npm install
```

---

## Usage

### Web Interface

Start the local server:

```bash
npm start
```

Open `http://localhost:3000` in your browser.

### Command Line (CLI)

Extract a model directly using a share link:

```bash
node extract_meshy.mjs "https://www.meshy.ai/3d-models/Bullet-Rain-01a1e9b4-e914-77de-9458-b6625dea4cd6?utm_medium=referral-program&utm_source=meshy&utm_content=BBDLCQ&share_type=3d-models"
```

Save with a custom output filename:

```bash
node extract_meshy.mjs "https://www.meshy.ai/s/39mTE9" -o output_model.glb
```

Decrypt a previously downloaded `.meshy` file:

```bash
node extract_meshy.mjs path/to/model.meshy -o decrypted.glb
```

---

## API Reference

The Vercel serverless functions (`api/`) and local Express server (`local-server.mjs`) expose the following endpoints:

| Endpoint | Method | Parameters | Description |
|---|---|---|---|
| `/api/extract` | `POST` | `{ "url": string }` | Resolves a share link and returns title, task ID, thumbnail, and signed `.meshy` CDN URL. |
| `/api/proxy-meshy` | `GET` | `?modelUrl=...` | Streams the compressed `.meshy` payload from `api.meshy.ai` to the browser for client-side WASM decryption. |
| `/api/health` | `GET` | None | Returns service status and timestamp. |

When running the local Express server (`npm start`), the legacy server-side decryption routes (`/api/process`, `/api/download`, `/api/model-stream`, `/api/upload-decrypt`) also remain available.

---

## Technical Details

### Asset Delivery Mechanism

When viewing a model on Meshy, 3D assets are delivered inside an encrypted archive format with a `.meshy` extension rather than a plain `.glb` file.

1. **Metadata Hydration**:
   Public model pages load state via Next.js React Server Component (RSC) streams. The serialized state contains the signed CDN URL for the asset:
   ```text
   https://api.meshy.ai/misc/cdn-models/.../tasks/<TASK_ID>/output/model.meshy?sign=<TIMESTAMP>-<HMAC>
   ```

2. **Authorization Handshake**:
   The WebAssembly module (`mesh_loader.wasm`) requires an authorization signature before it permits decryption. The signature is derived from a 64-bit FNV-1a hash followed by a 64-bit Murmur3 avalanche finalizer using the internal key `"Meshy_Crypto_Key"`:

   ```javascript
   function computeSignature(hostname, timestamp) {
       let r = BigInt("14695981039346656037");
       const n = BigInt("1099511628211");
       const a = BigInt("0xFFFFFFFFFFFFFFFF");
       const key = "Meshy_Crypto_Key";
       const msg = `${hostname}:${timestamp}`;

       for (let i = 0; i < key.length; i++) {
           r ^= BigInt(key.charCodeAt(i));
           r = (r * n) & a;
       }
       for (let i = 0; i < msg.length; i++) {
           r ^= BigInt(msg.charCodeAt(i));
           r = (r * n) & a;
       }
       r ^= r >> BigInt(33);
       r = (r * BigInt("0xff51afd7ed558ccd")) & a;
       r ^= r >> BigInt(33);
       r = (r * BigInt("0xc4ceb9fe1a85ec53")) & a;
       r ^= r >> BigInt(33);
       return r.toString(16).padStart(16, "0");
   }
   ```

3. **Decryption**:
   Once authorized via `instance.authorize("www.meshy.ai", timestamp, signature)`, the module invokes `instance.processMeshyFile(buffer)`, returning the unpacked glTF 2.0 binary.

---

## Deployment

### Vercel (Recommended)

The project is structured for zero-config deployment on Vercel using serverless streaming functions (`api/`) paired with browser-side WebAssembly decryption (`public/browser-decrypter.js`):

1. Import this GitHub repository in the [Vercel Dashboard](https://vercel.com/new).
2. Keep the default **Framework Preset** (`Other`), empty **Build Command**, and default root/public settings (configured automatically via [`vercel.json`](vercel.json)).
3. Click **Deploy**.

This architecture streams only the smaller `.meshy` payload through `/api/proxy-meshy` and runs `.meshy` to `.glb` conversion inside the user's browser, avoiding serverless payload limits and minimizing origin bandwidth.

### Self-Hosted / Render

For persistent Node.js hosting:

1. Connect your repository as a Node web service (`render.yaml` is included).
2. Set **Build Command** to `npm install` and **Start Command** to `npm start`.

---

## Directory Layout

```
meshy_extractor/
├── api/
│   ├── extract.js             # Vercel serverless metadata extraction endpoint
│   ├── health.js              # Vercel health check endpoint
│   └── proxy-meshy.js         # Streaming proxy for compressed .meshy payloads
├── docs/
│   └── assets/                # Cover, live demo screenshot, and architecture diagram
├── lib/
│   ├── decrypter.mjs          # Node.js/CLI WASM runtime glue and crypto authorization
│   ├── extractor.mjs          # URL resolver, metadata parser, and CDN fetcher
│   └── meshy-proxy.mjs        # Shared CDN URL validator and upstream fetcher
├── public/
│   ├── vendor/
│   │   ├── mesh_loader.js     # Emscripten runtime module for browser
│   │   └── mesh_loader.wasm   # WebAssembly decryption binary
│   ├── index.html             # Web application markup
│   ├── style.css              # Stylesheet
│   ├── app.js                 # Client-side controller and 3D viewer binding
│   ├── browser-decrypter.js   # Browser WASM decryption wrapper
│   └── favicon.svg            # Application icon
├── extract_meshy.mjs          # Command-line interface
├── mesh_loader.js             # Root Emscripten runtime module (Node CLI/server)
├── mesh_loader.wasm           # Root WebAssembly binary (Node CLI/server)
├── local-server.mjs           # Local Express application and API routes
├── package.json               # Package configuration and dependencies
├── vercel.json                # Vercel serverless configuration
├── render.yaml                # Render deployment specification
└── README.md                  # Project documentation
```

---

## License

This project is licensed under the [MIT License](LICENSE).
