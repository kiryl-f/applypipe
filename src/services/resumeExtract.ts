export class ResumeExtractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ResumeExtractError';
  }
}

const RESUME_MAX = 50_000;

export type PdfParser = (body: Buffer) => Promise<string>;

export async function parsePdfText(body: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(body));
  const extracted = await extractText(pdf, { mergePages: true });
  return extracted.text;
}

export async function extractResumeText(
  contentType: string,
  body: Buffer,
  parsePdf: PdfParser = parsePdfText
): Promise<string> {
  const type = contentType.split(';')[0].trim().toLowerCase();
  if (type === 'text/plain') {
    const text = body.toString('utf8').replace(/^\uFEFF/, '').trim();
    if (!text) throw new ResumeExtractError('The file is empty. Paste the CV text instead.');
    return clip(text);
  }
  if (type === 'application/pdf') {
    let text = '';
    try {
      text = (await parsePdf(body)).trim();
    } catch (err) {
      if (err instanceof ResumeExtractError) throw err;
      throw new ResumeExtractError('Could not read that PDF. Paste the CV text instead.');
    }
    if (!text) {
      throw new ResumeExtractError('This PDF has no extractable text. Paste the CV text instead.');
    }
    return clip(text);
  }
  throw new ResumeExtractError('Upload a PDF or a plain text file.');
}

function clip(text: string): string {
  return text.length > RESUME_MAX ? text.slice(0, RESUME_MAX) : text;
}
