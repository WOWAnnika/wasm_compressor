/// [Browser JS] — Application bootstrapping, worker communication and state management.
///
/// Uses standard Web APIs: Worker, FileReader (via arrayBuffer), Blob URLs, DOM events.

import { formatBytes, revokeBlobUrl, nextId } from './utils.js';
import {
    createResultRow,
    updateRow,
    updateDetail,
    updateDecodeSizePanel,
    updateSummary,
    clearResultsTable,
} from './ui.js';

// ---------------------------------------------------------------------------
// DOM references
// ---------------------------------------------------------------------------

const fileInput = document.getElementById('fileInput');
const statusDiv = document.getElementById('status');
const compressBtn = document.getElementById('compressBtn');
const clearBtn = document.getElementById('clearBtn');
const includePureJsCheckbox = document.getElementById('includePureJs');
const repeatModeCheckbox = document.getElementById('repeatMode');
const repeatCountInput = document.getElementById('repeatCount');
const qualityControl = document.getElementById('qualityControl');
const qualitySlider = document.getElementById('qualitySlider');
const qualityValue = document.getElementById('qualityValue');
const brotliQualityControl = document.getElementById('brotliQualityControl');
const brotliQualitySlider = document.getElementById('brotliQualitySlider');
const brotliQualityValue = document.getElementById('brotliQualityValue');
const modeRadios = document.getElementsByName('mode');
const fileList = document.getElementById('fileList');
const fileListItems = document.getElementById('fileListItems');
const resultsTable = document.getElementById('resultsTable');
const summaryBar = document.getElementById('summaryBar');
const decodeSizePanel = document.getElementById('decodeSizePanel');

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let filesQueue = [];
let currentIndex = 0;
const resultsMap = new Map();
const downloadUrls = new Map();
const decodeSizeMap = new Map();

// Playwright access: all results are stored here
window._allResults = [];
window._lastResult = null;

// ---------------------------------------------------------------------------
// Worker
// ---------------------------------------------------------------------------

const worker = new Worker('src/worker.js', { type: 'module' });

worker.onmessage = (event) => {
    const data = event.data;
    const id = data.id;
    const fileEntry = filesQueue.find(f => f.id === id);

    if (!fileEntry) return;

    // Progress messages
    if (data.type === 'progress') {
        const row = document.querySelector(`#resultsTable tbody tr[data-id="${id}"]`);
        if (row) {
            const statusCell = row.querySelector('.status-cell');
            statusCell.textContent = `Gentagelse ${data.current}/${data.total}...`;
            statusCell.className = 'status-cell status-processing';
        }
        statusDiv.innerText = `Komprimerer ${currentIndex + 1} af ${filesQueue.length}: ${fileEntry.file.name} — gentagelse ${data.current}/${data.total}...`;
        return;
    }

    resultsMap.set(id, data);
    window._lastResult = data;
    window._allResults.push(data);

    const mode = getSelectedMode();
    updateRow(id, data);
    updateDetail(id, data, fileEntry.file.name, mode, downloadUrls);

    if (data.decodedRgbaSize !== undefined) {
        const existing = decodeSizeMap.get(id) || {};
        decodeSizeMap.set(id, {
            originalSize: existing.originalSize || data.originalSize,
            decodedRgbaSize: data.decodedRgbaSize,
        });
        updateDecodeSizePanel(filesQueue, decodeSizeMap);
    }

    updateSummary(resultsMap);

    currentIndex++;
    processNext();
};

worker.onerror = (err) => {
    console.error('[App] Worker-fejl:', err);
    statusDiv.innerText = 'Worker fejlede — se konsol for detaljer.';
    compressBtn.disabled = false;
    compressBtn.innerText = 'Start komprimering';
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getSelectedMode() {
    for (const radio of modeRadios) {
        if (radio.checked) return radio.value;
    }
    return 'lossless';
}

function updateControlsVisibility() {
    const mode = getSelectedMode();
    if (mode === 'lossy') {
        qualityControl.style.display = 'block';
        brotliQualityControl.style.display = 'none';
    } else if (mode === 'lossless') {
        qualityControl.style.display = 'none';
        brotliQualityControl.style.display = 'block';
    } else {
        qualityControl.style.display = 'none';
        brotliQualityControl.style.display = 'none';
    }
    updateDecodeSizePanel(filesQueue, decodeSizeMap);
}

function processNext() {
    if (currentIndex >= filesQueue.length) {
        compressBtn.disabled = false;
        compressBtn.innerText = 'Start komprimering';
        statusDiv.innerText = 'Alle filer færdige!';
        return;
    }

    const entry = filesQueue[currentIndex];
    const includePureJs = includePureJsCheckbox.checked;
    const repeatCount = repeatModeCheckbox.checked ? parseInt(repeatCountInput.value, 10) : 1;
    const repeatInfo = repeatCount > 1 ? ` (${repeatCount} gentagelser)` : '';
    statusDiv.innerText = `Komprimerer ${currentIndex + 1} af ${filesQueue.length}: ${entry.file.name}${repeatInfo}...`;

    const row = document.querySelector(`#resultsTable tbody tr[data-id="${entry.id}"]`);
    if (row) {
        const statusCell = row.querySelector('.status-cell');
        statusCell.textContent = 'Arbejder...';
        statusCell.className = 'status-cell status-processing';
    }

    const mode = getSelectedMode();
    const bufferCopy = entry.buffer.slice(0);

    try {
        if (mode === 'lossless') {
            const brotliQuality = parseInt(brotliQualitySlider.value, 10);
            worker.postMessage({
                id: entry.id,
                type: 'compress_lossless',
                data: bufferCopy,
                brotliQuality,
                includePureJs,
                repeatCount,
            }, [bufferCopy]);
        } else if (mode === 'png') {
            worker.postMessage({
                id: entry.id,
                type: 'compress_png',
                data: bufferCopy,
                includePureJs,
                repeatCount,
            }, [bufferCopy]);
        } else {
            const quality = parseInt(qualitySlider.value, 10);
            worker.postMessage({
                id: entry.id,
                type: 'compress_lossy',
                data: bufferCopy,
                quality,
                includePureJs,
                repeatCount,
            }, [bufferCopy]);
        }
    } catch (err) {
        console.error('[App] Fejl ved postMessage til worker:', err);
        statusDiv.innerText = `Fejl ved start af komprimering for ${entry.file.name}`;
        currentIndex++;
        processNext();
    }
}

function resetState() {
    filesQueue = [];
    resultsMap.clear();
    decodeSizeMap.clear();
    window._allResults = [];
    window._lastResult = null;
    downloadUrls.forEach((urls) => {
        revokeBlobUrl(urls.wasmUrl);
        revokeBlobUrl(urls.pureJsUrl);
        revokeBlobUrl(urls.browserJsUrl);
    });
    downloadUrls.clear();
    clearResultsTable();
    resultsTable.style.display = 'none';
    summaryBar.style.display = 'none';
    decodeSizePanel.style.display = 'none';
    fileListItems.innerHTML = '';
    fileList.style.display = 'none';
    clearBtn.style.display = 'none';
    statusDiv.innerText = 'Vælg filer for at starte.';
    fileInput.value = '';
}

// ---------------------------------------------------------------------------
// Event listeners
// ---------------------------------------------------------------------------

qualitySlider.addEventListener('input', (e) => {
    qualityValue.textContent = e.target.value;
});

brotliQualitySlider.addEventListener('input', (e) => {
    brotliQualityValue.textContent = e.target.value;
});

for (const radio of modeRadios) {
    radio.addEventListener('change', updateControlsVisibility);
}

fileInput.addEventListener('change', async (e) => {
    const selected = Array.from(e.target.files);
    if (selected.length === 0) return;

    resetState();

    fileListItems.innerHTML = '';
    for (const file of selected) {
        const li = document.createElement('li');
        li.textContent = `${file.name} (${formatBytes(file.size)})`;
        fileListItems.appendChild(li);
    }
    fileList.style.display = 'block';

    statusDiv.innerText = `Indlæser ${selected.length} filer...`;
    compressBtn.disabled = true;

    decodeSizeMap.clear();
    for (const file of selected) {
        try {
            const buffer = await file.arrayBuffer();
            const id = nextId();
            filesQueue.push({ id, file, buffer });
            decodeSizeMap.set(id, { originalSize: file.size });
            createResultRow(id, file);
        } catch (err) {
            console.error('[App] Fejl ved læsning af fil:', file.name, err);
            statusDiv.innerText = `Fejl ved læsning af ${file.name}`;
        }
    }

    updateDecodeSizePanel(filesQueue, decodeSizeMap);
    resultsTable.style.display = 'table';
    clearBtn.style.display = 'inline-block';
    statusDiv.innerText = `${filesQueue.length} filer klar. Klik "Start komprimering".`;
    compressBtn.disabled = false;
    currentIndex = 0;
});

compressBtn.addEventListener('click', () => {
    if (filesQueue.length === 0) return;
    compressBtn.disabled = true;
    compressBtn.innerText = 'Komprimerer...';
    currentIndex = 0;
    processNext();
});

clearBtn.addEventListener('click', resetState);

// Initial UI state
updateControlsVisibility();
