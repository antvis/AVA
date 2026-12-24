/** A model may wrap JSON in a code fence. Keep response fragments out of lifecycle errors. */
export function readVisualizationResponse(text: string): unknown {
  const raw = text
    .trim()
    .replace(/^```(?:json)?\s*|\s*```$/gi, '')
    .trim();
  if (/^none$/i.test(raw)) return 'none';
  try {
    return JSON.parse(raw);
  } catch {
    throw new SyntaxError('Expected a JSON visualization response');
  }
}
