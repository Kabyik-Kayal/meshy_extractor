# Notes on Fixing Client-Side 3D Asset Extraction

If a browser can interactively render a full-resolution 3D model, no amount of client-side JavaScript or WebAssembly obfuscation will stop someone from saving that model. The only real choices come down to what you actually send over the wire and how much friction you want to add.

## What Actually Protects the Commercial Asset

### 1. Don't send the full-resolution mesh to public viewers
This is the only change that truly prevents someone from extracting the paid `.glb`:

- **Decimated web preview:** Keep the full-resolution mesh and high-res PBR textures in private storage behind authenticated downloads. For public share pages, generate a separate preview asset (lower triangle count and downscaled textures, e.g., ~50k faces and 1024px textures). Users can still orbit interactively, and anyone who extracts the preview only gets a lower-detail version.
- **Server-rendered preview (turntable video / image sequence / pixel streaming):** If even a decimated mesh is unacceptable, don't ship geometry to the client at all. The tradeoff is higher server cost and worse UX compared to native WebGL orbiting.

## What Is Worth Fixing on the Edge (Friction & Scraping)

### 2. Keep signed CDN URLs out of public SSR / RSC payloads
Right now, hitting a public share route with Next.js App Router headers (`RSC: 1`, `Accept: text/x-component`) from a cloud IP skips the HTML-focused Turnstile gate and returns the signed `api.meshy.ai` URL for `model.meshy`.

Two concrete fixes help cut down automated scraping:
- Do not embed signed asset URLs in the initial SSR or RSC flight payload; issue short-lived preview URLs from a separate endpoint after client verification succeeds.
- Apply WAF/Turnstile rules to `RSC: 1` requests too, not just `Accept: text/html` navigations.

*(This does not stop a real user in a browser, only automated scripts fetching share URLs directly.)*

## Why Common "Client-Side DRM" Suggestions Don't Actually Work

An earlier version of this file recommended ephemeral WebCrypto key exchange and streaming decrypted slices straight into WebGL vertex buffers. To be honest, neither solves the problem against a determined extractor:

- **Ephemeral WebCrypto keys** replace the static `"Meshy_Crypto_Key"` string, which stops trivial offline replay, **but** the browser still has to decrypt the model in memory before rendering it. Anyone controlling the client runtime can grab the unwrapped bytes right after decryption.
- **Direct-to-GPU buffer streaming** avoids assembling a single neat `.glb` buffer inside WASM memory, **but** WebGL/WebGPU callers still have to pass vertices, indices, and textures through browser APIs (`gl.bufferData`, `texImage2D`, etc.). Tools like RenderDoc, Spector.js, or simple JS API hooks can capture that geometry and reconstruct the mesh anyway.

## Summary

Treat `.meshy` encryption and `mesh_loader.wasm` strictly as light friction against casual inspection, not as DRM. Fix the `RSC: 1` edge gap if you want to slow down automated scrapers, and serve a decimated preview mesh (or pre-rendered preview) if the full-resolution `.glb` must stay off untrusted browsers.
