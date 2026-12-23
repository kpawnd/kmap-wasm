// PNG export (html2canvas is fetched on first use) and toast notifications.

const HTML2CANVAS_URL = 'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.esm.js';
let html2canvasPromise = null;

export async function exportElementAsPNG(element, filename) {
    html2canvasPromise ??= import(HTML2CANVAS_URL).then(m => m.default);
    let html2canvas;
    try {
        html2canvas = await html2canvasPromise;
    } catch (err) {
        html2canvasPromise = null;
        throw new Error('Could not load the export library. Check your connection.');
    }
    const canvas = await html2canvas(element, {
        backgroundColor: getComputedStyle(document.body).backgroundColor,
        scale: Math.max(2, window.devicePixelRatio || 1),
        logging: false,
    });
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('The browser could not encode the image.');
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const ICONS = { success: '✓', error: '✗', info: 'ℹ', warning: '⚠' };

/** A short toast in the corner; clicking dismisses it. */
export function showNotification(message, type = 'success') {
    document.querySelectorAll('.toast').forEach(t => t.remove());
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    const icon = document.createElement('span');
    icon.className = 'toast-icon';
    icon.textContent = ICONS[type] ?? ICONS.info;
    const text = document.createElement('span');
    text.textContent = message;
    toast.append(icon, text);
    toast.addEventListener('click', () => toast.remove());
    document.body.append(toast);
    setTimeout(() => toast.classList.add('toast-out'), 2200);
    setTimeout(() => toast.remove(), 2600);
}
