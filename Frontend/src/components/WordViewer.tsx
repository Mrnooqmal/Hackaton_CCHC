import { useEffect, useRef, useState } from 'react';
import PreviewStatus from './PreviewStatus';

const SAFE_LINK = /^(https?:|mailto:|tel:)/i;

const PAGE_STYLES = `
    .docx-wrapper { background: none !important; padding: 16px !important; }
    .docx-wrapper > section.docx { box-shadow: 0 1px 4px rgb(0 0 0 / 25%) !important; margin-bottom: 16px !important; color: #000; }
`;

function secureLinks(root: HTMLElement) {
    root.querySelectorAll('a').forEach((link) => {
        const href = link.getAttribute('href') ?? '';
        if (href.startsWith('#')) {
            link.addEventListener('click', (event) => {
                event.preventDefault();
                root.querySelector(`[id="${CSS.escape(href.slice(1))}"]`)?.scrollIntoView();
            });
        } else if (SAFE_LINK.test(href)) {
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
        } else {
            link.removeAttribute('href');
        }
    });
}

/** Mount with `key={url}`: the state belongs to a single file. */
export default function WordViewer({ url }: { url: string }) {
    const host = useRef<HTMLDivElement>(null);
    const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

    useEffect(() => {
        const element = host.current;
        if (!element) return;
        // Shadow DOM keeps the document styles and the app styles apart.
        const shadow = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
        const controller = new AbortController();
        let observer: ResizeObserver | null = null;

        (async () => {
            try {
                const [{ renderAsync }, response] = await Promise.all([
                    import('docx-preview'),
                    fetch(url, { signal: controller.signal }),
                ]);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const styles = document.createElement('div');
                const body = document.createElement('div');
                await renderAsync(await response.arrayBuffer(), body, styles, {
                    renderAltChunks: false,
                    useBase64URL: true,
                });
                if (controller.signal.aborted) return;
                secureLinks(body);
                const overrides = document.createElement('style');
                overrides.textContent = PAGE_STYLES;
                shadow.replaceChildren(styles, overrides, body);

                const fit = () => {
                    body.style.zoom = '1';
                    const pages = Array.from(body.querySelectorAll<HTMLElement>('section.docx'), (page) => page.offsetWidth);
                    const needed = Math.max(0, ...pages) + 32;
                    body.style.zoom = String(Math.min(1, element.clientWidth / needed));
                };
                observer = new ResizeObserver(fit);
                observer.observe(element);
                setStatus('ready');
            } catch (error) {
                if (controller.signal.aborted) return;
                console.error('Word preview failed:', error);
                setStatus('error');
            }
        })();

        return () => {
            controller.abort();
            observer?.disconnect();
        };
    }, [url]);

    return (
        <>
            {status !== 'ready' && <PreviewStatus status={status} errorText="No se pudo mostrar el documento. Puede estar dañado o protegido con contraseña." />}
            <div ref={host} className="word-viewer" hidden={status !== 'ready'} tabIndex={0} role="region" aria-label="Contenido del documento" />
        </>
    );
}
