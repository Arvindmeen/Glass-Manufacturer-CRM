/** Template-safe key: letters, digits, underscore. "Tender Title" → "tender_title". */
export const customKey = (k: string) =>
  k
    .trim()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
