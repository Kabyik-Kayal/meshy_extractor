# Meshy 3D Delivery Notes (Archived Writeup)

![Wireframe to textured 3D mesh illustration](docs/assets/cover.jpg)

[![Notes](https://img.shields.io/badge/Notes-fix.md-orange?style=flat)](fix.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat)](https://opensource.org/licenses/MIT)
[![Sponsor](https://img.shields.io/badge/Sponsor-GitHub_Sponsors-ea4aaa.svg?style=flat)](https://github.com/sponsors/Kabyik-Kayal)

> **Notice (December 30, 2026):** Following a request from Meshy LLC, this repository no longer includes Meshy viewer binaries (`mesh_loader.wasm`, `mesh_loader.js`), decryption keys, signature routines, or any code/hosted demo for downloading or exporting Meshy assets. Git history has been rewritten and the Vercel demo (`meshy-extractor.vercel.app`) has been taken down.
>
> This repository remains public purely as a general technical writeup and architectural notes on web 3D asset delivery and WebAssembly runtime behavior.

---

## Summary of Findings (General Terms)

When a platform lets browsers interactively render full-resolution 3D models while gating direct downloads behind a subscription, client-side obfuscation alone cannot prevent local access to the rendered geometry.

During November 2026, I examined the general delivery flow on public Meshy share pages and shared remediation notes ([`fix.md`](fix.md)) with Meshy's team:

1. **Client-side WebAssembly obfuscation:** The browser viewer loaded a WebAssembly module that checked a signature derived client-side from a static value and unpacked the full-resolution glTF geometry and PBR textures into client linear memory rather than serving a lower-detail preview asset. Because both the decoder and authorization inputs live on the client, this acts as friction rather than real access control.
2. **Next.js RSC edge-routing gap:** Standard HTML navigations (`Accept: text/html`) from cloud IPs encountered Turnstile verification, whereas Next.js App Router prefetch requests (`RSC: 1`, `Accept: text/x-component`) returned serialized flight state including signed CDN links.

![Client-side WASM obfuscation vs. dual-asset architecture](docs/assets/architecture.png)

## Why This Repo Still Exists

Two general engineering lessons documented while analyzing web 3D WASM delivery remain useful even without the original code:

- **V8 holds onto grown `WebAssembly.Memory` in Node.js:** Running a large Emscripten WASM decode (`~74 MB` output) inside a main Express thread on a `512 MB` container pinned Node RSS at `456 MB` even after clearing JS references. Isolating each job in a disposable `worker_threads` worker that exits immediately destroys the V8 isolate and returns the memory to the OS right away.
- **Bandwidth impact of server-side binary processing:** Transferring unpacked multi-tens-of-MB binaries twice per visitor (preview + download) quickly exhausts free-tier egress limits compared with processing compressed payloads once on the client.

See [`fix.md`](fix.md) for the full architectural notes on dual-asset preview decimation, SSR/RSC payload hygiene, and why common client-side DRM proposals fall short against browser/WebGL inspection.

---

## Timeline

- **November 18, 2026:** Sent initial report and remediation notes (`fix.md`) to Meshy.
- **December 7, 2026:** Sent follow-up email.
- **December 28–30, 2026:** Received substantive response from Meshy LLC confirming `fix.md` was forwarded to engineering and requesting removal of viewer binaries, decryption key/code, commit history, and the live demo.
- **December 30, 2026:** Removed all requested files, key material, extraction code, git history, and the hosted Vercel demo, keeping this repository strictly as documentation.

---

## License

MIT License. See [LICENSE](LICENSE).
