import { test, expect } from '@playwright/test';
import { writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

const DNG_FILE = 'Canon - EOS 7D Mark II - 16bit (3_2).dng';
const REPEAT_COUNT = 5;

const MODES = [
  { name: 'lossless', label: 'Lossless (Brotli)' },
  { name: 'lossy', label: 'JPEG', quality: 70 },
  { name: 'png', label: 'PNG' },
];

function resultsToCsv(allResults) {
  const header = [
    'mode',
    'method',
    'run',
    'time_ms',
    'compressed_size_bytes',
    'original_size_bytes',
    'mean_ms',
    'std_dev_ms',
    'min_ms',
    'max_ms',
  ].join(',');

  const rows = [];
  for (const result of allResults) {
    const mode = result.type.replace('compress_', '');
    const originalSize = result.originalSize;

    for (const method of ['wasm', 'pureJs', 'browserJs']) {
      const data = result[method];
      if (!data) continue;

      if (data.stats && data.stats.runs) {
        data.stats.runs.forEach((time, i) => {
          rows.push([
            mode,
            method,
            i + 1,
            time.toFixed(2),
            data.compressedSize,
            originalSize,
            data.timeMs.toFixed(2),
            data.stats.stdDev.toFixed(2),
            data.stats.min.toFixed(2),
            data.stats.max.toFixed(2),
          ].join(','));
        });
      } else {
        rows.push([
          mode,
          method,
          1,
          data.timeMs.toFixed(2),
          data.compressedSize,
          originalSize,
          data.timeMs.toFixed(2),
          '0',
          data.timeMs.toFixed(2),
          data.timeMs.toFixed(2),
        ].join(','));
      }
    }
  }

  return header + '\n' + rows.join('\n');
}

test.describe('WASM vs JS Komprimeringsbenchmark', () => {
  test('Kør alle komprimeringsmetoder og eksporter resultater', async ({ page }) => {
    await page.goto('/index.html');

    // Vent på at siden er loaded
    await expect(page.locator('h2')).toContainText('WASM vs JavaScript Komprimering');

    // Vælg DNG-fil
    const fileInput = page.locator('#fileInput');
    await fileInput.setInputFiles(join('..', DNG_FILE));

    // Vent på at filen er indlæst
    await expect(page.locator('#fileList')).toBeVisible();
    await expect(page.locator('#compressBtn')).toBeEnabled();

    const allResults = [];

    for (const mode of MODES) {
      test.info().annotations.push({ type: 'mode', description: mode.label });

      // Vælg komprimeringsmode
      await page.click(`input[value="${mode.name}"]`);

      // Sæt kvalitet hvis det er JPEG
      if (mode.quality) {
        await page.fill('#qualitySlider', String(mode.quality));
      }

      // Slå repeat til og sæt antal
      await page.check('#repeatMode');
      await page.fill('#repeatCount', String(REPEAT_COUNT));

      // Slå Pure JS til
      await page.check('#includePureJs');

      // Start komprimering
      await page.click('#compressBtn');

      // Vent på at alle filer er færdige
      await expect(page.locator('.status-done').first()).toBeVisible({ timeout: 120000 });

      // Hent resultater fra JavaScript-konteksten
      const results = await page.evaluate(() => window._allResults);
      allResults.push(...results);

      // Nulstil for næste mode
      await page.click('#clearBtn');
      await fileInput.setInputFiles(join('..', DNG_FILE));
      await expect(page.locator('#compressBtn')).toBeEnabled();
    }

    // Eksporter til CSV
    const csv = resultsToCsv(allResults);
    const outputPath = join(__dirname, '..', 'benchmark-results.csv');
    writeFileSync(outputPath, csv, 'utf-8');
    console.log(`Resultater eksporteret til: ${outputPath}`);

    // Print opsummering
    console.log('\n=== Benchmark Resultater ===\n');
    for (const result of allResults) {
      const mode = result.type.replace('compress_', '');
      console.log(`Mode: ${mode}`);

      for (const method of ['wasm', 'pureJs', 'browserJs']) {
        const data = result[method];
        if (!data) continue;
        const label = method === 'pureJs' ? 'Pure JS' : method === 'wasm' ? 'WASM' : 'Browser JS';
        if (data.stats) {
          console.log(`  ${label}: ${Math.round(data.timeMs)} ms ± ${Math.round(data.stats.stdDev)} ms (min: ${Math.round(data.stats.min)}, max: ${Math.round(data.stats.max)})`);
        } else {
          console.log(`  ${label}: ${Math.round(data.timeMs)} ms`);
        }
      }
      console.log('');
    }
  });
});
