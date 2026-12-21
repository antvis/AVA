'use client';

import { useTranslations } from 'use-intl';

import { useEffect, useMemo, useState } from 'react';
import type { LLMConfig } from '@antv/ava/browser';
import { useChat as useAIChat } from '@ai-sdk/react';
import type { AIUIMessage } from '../core/session';
import type { Message, LiveChat } from './types';
import {
  MONTHLY_SALES,
  DEFAULT_DATASET_NAME,
  MAX_UPLOAD_SIZE_MB,
  MAX_UPLOAD_SIZE_BYTES,
  DATASET_PREVIEW_ROWS,
} from './constants';
import { createSession } from '../core/session';
import { toDisplayMessage } from './utils';
import type { AIDataset } from '../core/types';
import { parseCSV, parseWorkbook, type Worksheet } from '../core/files';

interface Workbook {
  fileName: string;
  sheets: Worksheet[];
  index: number;
}

export default function useChat({ config, onConfigure }: { config: LLMConfig; onConfigure: () => void }): LiveChat {
  const t = useTranslations('useChat');
  const ready = !!config.apiKey?.trim() && (typeof config.model !== 'string' || !!config.model.trim());
  const [workingSessionId, setWorkingSessionId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [dataset, setDataset] = useState<AIDataset>({ name: DEFAULT_DATASET_NAME, rows: MONTHLY_SALES });
  const [workbook, setWorkbook] = useState<Workbook>();
  const [generation, setGeneration] = useState(0);
  const session = useMemo(() => createSession(config, dataset), [config, dataset, generation]);
  const chat = useAIChat<AIUIMessage>({ id: session.id, transport: session.transport });
  const busy = workingSessionId === session.id || chat.status === 'submitted' || chat.status === 'streaming';
  const lifecycle = useMemo(() => ({ active: true, locked: false }), [session]);
  const [uploadMessage, setUploadMessage] = useState<Message | null>(null);
  useEffect(() => {
    lifecycle.active = true;
    return () => {
      lifecycle.active = false;
      void chat.stop();
      void session.dispose().catch(() => {});
    };
  }, [session, chat.stop]);

  function reset() {
    if (lifecycle.locked || busy) return;
    setGeneration((value) => value + 1);
    setError('');
  }

  function patchUpload(update: (message: Message) => Message) {
    if (lifecycle.active) setUploadMessage((previous) => (previous ? update(previous) : previous));
  }

  async function suggest() {
    if (lifecycle.locked || busy) return;
    if (!ready) {
      onConfigure();
      return;
    }
    lifecycle.locked = true;
    setWorkingSessionId(session.id);
    setError('');
    patchUpload((message) => ({ ...message, suggestionsLoading: true, suggestionsError: undefined }));
    try {
      const questions = await session.suggest();
      patchUpload((message) => ({ ...message, suggestions: questions }));
    } catch (err) {
      patchUpload((message) => ({
        ...message,
        suggestionsError: t('suggestError', { error: err instanceof Error ? err.message : String(err) }),
      }));
    } finally {
      patchUpload((message) => ({ ...message, suggestionsLoading: false }));
      lifecycle.locked = false;
      if (lifecycle.active) {
        setError('');
        setWorkingSessionId(null);
      }
    }
  }

  async function send(question: string) {
    if (!question.trim() || lifecycle.locked || busy) return;
    if (!ready) {
      onConfigure();
      return;
    }
    lifecycle.locked = true;
    setError('');
    chat.clearError();
    try {
      await chat.sendMessage({ text: question });
    } finally {
      lifecycle.locked = false;
    }
  }

  function showDataset(next: AIDataset, book?: Workbook) {
    const columns = new Set<string>();
    // Worksheet rows all use the same headers. JSON rows may have different keys.
    for (const row of book ? [next.rows[0]] : next.rows) {
      for (const key of Object.keys(row)) columns.add(key);
    }
    setWorkbook(book);
    setDataset(next);
    setUploadMessage({
      role: 'assistant',
      text: t('yourDatasetIsReadyAskAQuestion'),
      dataset: {
        name: next.name,
        rowCount: next.rows.length,
        columns: [...columns],
        preview: next.rows.slice(0, DATASET_PREVIEW_ROWS),
      },
    });
  }

  function showSheet(book: Workbook) {
    const sheet = book.sheets[book.index];
    const name = book.sheets.length === 1 && sheet.visible ? book.fileName : `${book.fileName} · ${sheet.name}`;
    showDataset({ ...sheet, name }, book);
  }

  async function attach(file: File) {
    if (lifecycle.locked || busy) return;
    lifecycle.locked = true;
    setWorkingSessionId(session.id);
    setError('');

    try {
      if (file.size > MAX_UPLOAD_SIZE_BYTES) throw new Error(t('maxFile', { size: MAX_UPLOAD_SIZE_MB }));
      const extension = file.name.split('.').pop()?.toLowerCase();
      if (extension === 'xlsx') {
        const sheets = await parseWorkbook(await file.arrayBuffer());
        if (lifecycle.active) showSheet({ fileName: file.name, sheets, index: 0 });
        return;
      }
      const rows: unknown =
        extension === 'csv' ? parseCSV(await file.text()) : extension === 'json' ? JSON.parse(await file.text()) : null;
      if (
        !Array.isArray(rows) ||
        !rows.length ||
        rows.some((row) => !row || typeof row !== 'object' || Array.isArray(row))
      )
        throw new Error(t('uploadACSVExcelOrJSONArray'));
      if (lifecycle.active) showDataset({ name: file.name, rows });
    } catch (err) {
      if (lifecycle.active) setError(err instanceof Error ? err.message : String(err));
    } finally {
      lifecycle.locked = false;
      if (lifecycle.active) {
        setWorkingSessionId(null);
      }
    }
  }
  async function updateSemantic(json: string) {
    if (lifecycle.locked || busy) throw new Error(t('waitForTheCurrentOperationToFinish'));
    if (new TextEncoder().encode(json).length > MAX_UPLOAD_SIZE_BYTES)
      throw new Error(t('maxSemantic', { size: MAX_UPLOAD_SIZE_MB }));
    const value: unknown = json.trim() ? JSON.parse(json) : undefined;
    lifecycle.locked = true;
    setWorkingSessionId(session.id);
    try {
      const semantic = value === undefined ? undefined : await session.validateSemantic(value);
      if (!lifecycle.active) throw new Error(t('theDatasetChangedReopenSemanticsAndTry'));
      if (JSON.stringify(semantic) === JSON.stringify(dataset.semantic)) return;
      setDataset({ ...dataset, semantic });
      patchUpload((message) => ({
        ...message,
        suggestions: undefined,
        suggestionsError: undefined,
        suggestionsLoading: false,
      }));
      setError('');
    } finally {
      lifecycle.locked = false;
      if (lifecycle.active) setWorkingSessionId(null);
    }
  }
  // Generate questions with the new session after data or semantics change.
  useEffect(() => {
    if (workbook && !workbook.sheets[workbook.index].visible) return;
    if (uploadMessage && ready) void suggest();
  }, [dataset]);
  const messages = useMemo(
    () => [
      ...(uploadMessage ? [uploadMessage] : []),
      ...chat.messages.map((message) => toDisplayMessage(message, dataset.name)),
    ],
    [uploadMessage, chat.messages, dataset.name]
  );
  return {
    messages,
    busy,
    ready,
    error: error || chat.error?.message || '',
    dataset: { name: dataset.name, rowCount: dataset.rows.length, semantic: dataset.semantic },
    worksheet:
      workbook && workbook.sheets.length > 1
        ? {
            names: workbook.sheets.map((sheet) => sheet.name),
            index: workbook.index,
            select(index) {
              if (busy || lifecycle.locked || index === workbook.index || !workbook.sheets[index]) return;
              setError('');
              showSheet({ ...workbook, index });
            },
          }
        : undefined,
    model: typeof config.model === 'string' ? config.model : config.model.modelId,
    onSend: (text) => {
      void send(text);
    },
    onReset: reset,
    onConfigure,
    onAttach: (file) => {
      void attach(file);
    },
    onSuggest: () => {
      void suggest();
    },
    onSemanticChange: updateSemantic,
  };
}
