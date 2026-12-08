import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { AVA } from '../../lib/index.js';
import { assertCommentHealth, assertComponentUsage, assertNotTruncated } from './verify.mjs';

const fixtureMode = process.argv.includes('--fixture');
const requestedVerifyOnly = process.argv.includes('--verify-only');
const hasModel = Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_MODEL);
const verifyOnly = requestedVerifyOnly || (fixtureMode && !hasModel);

let fixture;
if (fixtureMode) {
  fixture = JSON.parse(await readFile(new URL('./fixture.json', import.meta.url), 'utf8'));
}

const file = fixtureMode ? fixture.key : process.env.FIGMA_FILE;
const token = fixtureMode ? 'fixture-token' : process.env.FIGMA_TOKEN;
if (!file) throw new Error('Set FIGMA_FILE, or pass --fixture for the offline fixture.');
if (!token) throw new Error('Set FIGMA_TOKEN.');
if (!fixtureMode && !requestedVerifyOnly && !hasModel) {
  throw new Error('Set OPENAI_API_KEY and OPENAI_MODEL, or pass --verify-only for deterministic SQL checks.');
}

const realFetch = globalThis.fetch;
if (fixtureMode) {
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/comments')) return Response.json(fixture.comments);
    if (url.pathname.endsWith('/versions')) {
      return Response.json(url.searchParams.has('before') ? fixture.versions[1] : fixture.versions[0]);
    }
    if (url.pathname === `/v1/files/${fixture.key}`) return Response.json(fixture.file);
    throw new Error(`Unexpected Figma request: ${url.pathname}`);
  };
}

const ava = new AVA({
  llm: {
    model: process.env.OPENAI_MODEL || 'offline-verification',
    apiKey: process.env.OPENAI_API_KEY,
    baseURL: process.env.OPENAI_BASE_URL,
    maxRetries: 0,
  },
});

const scope =
  '只统计 Figma 文件快照中的虚构测试数据。nodes.node_type = INSTANCE 表示组件实例；in_component_definition = true 的节点位于组件定义内部，不计入产品页面使用量。components.node_id 是组件的稳定身份，名称相同但 id 不同的组件必须分开统计。comments 中 is_reply = false 表示根评论。时间按 UTC 计算。';

const componentQuestion = `${scope} 统计每个组件被实例化的次数（排除组件定义内部的嵌套实例），列出使用最多的组件和从未使用的组件。按次数从大到小、组件名升序、组件 id 升序排列。返回列名必须是 component_id、component、instances。`;
const commentQuestion = `${scope} 统计根评论总数、已解决数、解决率和已解决评论的平均解决时长（小时）。返回列名必须是 total_comments、resolved_comments、resolved_pct、avg_resolution_hours。`;

try {
  await ava.source({ type: 'figma', options: { file, token } });

  const usage = await ava.query(`SELECT c.node_id AS component_id, c.name AS component, count(n.node_id) AS instances
    FROM components c
    LEFT JOIN nodes n
      ON n.node_type = 'INSTANCE'
     AND n.component_id = c.node_id
     AND NOT n.in_component_definition
    GROUP BY c.node_id, c.name
    ORDER BY instances DESC, component, component_id`);
  const health = await ava.query(`SELECT count(*) AS total_comments,
      count(*) FILTER (WHERE is_resolved) AS resolved_comments,
      round(100.0 * count(*) FILTER (WHERE is_resolved) / nullif(count(*), 0), 1) AS resolved_pct,
      round(avg(resolution_hours), 1) AS avg_resolution_hours
    FROM comments
    WHERE NOT is_reply`);
  const authors = await ava.query(`SELECT author_handle, count(*) AS comments
    FROM comments
    WHERE NOT is_reply
    GROUP BY author_handle
    ORDER BY comments DESC, author_handle`);
  const months = await ava.query(`SELECT strftime(created_at, '%Y-%m') AS month, count(*) AS versions
    FROM versions
    GROUP BY month
    ORDER BY month`);

  assertNotTruncated(usage, 'component usage direct SQL');
  assertNotTruncated(health, 'comment health direct SQL');

  if (fixtureMode) {
    assert.deepEqual(usage.data, fixture.expected.componentUsage);
    assert.deepEqual(health.data, [fixture.expected.commentHealth]);
    assert.deepEqual(authors.data, fixture.expected.commentAuthors);
    assert.deepEqual(months.data, fixture.expected.versionMonths);
    console.log('PASS: Figma fixture -> DuckDB -> deterministic component, comment, author, and version results.');
  }

  console.log('Component usage:');
  console.table(usage.data);
  console.log('Comment health:');
  console.table(health.data);
  console.log('Root comments by author:');
  console.table(authors.data);
  console.log('Versions by month:');
  console.table(months.data);

  if (!verifyOnly) {
    const componentResult = await ava.analyze(componentQuestion, { strategy: { type: 'direct', maxRetries: 1 } });
    assertNotTruncated(componentResult, 'component usage');
    assertComponentUsage(componentResult.data, usage.data);
    console.log('PASS: natural-language component usage example');
    console.log('SQL:', componentResult.sql);
    console.table(componentResult.data);

    const commentResult = await ava.analyze(commentQuestion, { strategy: { type: 'direct', maxRetries: 1 } });
    assertNotTruncated(commentResult, 'comment health');
    assertCommentHealth(commentResult.data, health.data);
    console.log('PASS: natural-language comment health example');
    console.log('SQL:', commentResult.sql);
    console.table(commentResult.data);
  }
} catch (error) {
  // Provider errors may include request bodies or credentials; assertion errors
  // contain only the compared result shapes and are safe to surface.
  if (error && (error.name === 'AssertionError' || error.code === 'ERR_ASSERTION')) {
    console.error(`Verification assertion failed: ${error.message}`);
  } else {
    console.error('Verification failed. Check the token, file access, fixture completeness, and supported fields.');
  }
  process.exitCode = 1;
} finally {
  globalThis.fetch = realFetch;
  await ava.dispose();
}