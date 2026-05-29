/// [Browser JS] — DOM manipulation and rendering logic.
/// Uses standard DOM APIs (document, HTMLElement, etc.).

import { formatBytes, formatRatio, createBlobUrl, revokeBlobUrl } from './utils.js';

const resultsBody = document.getElementById('resultsBody');
const summaryBar = document.getElementById('summaryBar');
const decodeSizePanel = document.getElementById('decodeSizePanel');
const decodeSizeList = document.getElementById('decodeSizeList');

/**
 * Build a result row and its hidden detail row in the results table.
 */
export function createResultRow(id, file) {
    const tr = document.createElement('tr');
    tr.dataset.id = id;
    tr.innerHTML = `
        <td>${file.name}</td>
        <td>${formatBytes(file.size)}</td>
        <td class="wasm-cell">-</td>
        <td class="purejs-cell">-</td>
        <td class="browserjs-cell">-</td>
        <td class="status-cell status-pending">Venter</td>
    `;
    tr.addEventListener('click', () => toggleDetail(id));
    resultsBody.appendChild(tr);

    const detailTr = document.createElement('tr');
    detailTr.className = 'detail-row';
    detailTr.dataset.detailId = id;
    detailTr.innerHTML = `
        <td colspan="6" class="detail-cell">
            <div id="decodeInfo_${id}" style="margin-bottom: 10px; padding: 8px 12px; background: #fff3cd; border: 1px solid #ffeaa7; border-radius: 5px; font-size: 13px; color: #856404;">Afventer...</div>
            <div class="detail-grid">
                <div class="detail-column">
                    <h4>WASM</h4>
                    <div class="detail-stats" id="wasmDetail_${id}">Afventer...</div>
                    <div id="wasmDownload_${id}"></div>
                    <img id="wasmImg_${id}" alt="WASM" style="display:none; margin-top: 10px;" />
                </div>
                <div class="detail-column">
                    <h4>Pure JS</h4>
                    <div class="detail-stats" id="purejsDetail_${id}">Afventer...</div>
                    <div id="purejsDownload_${id}"></div>
                    <img id="purejsImg_${id}" alt="Pure JS" style="display:none; margin-top: 10px;" />
                </div>
                <div class="detail-column">
                    <h4>Browser JS</h4>
                    <div class="detail-stats" id="browserjsDetail_${id}">Afventer...</div>
                    <div id="browserjsDownload_${id}"></div>
                    <img id="browserjsImg_${id}" alt="Browser JS" style="display:none; margin-top: 10px;" />
                </div>
            </div>
        </td>
    `;
    resultsBody.appendChild(detailTr);
}

/**
 * Toggle visibility of a file's detail row.
 */
export function toggleDetail(id) {
    const detailRow = resultsBody.querySelector(`tr[data-detail-id="${id}"]`);
    if (detailRow) {
        detailRow.classList.toggle('active');
    }
}

/**
 * Format a table cell with compressed size, ratio and optional stats.
 */
function formatTimeWithStats(cell, data) {
    const time = Math.round(data.timeMs);
    if (data.stats) {
        cell.textContent = `${formatBytes(data.compressedSize)} (${formatRatio(data.originalSize || 0, data.compressedSize)}) — ${time} ms (±${Math.round(data.stats.stdDev)} ms)`;
    } else {
        cell.textContent = `${formatBytes(data.compressedSize)} (${formatRatio(data.originalSize || 0, data.compressedSize)}) — ${time} ms`;
    }
}

/**
 * Update a result row after the worker has returned data.
 */
export function updateRow(id, data) {
    const row = resultsBody.querySelector(`tr[data-id="${id}"]`);
    if (!row) return;

    const wasmCell = row.querySelector('.wasm-cell');
    const pureJsCell = row.querySelector('.purejs-cell');
    const browserJsCell = row.querySelector('.browserjs-cell');
    const statusCell = row.querySelector('.status-cell');

    if (data.success) {
        data.wasm.originalSize = data.originalSize;
        formatTimeWithStats(wasmCell, data.wasm);
        if (data.pureJs) {
            data.pureJs.originalSize = data.originalSize;
            formatTimeWithStats(pureJsCell, data.pureJs);
        } else {
            pureJsCell.innerHTML = '<span class="na">—</span>';
        }
        data.browserJs.originalSize = data.originalSize;
        formatTimeWithStats(browserJsCell, data.browserJs);
        statusCell.textContent = 'Færdig';
        statusCell.className = 'status-cell status-done';
    } else {
        wasmCell.textContent = 'Fejl';
        pureJsCell.textContent = 'Fejl';
        browserJsCell.textContent = 'Fejl';
        statusCell.textContent = data.error || 'Fejl';
        statusCell.className = 'status-cell status-error';
    }
}

/**
 * Build the HTML string for the detailed stats panel of a single method.
 */
function formatDetailStats(data, ratio) {
    let html = `
        <strong>Størrelse:</strong> ${formatBytes(data.compressedSize)}<br>
        <strong>Tid:</strong> ${Math.round(data.timeMs)} ms`;
    if (data.stats) {
        html += ` ± ${Math.round(data.stats.stdDev)} ms<br>
        <strong>Min:</strong> ${Math.round(data.stats.min)} ms<br>
        <strong>Max:</strong> ${Math.round(data.stats.max)} ms<br>
        <div class="stats-detail">Kørsler: ${data.stats.runs.map(t => Math.round(t) + ' ms').join(', ')}</div>`;
    } else {
        html += `<br>`;
    }
    html += `<strong>Sparet:</strong> ${ratio}`;
    return html;
}

/**
 * Update the detail panel (images, download links, stats) for a completed file.
 * @param {Map} downloadUrls — mutable map of id → { wasmUrl, pureJsUrl, browserJsUrl }
 */
export function updateDetail(id, data, fileName, mode, downloadUrls) {
    const wasmDetail = document.getElementById(`wasmDetail_${id}`);
    const pureJsDetail = document.getElementById(`purejsDetail_${id}`);
    const browserJsDetail = document.getElementById(`browserjsDetail_${id}`);
    const wasmDownloadDiv = document.getElementById(`wasmDownload_${id}`);
    const pureJsDownloadDiv = document.getElementById(`purejsDownload_${id}`);
    const browserJsDownloadDiv = document.getElementById(`browserjsDownload_${id}`);
    const wasmImg = document.getElementById(`wasmImg_${id}`);
    const pureJsImg = document.getElementById(`purejsImg_${id}`);
    const browserJsImg = document.getElementById(`browserjsImg_${id}`);
    const decodeInfo = document.getElementById(`decodeInfo_${id}`);

    const originalName = fileName.replace(/\.[^/.]+$/, '');

    if (!data.success) {
        if (decodeInfo) decodeInfo.textContent = 'Fejl under behandling';
        wasmDetail.textContent = 'Fejl: ' + (data.error || 'Ukendt fejl');
        pureJsDetail.textContent = 'Fejl: ' + (data.error || 'Ukendt fejl');
        browserJsDetail.textContent = 'Fejl: ' + (data.error || 'Ukendt fejl');
        return;
    }

    if (decodeInfo && data.decodeTimeMs !== undefined) {
        decodeInfo.innerHTML = `<strong>DNG-dekodning (WASM):</strong> ${Math.round(data.decodeTimeMs)} ms — denne tid er <em>ikke</em> inkluderet i komprimeringstiderne nedenfor.`;
    } else if (decodeInfo) {
        decodeInfo.style.display = 'none';
    }

    const wasmRatio = formatRatio(data.originalSize, data.wasm.compressedSize);
    const browserJsRatio = formatRatio(data.originalSize, data.browserJs.compressedSize);

    wasmDetail.innerHTML = formatDetailStats(data.wasm, wasmRatio);
    browserJsDetail.innerHTML = formatDetailStats(data.browserJs, browserJsRatio);

    if (data.pureJs) {
        const pureJsRatio = formatRatio(data.originalSize, data.pureJs.compressedSize);
        pureJsDetail.innerHTML = formatDetailStats(data.pureJs, pureJsRatio);
    } else {
        pureJsDetail.innerHTML = '<span class="na">Ikke kørt (slået fra)</span>';
    }

    // Revoke old URLs
    const oldUrls = downloadUrls.get(id);
    if (oldUrls) {
        revokeBlobUrl(oldUrls.wasmUrl);
        revokeBlobUrl(oldUrls.pureJsUrl);
        revokeBlobUrl(oldUrls.browserJsUrl);
    }

    const newUrls = {};

    if (mode === 'lossless') {
        newUrls.wasmUrl = createBlobUrl(data.wasm.compressedData, 'application/x-brotli');
        wasmDownloadDiv.innerHTML = `<a href="${newUrls.wasmUrl}" download="${originalName}.dng.br">Download .br</a>`;
        wasmImg.style.display = 'none';

        if (data.pureJs) {
            newUrls.pureJsUrl = createBlobUrl(data.pureJs.compressedData, 'application/gzip');
            pureJsDownloadDiv.innerHTML = `<a href="${newUrls.pureJsUrl}" download="${originalName}.dng.pako.gz">Download .gz</a>`;
            pureJsImg.style.display = 'none';
        } else {
            pureJsDownloadDiv.innerHTML = '';
            pureJsImg.style.display = 'none';
        }

        newUrls.browserJsUrl = createBlobUrl(data.browserJs.compressedData, 'application/gzip');
        browserJsDownloadDiv.innerHTML = `<a href="${newUrls.browserJsUrl}" download="${originalName}.dng.gz">Download .gz</a>`;
        browserJsImg.style.display = 'none';
    } else if (mode === 'png') {
        newUrls.wasmUrl = createBlobUrl(data.wasm.compressedData, 'image/png');
        wasmImg.src = newUrls.wasmUrl;
        wasmImg.style.display = 'block';
        wasmDownloadDiv.innerHTML = `<a href="${newUrls.wasmUrl}" download="${originalName}_wasm.png">Download PNG</a>`;

        if (data.pureJs) {
            newUrls.pureJsUrl = createBlobUrl(data.pureJs.compressedData, 'image/png');
            pureJsImg.src = newUrls.pureJsUrl;
            pureJsImg.style.display = 'block';
            pureJsDownloadDiv.innerHTML = `<a href="${newUrls.pureJsUrl}" download="${originalName}_purejs.png">Download PNG</a>`;
        } else {
            pureJsDownloadDiv.innerHTML = '';
            pureJsImg.style.display = 'none';
        }

        newUrls.browserJsUrl = createBlobUrl(data.browserJs.compressedData, 'image/png');
        browserJsImg.src = newUrls.browserJsUrl;
        browserJsImg.style.display = 'block';
        browserJsDownloadDiv.innerHTML = `<a href="${newUrls.browserJsUrl}" download="${originalName}_browserjs.png">Download PNG</a>`;
    } else {
        // lossy → JPEG
        newUrls.wasmUrl = createBlobUrl(data.wasm.compressedData, 'image/jpeg');
        wasmImg.src = newUrls.wasmUrl;
        wasmImg.style.display = 'block';
        wasmDownloadDiv.innerHTML = `<a href="${newUrls.wasmUrl}" download="${originalName}_wasm.jpg">Download JPEG</a>`;

        if (data.pureJs) {
            newUrls.pureJsUrl = createBlobUrl(data.pureJs.compressedData, 'image/jpeg');
            pureJsImg.src = newUrls.pureJsUrl;
            pureJsImg.style.display = 'block';
            pureJsDownloadDiv.innerHTML = `<a href="${newUrls.pureJsUrl}" download="${originalName}_purejs.jpg">Download JPEG</a>`;
        } else {
            pureJsDownloadDiv.innerHTML = '';
            pureJsImg.style.display = 'none';
        }

        newUrls.browserJsUrl = createBlobUrl(data.browserJs.compressedData, 'image/jpeg');
        browserJsImg.src = newUrls.browserJsUrl;
        browserJsImg.style.display = 'block';
        browserJsDownloadDiv.innerHTML = `<a href="${newUrls.browserJsUrl}" download="${originalName}_browserjs.jpg">Download JPEG</a>`;
    }

    downloadUrls.set(id, newUrls);
}

/**
 * Update the "Original → Decoded size" panel for lossy / PNG modes.
 */
export function updateDecodeSizePanel(filesQueue, decodeSizeMap) {
    decodeSizeList.innerHTML = '';
    const mode = document.querySelector('input[name="mode"]:checked')?.value || 'lossless';
    if (mode === 'lossless') {
        decodeSizePanel.style.display = 'none';
        return;
    }

    let hasContent = false;
    for (const entry of filesQueue) {
        const info = decodeSizeMap.get(entry.id);
        if (!info) continue;
        hasContent = true;

        const div = document.createElement('div');
        const original = formatBytes(info.originalSize);
        if (info.decodedRgbaSize !== undefined) {
            const decoded = formatBytes(info.decodedRgbaSize);
            const ratio = (info.decodedRgbaSize / info.originalSize).toFixed(1);
            div.innerHTML = `<strong>${entry.file.name}:</strong> ${original} → ${decoded} (×${ratio})`;
        } else {
            div.innerHTML = `<strong>${entry.file.name}:</strong> ${original} → <em>beregner...</em>`;
        }
        decodeSizeList.appendChild(div);
    }

    decodeSizePanel.style.display = hasContent ? 'block' : 'none';
}

/**
 * Recompute and render the summary bar across all finished files.
 */
export function updateSummary(resultsMap) {
    const done = Array.from(resultsMap.values()).filter(r => r.success);
    if (done.length === 0) {
        summaryBar.style.display = 'none';
        return;
    }

    const totalOriginal = done.reduce((s, r) => s + r.originalSize, 0);
    const totalWasm = done.reduce((s, r) => s + r.wasm.compressedSize, 0);
    const totalBrowserJs = done.reduce((s, r) => s + r.browserJs.compressedSize, 0);
    const avgWasmTime = done.reduce((s, r) => s + r.wasm.timeMs, 0) / done.length;
    const avgBrowserJsTime = done.reduce((s, r) => s + r.browserJs.timeMs, 0) / done.length;

    function formatSummaryTime(methodResults, avgTime) {
        if (methodResults.length > 0 && methodResults[0].stats) {
            const avgStdDev = methodResults.reduce((s, r) => s + (r.stats ? r.stats.stdDev : 0), 0) / methodResults.length;
            return `gns. ${Math.round(avgTime)} ms (±${Math.round(avgStdDev)} ms)`;
        }
        return `gns. ${Math.round(avgTime)} ms`;
    }

    const wasmResults = done.map(r => r.wasm);
    const browserJsResults = done.map(r => r.browserJs);

    let html = `
        <strong>Samlet (${done.length} filer):</strong>
        <span class="summary-item">Original: ${formatBytes(totalOriginal)}</span>
        <span class="summary-item">WASM: ${formatBytes(totalWasm)} (${formatRatio(totalOriginal, totalWasm)}) — ${formatSummaryTime(wasmResults, avgWasmTime)}</span>
        <span class="summary-item">Browser JS: ${formatBytes(totalBrowserJs)} (${formatRatio(totalOriginal, totalBrowserJs)}) — ${formatSummaryTime(browserJsResults, avgBrowserJsTime)}</span>
    `;

    const withPure = done.filter(r => r.pureJs);
    if (withPure.length > 0) {
        const totalPure = withPure.reduce((s, r) => s + r.pureJs.compressedSize, 0);
        const avgPureTime = withPure.reduce((s, r) => s + r.pureJs.timeMs, 0) / withPure.length;
        const pureJsResults = withPure.map(r => r.pureJs);
        html += `
            <span class="summary-item">Pure JS: ${formatBytes(totalPure)} (${formatRatio(totalOriginal, totalPure)}) — ${formatSummaryTime(pureJsResults, avgPureTime)}</span>
        `;
    }

    summaryBar.innerHTML = html;
    summaryBar.style.display = 'block';
}

/**
 * Clear all dynamically created rows from the results table.
 */
export function clearResultsTable() {
    resultsBody.innerHTML = '';
}
