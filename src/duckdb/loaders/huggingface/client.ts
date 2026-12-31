import { PageClient } from '../../util/page-client';

export class HuggingFaceError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'HuggingFaceError';
  }
}

export class HuggingFaceClient extends PageClient {
  protected readonly service = 'Hugging Face';
  protected readonly RequestError = HuggingFaceError;

  protected auth(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  forEachItem(path: '/models' | '/datasets', author: string, append: (item: unknown) => void): Promise<void> {
    const filters = { author, limit: '100', full: 'true' };
    return this.readPages(path, filters, append, (params) => {
      if (!params) return;
      for (const [key, expected] of Object.entries(filters)) {
        const values = params.getAll(key);
        if (values.length > 1 || (values.length && values[0] !== expected)) {
          throw new HuggingFaceError('Hugging Face pagination link changed the request filters.');
        }
      }
      const cursors = params.getAll('cursor');
      if (cursors.length !== 1 || !cursors[0].trim()) {
        throw new HuggingFaceError('Hugging Face pagination link must provide a single non-empty cursor.');
      }
      return ['cursor', cursors[0]];
    });
  }
}
