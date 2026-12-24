document.addEventListener('DOMContentLoaded', () => {
  // DOM Elements
  const tabLinkBtn = document.getElementById('tabLinkBtn');
  const tabFileBtn = document.getElementById('tabFileBtn');
  const panelLink = document.getElementById('panelLink');
  const panelFile = document.getElementById('panelFile');

  const extractForm = document.getElementById('extractForm');
  const urlInput = document.getElementById('urlInput');
  const pasteBtn = document.getElementById('pasteBtn');
  const sampleBtn = document.getElementById('sampleBtn');
  const extractBtn = document.getElementById('extractBtn');

  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('fileInput');

  const pipelineCard = document.getElementById('pipelineCard');
  const pipelinePhase = document.getElementById('pipelinePhase');
  const step1 = document.getElementById('step1');
  const step2 = document.getElementById('step2');
  const step3 = document.getElementById('step3');
  const step4 = document.getElementById('step4');

  const errorBanner = document.getElementById('errorBanner');
  const errorMessage = document.getElementById('errorMessage');

  const resultCard = document.getElementById('resultCard');
  const modelThumb = document.getElementById('modelThumb');
  const modelTitle = document.getElementById('modelTitle');
  const modelTaskId = document.getElementById('modelTaskId');
  const modelSize = document.getElementById('modelSize');
  const modelTime = document.getElementById('modelTime');
  const downloadLink = document.getElementById('downloadLink');
  const resetBtn = document.getElementById('resetBtn');

  const modelViewer = document.getElementById('modelViewer');
  const viewportLoader = document.getElementById('viewportLoader');
  const viewportLoaderText = document.getElementById('viewportLoaderText');
  const viewportProgressFill = document.getElementById('viewportProgressFill');
  const viewportProgressPct = document.getElementById('viewportProgressPct');
  const toggleRotateBtn = document.getElementById('toggleRotateBtn');
  const rotateBtnLabel = document.getElementById('rotateBtnLabel');
  const fullscreenBtn = document.getElementById('fullscreenBtn');

  let currentBlobUrl = null;

  // Sample Meshy share URL
  const SAMPLE_URL = 'https://www.meshy.ai/s/vV2Ez7';

  // --- Tab Navigation ---
  tabLinkBtn.addEventListener('click', () => switchTab('link'));
  tabFileBtn.addEventListener('click', () => switchTab('file'));

  function switchTab(tab) {
    if (tab === 'link') {
      tabLinkBtn.classList.add('active');
      tabFileBtn.classList.remove('active');
      panelLink.classList.add('active');
      panelFile.classList.remove('active');
    } else {
      tabFileBtn.classList.add('active');
      tabLinkBtn.classList.remove('active');
      panelFile.classList.add('active');
      panelLink.classList.remove('active');
    }
    hideError();
  }

  // --- Paste from Clipboard ---
  if (pasteBtn && navigator.clipboard) {
    pasteBtn.addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          urlInput.value = text.trim();
          urlInput.focus();
        }
      } catch {
        urlInput.focus();
      }
    });
  }

  // --- Sample Link Shortcut ---
  if (sampleBtn) {
    sampleBtn.addEventListener('click', () => {
      urlInput.value = SAMPLE_URL;
      if (typeof extractForm.requestSubmit === 'function') {
        extractForm.requestSubmit();
      } else {
        extractForm.dispatchEvent(new Event('submit', { cancelable: true }));
      }
    });
  }

  function toSafeGlbFilename(rawTitle) {
    const cleaned = (rawTitle || 'meshy-model')
      .replace(/\.meshy$/i, '')
      .replace(/\.glb$/i, '')
      .replace(/[^a-zA-Z0-9_\-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'meshy-model';
    return `${cleaned}.glb`;
  }

  function setActiveBlobUrl(blob) {
    if (currentBlobUrl) {
      URL.revokeObjectURL(currentBlobUrl);
    }
    currentBlobUrl = URL.createObjectURL(blob);
    return currentBlobUrl;
  }

  async function fetchEncryptedMeshyBytes(metadata, onProgress) {
    const proxyUrl = metadata.proxyUrl || `/api/proxy-meshy?modelUrl=${encodeURIComponent(metadata.modelUrl)}&token=${encodeURIComponent(metadata.proxyToken || '')}`;
    const resp = await fetch(proxyUrl);

    if (!resp.ok) {
      const errData = await safeParseJson(resp);
      if (resp.status === 429) {
        throw new Error('Too many model downloads from this IP. Please wait a minute and try again.');
      }
      throw new Error(errData?.error || `Failed to fetch model container (HTTP ${resp.status}).`);
    }

    const totalBytes = Number(resp.headers.get('Content-Length')) || 0;
    if (!resp.body || typeof resp.body.getReader !== 'function') {
      const buf = await resp.arrayBuffer();
      return new Uint8Array(buf);
    }

    const reader = resp.body.getReader();
    const chunks = [];
    let receivedBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      receivedBytes += value.byteLength;
      if (typeof onProgress === 'function') {
        onProgress(receivedBytes, totalBytes);
      }
    }

    const combined = new Uint8Array(receivedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return combined;
  }

  function showDecryptedResult({ blob, byteLength, durationSec }, meta) {
    const blobUrl = setActiveBlobUrl(blob);
    setStepDone(step4);
    pipelinePhase.textContent = 'Complete';

    displayResult({
      title: meta.title,
      taskId: meta.taskId || null,
      previewUrl: meta.previewUrl || null,
      sizeFormatted: (byteLength / (1024 * 1024)).toFixed(2) + ' MB',
      decryptionTimeSec: durationSec.toFixed(2),
      downloadUrl: blobUrl,
      downloadFilename: toSafeGlbFilename(meta.title),
      streamUrl: blobUrl
    });
  }

  // --- Form Submit: Link Extraction ---
  extractForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawUrl = urlInput.value.trim();
    if (!rawUrl) return;

    hideError();
    resultCard.style.display = 'none';
    startPipeline();
    setExtractLoading(true);

    try {
      // Step 1: Resolve metadata
      setStepActive(step1, 'Resolving link & metadata...');
      const extractResult = await postJsonWithRetry('/api/extract', { url: rawUrl }, 'Failed to resolve share link.');
      setStepDone(step1);
      const metadata = extractResult.data;

      // Step 2: Stream compressed .meshy container through proxy
      setStepActive(step2, 'Downloading model container...');
      const step2Desc = step2.querySelector('.log-desc');
      const encryptedBytes = await fetchEncryptedMeshyBytes(metadata, (received, total) => {
        if (!step2Desc) return;
        const mbReceived = (received / (1024 * 1024)).toFixed(1);
        if (total > 0) {
          const mbTotal = (total / (1024 * 1024)).toFixed(1);
          const pct = Math.min(100, Math.round((received / total) * 100));
          step2Desc.textContent = `Downloading compressed .meshy (${mbReceived} / ${mbTotal} MB, ${pct}%)...`;
        } else {
          step2Desc.textContent = `Downloading compressed .meshy (${mbReceived} MB)...`;
        }
      });
      setStepDone(step2);

      // Step 3: Decrypt inside browser WebAssembly engine
      setStepActive(step3, 'Decrypting with browser WASM...');
      const { decryptMeshyInBrowser } = await import('/browser-decrypter.js');
      const decrypted = await decryptMeshyInBrowser(encryptedBytes);
      setStepDone(step3);

      // Step 4: Finalize local Blob URL for preview + download
      setStepActive(step4, 'Reconstructing 3D model...');
      showDecryptedResult(decrypted, metadata);

    } catch (err) {
      console.error(err);
      showError(err.message || 'An error occurred during extraction.');
      pipelineCard.style.display = 'none';
    } finally {
      setExtractLoading(false);
    }
  });

  // --- Local File Dropzone Decryption ---
  dropzone.addEventListener('click', () => fileInput.click());

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });

  dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('dragover');
  });

  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleLocalFileUpload(e.dataTransfer.files[0]);
    }
  });

  fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) {
      handleLocalFileUpload(e.target.files[0]);
    }
  });

  async function handleLocalFileUpload(file) {
    if (!file.name.toLowerCase().endsWith('.meshy')) {
      showError('Please upload a file with the .meshy extension.');
      return;
    }

    hideError();
    resultCard.style.display = 'none';
    startPipeline();
    setStepActive(step1, 'Reading local file...');
    step1.querySelector('.log-desc').textContent = `Reading local file: ${file.name}...`;

    try {
      const arrayBuffer = await file.arrayBuffer();
      setStepDone(step1);

      setStepActive(step3, 'Decrypting in browser...');
      step3.querySelector('.log-desc').textContent = 'Executing WebAssembly decrypter locally in browser...';
      const { decryptMeshyInBrowser } = await import('/browser-decrypter.js');
      const decrypted = await decryptMeshyInBrowser(arrayBuffer);
      setStepDone(step3);

      setStepActive(step4, 'Reconstructing model...');
      const baseName = file.name.replace(/\.meshy$/i, '');
      showDecryptedResult(decrypted, { title: baseName });

    } catch (err) {
      console.error(err);
      showError(err.message || 'Failed to decrypt local container.');
      pipelineCard.style.display = 'none';
    }
  }

  // --- Display Result Showcase ---
  function displayResult(data) {
    modelTitle.textContent = data.title || 'Meshy 3D Model';
    modelTaskId.textContent = data.taskId ? `Task ID: ${data.taskId}` : '';
    modelSize.textContent = data.sizeFormatted || '-- MB';
    modelTime.textContent = (data.decryptionTimeSec ? `${data.decryptionTimeSec}s` : '0.18s');

    if (data.previewUrl) {
      modelThumb.src = data.previewUrl;
      modelThumb.style.display = 'block';
    } else {
      modelThumb.style.display = 'none';
    }

    // Set download link
    downloadLink.href = data.downloadUrl;
    if (data.downloadFilename) {
      downloadLink.setAttribute('download', data.downloadFilename);
    } else {
      downloadLink.removeAttribute('download');
    }

    // Load 3D Viewport
    if (data.streamUrl) {
      showViewportLoader('Rendering 3D model...');
      modelViewer.src = data.streamUrl;
      modelViewer.setAttribute('alt', data.title || 'Decrypted 3D Asset');
    } else {
      hideViewportLoader();
    }

    pipelineCard.style.display = 'none';
    resultCard.style.display = 'block';

    // Smooth scroll to results
    resultCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // --- Reset View ---
  resetBtn.addEventListener('click', () => {
    resultCard.style.display = 'none';
    pipelineCard.style.display = 'none';
    urlInput.value = '';
    urlInput.focus();
    modelViewer.removeAttribute('src');
    hideViewportLoader();
    if (currentBlobUrl) {
      URL.revokeObjectURL(currentBlobUrl);
      currentBlobUrl = null;
    }
  });

  // --- 3D Viewport Loader & Controls ---
  function showViewportLoader(message) {
    if (!viewportLoader) return;
    if (viewportLoaderText) viewportLoaderText.textContent = message || 'Rendering 3D model...';
    if (viewportProgressFill) viewportProgressFill.style.width = '0%';
    if (viewportProgressPct) viewportProgressPct.textContent = '0%';
    viewportLoader.classList.remove('hidden');
  }

  function hideViewportLoader() {
    if (!viewportLoader) return;
    viewportLoader.classList.add('hidden');
  }

  modelViewer.addEventListener('progress', (e) => {
    const pct = Math.min(100, Math.round((e.detail?.totalProgress || 0) * 100));
    if (viewportProgressFill) viewportProgressFill.style.width = `${pct}%`;
    if (viewportProgressPct) viewportProgressPct.textContent = `${pct}%`;
    if (pct >= 100 && viewportLoaderText) {
      viewportLoaderText.textContent = 'Building WebGL scene...';
    }
  });

  modelViewer.addEventListener('load', () => {
    if (viewportProgressFill) viewportProgressFill.style.width = '100%';
    if (viewportProgressPct) viewportProgressPct.textContent = '100%';
    hideViewportLoader();
  });

  modelViewer.addEventListener('model-visibility', (e) => {
    if (e.detail?.visible) {
      hideViewportLoader();
    }
  });

  modelViewer.addEventListener('error', () => {
    if (modelViewer.getAttribute('src') && viewportLoaderText) {
      viewportLoaderText.textContent = '3D preview unavailable — use Download .GLB below.';
    }
  });

  toggleRotateBtn.addEventListener('click', () => {
    if (modelViewer.autoRotate) {
      modelViewer.autoRotate = false;
      rotateBtnLabel.textContent = 'Auto-Rotate';
    } else {
      modelViewer.autoRotate = true;
      rotateBtnLabel.textContent = 'Pause Spin';
    }
  });

  fullscreenBtn.addEventListener('click', () => {
    const viewportContainer = document.querySelector('.cad-viewport-housing');
    if (!document.fullscreenElement) {
      viewportContainer.requestFullscreen().catch(console.error);
    } else {
      document.exitFullscreen().catch(console.error);
    }
  });

  // --- Pipeline Status Helpers ---
  function startPipeline() {
    pipelineCard.style.display = 'block';
    pipelinePhase.textContent = 'Starting...';
    [step1, step2, step3, step4].forEach(s => {
      s.className = 'log-entry';
      s.querySelector('.log-status-indicator').textContent = s.id.replace('step', '');
    });
  }

  function setStepActive(stepEl, phaseText) {
    stepEl.className = 'log-entry active';
    stepEl.querySelector('.log-status-indicator').innerHTML = '<div class="mini-spinner"></div>';
    if (phaseText) {
      pipelinePhase.textContent = phaseText;
    }
  }

  function setStepDone(stepEl) {
    stepEl.className = 'log-entry done';
    stepEl.querySelector('.log-status-indicator').innerHTML = '✓';
  }

  function setExtractLoading(isLoading) {
    extractBtn.disabled = isLoading;
    const btnText = extractBtn.querySelector('.btn-text');
    if (isLoading) {
      btnText.textContent = 'Extracting...';
    } else {
      btnText.textContent = 'Extract Model';
    }
  }

  function showError(msg) {
    errorMessage.textContent = msg;
    errorBanner.style.display = 'flex';
  }

  function hideError() {
    errorBanner.style.display = 'none';
  }

  async function safeParseJson(resp) {
    const raw = await resp.text();
    if (!raw || !raw.trim()) {
      return null;
    }
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  async function postJsonWithRetry(endpoint, payload, fallbackError) {
    let lastError;
    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      let resp;
      try {
        resp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      } catch (networkErr) {
        lastError = new Error('Network error communicating with server. Please refresh and try again.');
        if (attempt < maxAttempts - 1) {
          if (pipelinePhase) pipelinePhase.textContent = 'Reconnecting to server...';
          await delay(1500 * (attempt + 1));
          continue;
        }
        throw lastError;
      }

      const parsed = await safeParseJson(resp);
      if (resp.ok && parsed && parsed.success) {
        return parsed;
      }

      if (parsed && parsed.error) {
        throw new Error(parsed.error);
      }

      if (resp.status === 429) {
        throw new Error('Too many extraction requests from this IP. Please wait a minute and try again.');
      }

      if (resp.status === 403) {
        throw new Error('Request blocked by security verification. Please refresh the page and try again.');
      }

      const isTransient = !parsed && (resp.status >= 502 && resp.status <= 504 || resp.status === 200);
      lastError = new Error(
        !parsed
          ? `Server returned an empty or invalid response (HTTP ${resp.status}). The model may be too large or the server restarted.`
          : fallbackError
      );

      if (attempt < maxAttempts - 1 && isTransient) {
        if (pipelinePhase) pipelinePhase.textContent = 'Server waking up, retrying...';
        await delay(1500 * (attempt + 1));
        continue;
      }
      throw lastError;
    }
    throw lastError;
  }

  function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
});
