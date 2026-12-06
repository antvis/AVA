/**
 * Evidence-driven SQL analysis loop:
 *
 * [EXPLORE] queries the database to verify unknown values, formats, and relationships.
 * [REFINE] turns observations or errors into a corrected understanding and query plan.
 * [SQL] produces one candidate answer query, which the runtime translates and executes.
 * [CONFIRM] checks the executed result against the original question before returning it.
 *
 * Every action and runtime observation is fed into the next step; a step limit and one
 * final SQL attempt keep the loop bounded.
 */
import { generateText } from 'ai';

import { buildLanguageInstruction } from '../util/language';
import { languageModel } from '../util/model';
import { stringifyDataModel } from '../util/data-model';
import { AnalysisEvent, AnalysisEventType, eventPair } from '../event';
import { serializeError } from '../util/error';
import { throwIfAborted } from '../util/abort';

import type { LanguageModelUsage } from 'ai';
import type { AnalysisStrategy, QueryLanguage, ExecutionResult } from '../types';
import type { SerializedError } from '../util/error';

const DEFAULT_MAX_STEPS = 12;

function codeBlocks(response: string): string[] {
  return [...response.matchAll(/^[ \t]*```[^\r\n`]*\r?\n([\s\S]*?)^[ \t]*```[ \t]*\r?$/gm)].map((match) =>
    match[1].trim()
  );
}

function loopPrompt(language: QueryLanguage, includeSummary: boolean, rules: string): string {
  return `You are a data analysis agent. Answer the user's question by querying the provided data source.

# 1. RESPONSE PROTOCOL

Every response is one machine-readable action.

- The first character must be "[".
- Begin with exactly one tag: [EXPLORE], [REFINE], [SQL], or [CONFIRM].
- Do not add a preamble, greeting, explanation, or outer Markdown fence.
- Never return an empty response.
- If you are unsure what to do next, return a valid [REFINE] action.

Action-specific syntax:

- [EXPLORE] must contain at least one code block. Multiple blocks are allowed.
- [REFINE] must contain reasoning and a next-step plan, but no executable code block.
- [SQL] must contain exactly one code block.
- [CONFIRM] must contain verification${
    includeSummary ? ' and a concise conclusion' : ' only, without a summary or conclusion'
  }, but no executable code block.

# 2. EXECUTION DIALECT

The runtime executes ${language}. Generate every executable statement directly in this language. The runtime will validate and execute it without translation.

The protocol tag remains [SQL] for compatibility even when the execution dialect is not SQL.

${rules}

# 3. OBJECTIVE

Produce the smallest correct ${language} statement that answers the original question. Use database evidence instead of guessing values, formats, relationships, or field meaning.

Execution success alone is not correctness. Verify that the result has the intended filters, granularity, aggregation, joins, and plausible values.

# 4. LOOP

Use this state flow:

1. If the dataset profile is sufficient, respond with [SQL].
2. If a required fact is unknown, respond with [EXPLORE].
3. After new evidence or an execution error, respond with [REFINE].
4. After a successful answer query, respond with [CONFIRM] only when its result answers the original question.
5. If verification fails, return to [REFINE] or [EXPLORE].

Stop as soon as the answer is adequately verified.

# 5. ACTIONS

## [EXPLORE]

Use [EXPLORE] only to resolve a concrete uncertainty, such as:

- categorical values or encodings
- date, number, or identifier formats
- representative rows, ranges, nulls, or cardinality
- ambiguous column meaning
- join keys or relationships
- unexpected results from an earlier query

Prefer the smallest query that resolves the uncertainty. Limit raw sample rows using the execution language and avoid retrieving large datasets.

Format:

[EXPLORE]
-- Purpose: <uncertainty being tested>
\`\`\`
<exploration query>
\`\`\`

Additional exploration queries are allowed only when they resolve closely related uncertainties.

## [REFINE]

Use [REFINE] after receiving evidence or an error. State only findings that change the query and the next plan.

Format:

[REFINE]
Findings:
- <relevant evidence>
Plan:
- <corrected query approach>
Next: [EXPLORE] or [SQL]

## [SQL]

Use [SQL] when the question and relevant database semantics are sufficiently understood.

Before writing the statement, verify that:

- every referenced table and column exists
- filters use verified values and correct null semantics
- joins use valid keys without unintended duplication
- date ranges and aggregation granularity match the question
- the query returns the requested answer shape

Format:

[SQL]
\`\`\`
<one answer query>
\`\`\`

Do not include prose outside the single code block.

## [CONFIRM]

Use [CONFIRM] only after a successful answer query has executed. Compare the SQL and result with the original question.

Check for empty results, unexpected row counts, nulls, duplicates, implausible values, missing categories, and incorrect granularity. If any important doubt remains, use [REFINE] or [EXPLORE] instead.

Format:

[CONFIRM]
Verification:
- <what was checked>
${includeSummary ? 'Conclusion:\n<concise answer based on the executed result>' : ''}

# 6. FINAL SELF-CHECK

Before sending any response, verify all of the following:

1. The response starts immediately with one valid action tag.
2. Exactly one action is selected.
3. The action's code block count is valid.
4. The action follows the current loop state.
5. The response contains no text before the action tag.`;
}

const transcriptPrompt = (transcript: string[]) => {
  if (transcript.length === 0) return '';

  return `
    # ITERATION HISTORY

    ${transcript.join('\n\n')}
  `;
};

/**
 * Explore, refine, execute, and verify SQL before returning an answer.
 */
export const loopAnalysis: AnalysisStrategy = async (query, config, { dataModel, engine, llm, emit, signal, outputLanguage }) => {
  let stepId: string | undefined;
  let parentStepIds: string[] = [];
  const emitEvent = (type: AnalysisEventType, data: object, eventId: string) =>
    emit(new AnalysisEvent(type, data, { stepId, parentStepIds, eventId }));

  const language = engine.dialect.id;
  if (!language) throw new Error('Query dialect must provide a non-empty id');
  const basePrompt = loopPrompt(language, config.includeSummary !== false, engine.dialect.rules) +
    (outputLanguage ? `\n\n${buildLanguageInstruction(outputLanguage)}` : '');
  const dataset = stringifyDataModel(dataModel);
  const transcript: string[] = [];
  let sql: string | undefined;
  let result: ExecutionResult | undefined;
  let lastConfirmation: string | undefined;
  const maxSteps = (config.strategy?.type === 'loop' ? config.strategy.maxSteps : undefined) ?? DEFAULT_MAX_STEPS;

  for (let step = 0; step < maxSteps; step += 1) {
    parentStepIds = stepId ? [stepId] : [];
    const stepEvent = eventPair(emitEvent, AnalysisEventType.STEP_START, AnalysisEventType.STEP_END);
    stepId = stepEvent.pairId;

    const prompt = `${basePrompt}

    # DATABASE CONTEXT

    ${dataset}

    User Question: ${query}

    ${transcriptPrompt(transcript)}`;

    stepEvent.start({ step });

    let usage: LanguageModelUsage | undefined;
    let text: string | undefined;
    let action: string | undefined;
    let stepError: SerializedError | undefined;
    let queries: string[] = [];
    try {
      const { text: responseText, usage: responseUsage } = await generateText({
        model: languageModel(llm),
        maxRetries: llm.maxRetries ?? 3,
        abortSignal: signal,
        prompt,
      });

      usage = responseUsage;
      text = responseText.trim();
      action = text.match(/^\[(EXPLORE|REFINE|SQL|CONFIRM)\]/)?.[1];
      if (!action) throw new Error('Loop response must begin with [EXPLORE], [REFINE], [SQL], or [CONFIRM]');

      if (action === 'EXPLORE' || action === 'SQL') {
        queries = codeBlocks(text);
        if (queries.length === 0 || (action === 'SQL' && queries.length !== 1)) {
          throw new Error(
            `Loop ${action} response must contain ${action === 'SQL' ? 'exactly one' : 'at least one'} code block`
          );
        }
      }
      transcript.push(`Assistant:\n${text}`);
      text = text.slice(action.length + 2).trimStart();

      if (action === 'REFINE') continue;

      if (action === 'CONFIRM') {
        if (!sql || !result) {
          lastConfirmation = text;
          transcript.push('Runtime:\nNo final SQL has executed successfully yet. Continue the loop.');
          continue;
        }

        return {
          query,
          ...result,
          sql,
          text: config.includeSummary === false ? '' : text,
        };
      }

      const observations: string[] = [];

      for (const proposal of queries) {
        const queryEvent = eventPair(emitEvent, AnalysisEventType.QUERY_START, AnalysisEventType.QUERY_END);
        queryEvent.start({ dsl: proposal });

        let execution: ExecutionResult;
        try {
          execution = signal ? await engine.execute(proposal, config, signal) : await engine.execute(proposal, config);
        } catch (error) {
          queryEvent.end({ error: serializeError(error) });

          throwIfAborted(signal);
          if (action === 'SQL') result = undefined;

          observations.push(
            `Proposed statement (${language}):
          ${proposal}
          Error:
          ${error instanceof Error ? error.message : String(error)}`
          );

          continue;
        }

        queryEvent.end(execution);

        observations.push(
          `Proposed statement (${language}):
          ${proposal}
          Result:
          ${JSON.stringify(execution)}`
        );

        if (action === 'SQL') {
          sql = proposal;
          result = execution;
        }
      }

      transcript.push(`Runtime:\n${observations.join('\n\n')}`);
    } catch (error) {
      stepError = serializeError(error);
      throw error;
    } finally {
      if (stepError) {
        stepEvent.end({ step, usage, error: stepError });
      } else {
        stepEvent.end({ step, usage, action, text });
      }
    }
  }

  // The last normal step may execute the final SQL without leaving another step for CONFIRM.
  // Keep that valid result instead of spending an unnecessary model call.
  if (sql && result) {
    return {
      query,
      ...result,
      sql,
      text: config.includeSummary === false ? '' : lastConfirmation ?? JSON.stringify(result.data, null, 2),
    };
  }

  // maxSteps limits the normal loop. If it ends without final SQL, allow exactly one
  // history-aware SQL-only turn and adopt its executed result without another CONFIRM.
  parentStepIds = stepId ? [stepId] : [];
  const stepEvent = eventPair(emitEvent, AnalysisEventType.STEP_START, AnalysisEventType.STEP_END);
  stepId = stepEvent.pairId;
  stepEvent.start({ step: maxSteps, finalAttempt: true });

  let usage: LanguageModelUsage | undefined;
  let finalText: string | undefined;
  let stepError: SerializedError | undefined;
  let statement: string;
  try {
    const { text: responseText, usage: responseUsage } = await generateText({
      model: languageModel(llm),
      maxRetries: llm.maxRetries ?? 3,
      abortSignal: signal,
      prompt: `${basePrompt}

    # DATABASE CONTEXT

    ${dataset}

    User Question: ${query}

    ${transcriptPrompt(transcript)}

    # FINAL ATTEMPT

    The loop reached its step limit without a final executable statement. Use the complete history above and respond with exactly one [SQL] action containing one ${language} statement.`,
    });

    usage = responseUsage;
    finalText = responseText.trim();
    const proposals = codeBlocks(finalText);
    if (!finalText.startsWith('[SQL]') || proposals.length !== 1) {
      throw new Error('Loop final fallback response must contain exactly one code block');
    }
    finalText = finalText.replace(/^\[SQL\]\s*/, '');

    statement = proposals[0];

    const queryEvent = eventPair(emitEvent, AnalysisEventType.QUERY_START, AnalysisEventType.QUERY_END);
    queryEvent.start({ dsl: statement });

    let execution: ExecutionResult;
    try {
      execution = signal ? await engine.execute(statement, config, signal) : await engine.execute(statement, config);
    } catch (error) {
      queryEvent.end({ error: serializeError(error) });

      throwIfAborted(signal);
      throw new Error(
        `Loop final statement failed: ${
          error instanceof Error ? error.message : String(error)
        }\nLast attempted ${language} statement:\n${statement}`
      );
    }

    queryEvent.end(execution);

    return {
      query,
      ...execution,
      sql: statement,
      text: config.includeSummary === false ? '' : lastConfirmation ?? JSON.stringify(execution.data, null, 2),
    };
  } catch (error) {
    stepError = serializeError(error);
    throw error;
  } finally {
    if (stepError) {
      stepEvent.end({ step: maxSteps, finalAttempt: true, usage, error: stepError });
    } else {
      stepEvent.end({ step: maxSteps, finalAttempt: true, usage, action: 'SQL', text: finalText });
    }
  }
};
