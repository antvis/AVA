import { isDeepStrictEqual } from 'node:util';
import { discover, kinds } from './discover.mjs';

export const workflow = 'ava-insights/v1';
function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}
function fields(object, allowed, label) {
  requireValue(object && typeof object === 'object' && !Array.isArray(object), 'Invalid ' + label);
  for (const key of Object.keys(object)) requireValue(allowed.includes(key), 'Unknown ' + label + ' field: ' + key);
}

function answers(item, question) {
  return (
    question.inputs.includes(item.id.split('.')[0]) &&
    (question.kinds ? question.kinds.includes(item.kind) : item.kind !== 'observed-range')
  );
}

function availablePlan(plan, available) {
  fields(plan, ['title', 'language', 'focus', 'primaryInput', 'inputs', 'questions'], 'plan');
  requireValue(Array.isArray(plan.inputs), 'Supply plan.inputs');
  for (const input of plan.inputs) {
    fields(
      input,
      [
        'id',
        'queryId',
        'metric',
        'mode',
        'unit',
        'period',
        'periodOrder',
        'group',
        'value',
        'numerator',
        'denominator',
        'compare',
        'column',
        'scope',
        'materialChange',
        'scenarios',
      ],
      'input'
    );
  }
  if (plan.primaryInput !== undefined) {
    requireValue(
      plan.inputs.some((input) => input.id === plan.primaryInput),
      'primaryInput must name a measured input.'
    );
  }
  const scan = discover(plan, available);
  const questions = plan.questions === undefined ? [] : plan.questions;
  requireValue(Array.isArray(questions), 'Supply plan.questions as an array.');
  const inputIds = new Set(plan.inputs.map((input) => input.id));
  const questionIds = new Set();
  for (const question of questions) {
    fields(question, ['id', 'text', 'inputs', 'kinds'], 'question');
    requireValue(
      typeof question.id === 'string' && /^[a-z][a-z0-9_-]*$/.test(question.id) && !questionIds.has(question.id),
      'Supply a unique lowercase question id.'
    );
    questionIds.add(question.id);
    requireValue(typeof question.text === 'string' && question.text.trim(), 'Write the question for ' + question.id);
    requireValue(
      Array.isArray(question.inputs) && question.inputs.every((id) => inputIds.has(id)),
      'Use measured input IDs for question ' + question.id
    );
    requireValue(
      question.kinds === undefined ||
        (Array.isArray(question.kinds) &&
          question.kinds.length &&
          question.kinds.every((kind) => kinds.includes(kind))),
      'Use known finding kinds for question ' + question.id
    );
  }
  return { ...scan, questions };
}

export function createDraft(plan, available) {
  const scan = availablePlan(plan, available);
  const selected = [],
    charts = new Set(),
    claims = new Set();
  // Editorial priority is distinct from the detector scores. Keep corroborating sources in ranked.
  const primary = scan.findings.find(
    (item) =>
      item.id.split('.')[0] === plan.primaryInput &&
      item.kind !== 'observed-range' &&
      (!scan.questions.length || scan.questions.some((question) => answers(item, question)))
  );
  function add(item) {
    const signature = JSON.stringify(item.figure);
    if (charts.has(signature) || claims.has(item.claim)) return false;
    charts.add(signature);
    claims.add(item.claim);
    selected.push(item);
    return true;
  }
  if (primary) add(primary);
  if (scan.questions.length) {
    for (const question of scan.questions) {
      if (selected.some((item) => answers(item, question))) continue;
      scan.findings.some((item) => answers(item, question) && add(item));
    }
  } else {
    for (const item of scan.findings) {
      add(item);
      if (selected.length === 3) break;
    }
  }
  const sections = selected.map((item) => ({ findingId: item.id, claim: item.claim }));
  return { workflow, plan, fingerprint: scan.fingerprint, coverage: scan.coverage, ranked: scan.ranked, sections };
}

// Narrative that adds a new claim must quote a recorded result and pass a named
// Boolean assertion. Both queries remain available in the exported evidence.
function resolveNote(note, available, baseQuery) {
  fields(note, ['text', 'queryId', 'field', 'rowIndex', 'checkQueryId', 'checkField', 'checkRowIndex'], 'note');
  function read(id, field, row = 0) {
    const q = available.get(id);
    requireValue(
      q && q.datasetId === baseQuery.datasetId && !q.result.truncated,
      'Note requires complete evidence from the input session: ' + id
    );
    requireValue(
      Number.isSafeInteger(row) && row >= 0 && q.result.schema.some((c) => c.name === field) && q.result.data[row],
      'Missing note field or row: ' + field
    );
    return q.result.data[row][field];
  }
  requireValue(
    typeof note.text === 'string' && note.text.trim() && note.text === read(note.queryId, note.field, note.rowIndex),
    'Edited or unsupported note text'
  );
  requireValue(
    read(note.checkQueryId, note.checkField, note.checkRowIndex) === true,
    'Note assertion did not return true: ' + note.checkField
  );
  return note.text;
}

export function verifyDraft(draft, available) {
  fields(draft, ['workflow', 'plan', 'fingerprint', 'coverage', 'ranked', 'sections', 'unanswered'], 'draft');
  requireValue(draft.workflow === workflow, 'Unsupported discovery draft version.');
  const scan = availablePlan(draft.plan, available);
  requireValue(scan.fingerprint === draft.fingerprint, 'The analysis plan changed. Run discover again.');
  requireValue(
    isDeepStrictEqual(draft.coverage, scan.coverage) && isDeepStrictEqual(draft.ranked, scan.ranked),
    'The candidate catalog or coverage differs from the recomputed evidence. Run discover again.'
  );
  const lookup = new Map(scan.findings.map((f) => [f.id, f])),
    seen = new Set(),
    sources = new Set(draft.plan.inputs.map((i) => i.queryId));
  requireValue(
    Array.isArray(draft.sections) && draft.sections.length,
    'No findings selected. Check coverage or revise the analysis scope.'
  );
  const selected = draft.sections.map((section) => {
    fields(section, ['findingId', 'claim', 'notes', 'headlineNote', 'showFollowUp'], 'section');
    const item = lookup.get(section.findingId);
    requireValue(item && !seen.has(item.id), 'Unknown or duplicate finding: ' + section.findingId);
    requireValue(section.claim === item.claim, 'Draft claim differs from recomputed evidence: ' + item.id);
    seen.add(item.id);
    requireValue(
      section.showFollowUp === undefined || typeof section.showFollowUp === 'boolean',
      'showFollowUp must be Boolean.'
    );
    const notes = section.notes ?? [];
    requireValue(Array.isArray(notes), 'notes must be an array.');
    const checkedNotes = notes.map((note) => {
      const text = resolveNote(note, available, available.get(item.queryId));
      sources.add(note.queryId);
      sources.add(note.checkQueryId);
      return text;
    });
    const headlineNote = section.headlineNote;
    if (headlineNote !== undefined) {
      requireValue(
        Number.isSafeInteger(headlineNote) && headlineNote >= 0 && headlineNote < checkedNotes.length,
        'headlineNote must refer to a checked note in this section.'
      );
    }
    return {
      ...item,
      headline: checkedNotes[headlineNote] ?? item.claim,
      notes: checkedNotes.filter((_, i) => i !== headlineNote),
      openQuestion: section.showFollowUp ?? checkedNotes.length === 0,
    };
  });
  const unanswered = draft.unanswered === undefined ? {} : draft.unanswered;
  fields(
    unanswered,
    scan.questions.map(({ id }) => id),
    'unanswered questions'
  );
  const questions = scan.questions.map(({ id, text, ...selection }) => {
    const findingIds = selected.filter((item) => answers(item, selection)).map((item) => item.id);
    if (Object.hasOwn(unanswered, id)) {
      const limitation = unanswered[id];
      requireValue(
        typeof limitation === 'string' && limitation.trim() && !findingIds.length,
        'Invalid limitation for ' + id
      );
      return { id, text, findingIds, limitation };
    }
    return { id, text, findingIds };
  });
  const missing = questions.filter((question) => !question.findingIds.length && !question.limitation);
  requireValue(!missing.length, 'Select evidence or state a limitation for: ' + missing.map(({ id }) => id).join(', '));
  return { selected, queries: [...sources].map((id) => available.get(id)), coverage: scan.coverage, questions };
}
