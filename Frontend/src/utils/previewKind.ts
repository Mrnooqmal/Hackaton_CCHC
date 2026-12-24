export type PreviewKind = 'pdf' | 'image' | 'spreadsheet' | 'word';

const KIND_BY_EXTENSION: Record<string, PreviewKind> = {
    pdf: 'pdf',
    jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image', bmp: 'image', svg: 'image',
    xls: 'spreadsheet', xlsx: 'spreadsheet',
    docx: 'word',
};

export const extensionOf = (name?: string | null): string =>
    (name?.split(/[?#]/)[0].split('/').pop()?.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();

/**
 * The stored file wins over the display name: a signed document keeps its
 * original name but is served as a stamped PDF, and some documents only have a
 * title, without extension.
 */
export function previewKindOf(url?: string | null, fileName?: string | null): PreviewKind | null {
    return KIND_BY_EXTENSION[extensionOf(url)] ?? KIND_BY_EXTENSION[extensionOf(fileName)] ?? null;
}
