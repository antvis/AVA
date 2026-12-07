import { sqlIdentifier, sqlStringLiteral } from '../../../util/sql';

import { FigmaError, isObject } from './client';

export type FigmaCell = string | number | boolean | null;
export type FigmaRow = Record<string, FigmaCell>;

export interface FigmaColumn {
  name: string;
  /** DuckDB type. */
  type: string;
  notNull?: boolean;
  /** Documented values of a categorical column; it becomes an ENUM of these and any other value read. */
  values?: readonly string[];
}

export interface FigmaTable {
  name: string;
  columns: FigmaColumn[];
  primaryKey: string;
}

const column = (name: string, type: string, notNull = false): FigmaColumn => ({ name, type, notNull });
const category = (name: string, values: readonly string[], notNull = false): FigmaColumn => ({
  name,
  type: 'VARCHAR',
  notNull,
  values,
});

const NODE_TYPES = [
  'BOOLEAN_OPERATION',
  'CANVAS',
  'COMPONENT',
  'COMPONENT_SET',
  'CONNECTOR',
  'DOCUMENT',
  'ELLIPSE',
  'EMBED',
  'FRAME',
  'GROUP',
  'INSTANCE',
  'LINE',
  'LINK_UNFURL',
  'RECTANGLE',
  'REGULAR_POLYGON',
  'SECTION',
  'SHAPE_WITH_TEXT',
  'SLICE',
  'STAR',
  'STICKY',
  'TABLE',
  'TABLE_CELL',
  'TEXT',
  'TEXT_PATH',
  'TRANSFORM_GROUP',
  'VECTOR',
  'WASHI_TAPE',
  'WIDGET',
] as const;

export const fileInfoTable: FigmaTable = {
  name: 'file_info',
  primaryKey: 'file_key',
  columns: [
    column('file_key', 'VARCHAR', true),
    column('name', 'VARCHAR'),
    column('version', 'VARCHAR'),
    column('last_modified', 'TIMESTAMP'),
    category('editor_type', ['figma', 'figjam']),
    category('role', ['owner', 'editor', 'viewer']),
    column('link_access', 'VARCHAR'),
    column('schema_version', 'INTEGER'),
    column('main_file_key', 'VARCHAR'),
  ],
};

export const pagesTable: FigmaTable = {
  name: 'pages',
  primaryKey: 'page_id',
  columns: [column('page_id', 'VARCHAR', true), column('name', 'VARCHAR'), column('page_index', 'INTEGER', true)],
};

export const nodesTable: FigmaTable = {
  name: 'nodes',
  primaryKey: 'node_id',
  columns: [
    column('node_id', 'VARCHAR', true),
    column('page_id', 'VARCHAR'),
    column('page_name', 'VARCHAR'),
    column('parent_id', 'VARCHAR'),
    column('depth', 'INTEGER', true),
    column('frame_id', 'VARCHAR'),
    column('frame_name', 'VARCHAR'),
    column('name', 'VARCHAR'),
    category('node_type', NODE_TYPES),
    column('visible', 'BOOLEAN'),
    column('locked', 'BOOLEAN'),
    column('x', 'DOUBLE'),
    column('y', 'DOUBLE'),
    column('width', 'DOUBLE'),
    column('height', 'DOUBLE'),
    column('component_id', 'VARCHAR'),
    column('component_key', 'VARCHAR'),
    column('component_name', 'VARCHAR'),
    column('component_set_id', 'VARCHAR'),
    column('component_set_name', 'VARCHAR'),
    column('in_component_definition', 'BOOLEAN', true),
    column('characters', 'VARCHAR'),
    column('font_family', 'VARCHAR'),
    column('font_size', 'DOUBLE'),
    column('font_weight', 'DOUBLE'),
    column('fill_style_id', 'VARCHAR'),
    column('stroke_style_id', 'VARCHAR'),
    column('text_style_id', 'VARCHAR'),
    column('effect_style_id', 'VARCHAR'),
    column('grid_style_id', 'VARCHAR'),
  ],
};

export const componentsTable: FigmaTable = {
  name: 'components',
  primaryKey: 'node_id',
  columns: [
    column('node_id', 'VARCHAR', true),
    column('component_key', 'VARCHAR'),
    column('name', 'VARCHAR'),
    column('description', 'VARCHAR'),
    column('component_set_id', 'VARCHAR'),
    column('component_set_name', 'VARCHAR'),
    column('remote', 'BOOLEAN'),
    column('page_id', 'VARCHAR'),
    column('page_name', 'VARCHAR'),
  ],
};

export const componentSetsTable: FigmaTable = {
  name: 'component_sets',
  primaryKey: 'node_id',
  columns: [
    column('node_id', 'VARCHAR', true),
    column('set_key', 'VARCHAR'),
    column('name', 'VARCHAR'),
    column('description', 'VARCHAR'),
    column('remote', 'BOOLEAN'),
    column('page_id', 'VARCHAR'),
    column('page_name', 'VARCHAR'),
  ],
};

export const stylesTable: FigmaTable = {
  name: 'styles',
  primaryKey: 'style_id',
  columns: [
    column('style_id', 'VARCHAR', true),
    column('style_key', 'VARCHAR'),
    column('name', 'VARCHAR'),
    column('description', 'VARCHAR'),
    category('style_type', ['EFFECT', 'FILL', 'GRID', 'TEXT']),
    column('remote', 'BOOLEAN'),
  ],
};

export const commentsTable: FigmaTable = {
  name: 'comments',
  primaryKey: 'comment_id',
  columns: [
    column('comment_id', 'VARCHAR', true),
    column('parent_id', 'VARCHAR'),
    column('thread_id', 'VARCHAR'),
    column('is_reply', 'BOOLEAN', true),
    column('message', 'VARCHAR'),
    column('author_id', 'VARCHAR'),
    column('author_handle', 'VARCHAR'),
    column('created_at', 'TIMESTAMP', true),
    column('resolved_at', 'TIMESTAMP'),
    column('is_resolved', 'BOOLEAN', true),
    column('resolution_hours', 'DOUBLE'),
    column('order_id', 'VARCHAR'),
    column('node_id', 'VARCHAR'),
    column('node_name', 'VARCHAR'),
    column('page_id', 'VARCHAR'),
    column('page_name', 'VARCHAR'),
    column('x', 'DOUBLE'),
    column('y', 'DOUBLE'),
    column('reactions', 'INTEGER'),
  ],
};

export const versionsTable: FigmaTable = {
  name: 'versions',
  primaryKey: 'version_id',
  columns: [
    column('version_id', 'VARCHAR', true),
    column('created_at', 'TIMESTAMP', true),
    column('label', 'VARCHAR'),
    column('description', 'VARCHAR'),
    column('author_id', 'VARCHAR'),
    column('author_handle', 'VARCHAR'),
  ],
};

export const figmaTables: FigmaTable[] = [
  fileInfoTable,
  pagesTable,
  nodesTable,
  componentsTable,
  componentSetsTable,
  stylesTable,
  commentsTable,
  versionsTable,
];

function invalid(message: string): never {
  throw new FigmaError(`${message}; nothing was loaded.`);
}

/** Preserve strings (including empty values) and reject other types. */
function stringValue(value: unknown, context: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') invalid(`Invalid ${context}; expected a string`);
  return value;
}

/** Empty identifiers are meaningless; keep them distinct from an omitted value. */
function idValue(value: unknown, context: string): string {
  const text = stringValue(value, context);
  if (!text) invalid(`Invalid ${context}; expected a non-empty string`);
  return text;
}

function numberValue(value: unknown, context: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    invalid(`Invalid ${context}; expected a finite number`);
  }
  return value;
}

function booleanValue(value: unknown, context: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') invalid(`Invalid ${context}; expected a boolean`);
  return value;
}

function optionalBoolean(value: unknown, context: string): boolean | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'boolean') invalid(`Invalid ${context}; expected a boolean`);
  return value;
}

/** An ISO 8601 time as a UTC `YYYY-MM-DD HH:MM:SS` TIMESTAMP. */
export function utc(value: unknown, context: string): string | null {
  if (value === undefined || value === null) return null;
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  if (Number.isNaN(time)) invalid(`Invalid ${context}; expected an ISO 8601 time`);
  return new Date(time).toISOString().slice(0, 19).replace('T', ' ');
}

function objectValue(value: unknown, context: string): Record<string, unknown> {
  if (!isObject(value)) invalid(`Invalid ${context}; expected an object`);
  return value;
}

function arrayValue(value: unknown, context: string): unknown[] {
  if (!Array.isArray(value)) invalid(`Invalid ${context}; expected an array`);
  return value;
}

export interface FigmaComponentMeta {
  nodeId: string;
  key: string | null;
  name: string | null;
  description: string | null;
  componentSetId: string | null;
  remote: boolean | null;
}

export interface FigmaComponentSetMeta {
  nodeId: string;
  key: string | null;
  name: string | null;
  description: string | null;
  remote: boolean | null;
}

export interface FigmaStyleMeta {
  styleId: string;
  key: string | null;
  name: string | null;
  description: string | null;
  styleType: string | null;
  remote: boolean | null;
}

function componentMap(value: unknown): Map<string, FigmaComponentMeta> {
  const map = new Map<string, FigmaComponentMeta>();
  if (value === undefined) return map;
  for (const [nodeId, raw] of Object.entries(objectValue(value, 'components'))) {
    const entry = objectValue(raw, `component ${nodeId}`);
    map.set(nodeId, {
      nodeId,
      key: stringValue(entry.key, `component ${nodeId} key`),
      name: stringValue(entry.name, `component ${nodeId} name`),
      description: stringValue(entry.description, `component ${nodeId} description`),
      componentSetId: stringValue(entry.componentSetId, `component ${nodeId} componentSetId`),
      remote: optionalBoolean(entry.remote, `component ${nodeId} remote`),
    });
  }
  return map;
}

function componentSetMap(value: unknown): Map<string, FigmaComponentSetMeta> {
  const map = new Map<string, FigmaComponentSetMeta>();
  if (value === undefined) return map;
  for (const [nodeId, raw] of Object.entries(objectValue(value, 'componentSets'))) {
    const entry = objectValue(raw, `component set ${nodeId}`);
    map.set(nodeId, {
      nodeId,
      key: stringValue(entry.key, `component set ${nodeId} key`),
      name: stringValue(entry.name, `component set ${nodeId} name`),
      description: stringValue(entry.description, `component set ${nodeId} description`),
      remote: optionalBoolean(entry.remote, `component set ${nodeId} remote`),
    });
  }
  return map;
}

function styleMap(value: unknown): Map<string, FigmaStyleMeta> {
  const map = new Map<string, FigmaStyleMeta>();
  if (value === undefined) return map;
  for (const [styleId, raw] of Object.entries(objectValue(value, 'styles'))) {
    const entry = objectValue(raw, `style ${styleId}`);
    map.set(styleId, {
      styleId,
      key: stringValue(entry.key, `style ${styleId} key`),
      name: stringValue(entry.name, `style ${styleId} name`),
      description: stringValue(entry.description, `style ${styleId} description`),
      styleType: stringValue(entry.styleType, `style ${styleId} styleType`),
      remote: optionalBoolean(entry.remote, `style ${styleId} remote`),
    });
  }
  return map;
}

export interface FigmaFileData {
  fileInfo: FigmaRow;
  pages: FigmaRow[];
  nodes: FigmaRow[];
  components: FigmaRow[];
  componentSets: FigmaRow[];
  styles: FigmaRow[];
  nodeById: Map<string, FigmaRow>;
}

interface FrameRef {
  id: string;
  name: string;
}

interface PendingNode {
  node: Record<string, unknown>;
  pageId: string;
  pageName: string;
  parentId: string | null;
  depth: number;
  inComponentDefinition: boolean;
  frame: FrameRef | null;
  topLevel: FrameRef | null;
}

const FRAME_TYPES = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET']);

function styleRefs(value: unknown, context: string): Record<string, string | null> {
  const refs: Record<string, string | null> = {
    fill: null,
    stroke: null,
    text: null,
    effect: null,
    grid: null,
  };
  if (value === undefined || value === null) return refs;
  const entries = objectValue(value, context);
  for (const [key, raw] of Object.entries(entries)) {
    if (typeof raw !== 'string') invalid(`Invalid ${context}.${key}; expected a string style id`);
    const lower = key.toLowerCase();
    if (lower === 'fill') refs.fill = raw || null;
    else if (lower === 'stroke' || lower === 'strokes') refs.stroke = raw || null;
    else if (lower === 'text') refs.text = raw || null;
    else if (lower === 'effect') refs.effect = raw || null;
    else if (lower === 'grid') refs.grid = raw || null;
  }
  return refs;
}

function textStyle(value: unknown, context: string): { family: string | null; size: number | null; weight: number | null } {
  if (value === undefined || value === null) return { family: null, size: null, weight: null };
  const style = objectValue(value, context);
  return {
    family: stringValue(style.fontFamily, `${context}.fontFamily`),
    size: numberValue(style.fontSize, `${context}.fontSize`),
    weight: numberValue(style.fontWeight, `${context}.fontWeight`),
  };
}

function bounds(value: unknown, context: string): { x: number | null; y: number | null; width: number | null; height: number | null } {
  if (value === undefined || value === null) return { x: null, y: null, width: null, height: null };
  const box = objectValue(value, context);
  return {
    x: numberValue(box.x, `${context}.x`),
    y: numberValue(box.y, `${context}.y`),
    width: numberValue(box.width, `${context}.width`),
    height: numberValue(box.height, `${context}.height`),
  };
}

/** Read one current file document, component maps, and style map into flat rows. */
export function convertFile(value: unknown, fileKey: string, maxNodes = Infinity): FigmaFileData {
  const raw = objectValue(value, 'file response');
  const editorType = stringValue(raw.editorType, 'editorType');
  if (editorType !== 'figma' && editorType !== 'figjam') {
    invalid(`Unsupported editorType "${editorType ?? 'unknown'}"; only Figma Design and FigJam files are supported`);
  }
  const document = objectValue(raw.document, 'document');
  if (document.type !== 'DOCUMENT') invalid('document.type must be DOCUMENT');

  const components = componentMap(raw.components);
  const componentSets = componentSetMap(raw.componentSets);
  const styles = styleMap(raw.styles);
  const componentSetName = (id: string | null) => (id ? componentSets.get(id)?.name ?? null : null);

  const fileInfo: FigmaRow = {
    file_key: fileKey,
    name: stringValue(raw.name, 'file name'),
    version: stringValue(raw.version, 'file version'),
    last_modified: utc(raw.lastModified, 'lastModified'),
    editor_type: editorType,
    role: stringValue(raw.role, 'role'),
    link_access: stringValue(raw.linkAccess, 'linkAccess'),
    schema_version:
      raw.schemaVersion === undefined ? 0 : Math.trunc(numberValue(raw.schemaVersion, 'schemaVersion') ?? 0),
    main_file_key: stringValue(raw.mainFileKey, 'mainFileKey'),
  };

  const pages: FigmaRow[] = [];
  const nodes: FigmaRow[] = [];
  const componentRows = new Map<string, FigmaRow>();
  const componentSetRows = new Map<string, FigmaRow>();
  const nodeById = new Map<string, FigmaRow>();
  const pageIds = new Set<string>();
  const nodeIds = new Set<string>();
  const stack: PendingNode[] = [];

  const pageList = arrayValue(document.children, 'document.children');
  for (const [index, rawPage] of pageList.entries()) {
    const page = objectValue(rawPage, `page at index ${index}`);
    const pageId = idValue(page.id, `page at index ${index} id`);
    if (page.type !== 'CANVAS') invalid(`Page ${pageId} has type "${String(page.type)}" instead of CANVAS`);
    if (pageIds.has(pageId)) invalid(`Duplicate page id "${pageId}"`);
    pageIds.add(pageId);
    const pageName = stringValue(page.name, `page ${pageId} name`);
    pages.push({ page_id: pageId, name: pageName, page_index: index });

    const children = page.children === undefined ? [] : arrayValue(page.children, `page ${pageId} children`);
    for (let child = children.length - 1; child >= 0; child--) {
      stack.push({
        node: objectValue(children[child], `page ${pageId} child`),
        pageId,
        pageName: pageName ?? '',
        parentId: pageId,
        depth: 1,
        inComponentDefinition: false,
        frame: null,
        topLevel: null,
      });
    }
  }

  while (stack.length) {
    const pending = stack.pop()!;
    const { node, pageId, pageName, parentId, depth } = pending;
    const nodeId = idValue(node.id, `node at page ${pageId}`);
    if (nodeIds.has(nodeId)) invalid(`Duplicate node id "${nodeId}"`);
    nodeIds.add(nodeId);
    const nodeType = idValue(node.type, `node ${nodeId} type`);
    if (nodes.length >= maxNodes) invalid(`Document exceeds maxNodes (${maxNodes})`);
    const name = stringValue(node.name, `node ${nodeId} name`);
    const topLevel = pending.topLevel ?? { id: nodeId, name: name ?? '' };
    const frame = FRAME_TYPES.has(nodeType) ? { id: nodeId, name: name ?? '' } : pending.frame ?? topLevel;
    const componentId = nodeType === 'INSTANCE' ? idValue(node.componentId, `instance ${nodeId} componentId`) : null;
    const meta = componentId ? components.get(componentId) : undefined;
    const refs = styleRefs(node.styles, `node ${nodeId} styles`);
    const text = textStyle(node.style, `node ${nodeId} style`);
    const box = bounds(node.absoluteBoundingBox, `node ${nodeId} absoluteBoundingBox`);
    const characters = node.characters === undefined ? null : stringValue(node.characters, `node ${nodeId} characters`);

    const row: FigmaRow = {
      node_id: nodeId,
      page_id: pageId,
      page_name: pageName,
      parent_id: parentId,
      depth,
      frame_id: frame?.id ?? null,
      frame_name: frame?.name ?? null,
      name,
      node_type: nodeType,
      visible: booleanValue(node.visible, `node ${nodeId} visible`, true),
      locked: booleanValue(node.locked, `node ${nodeId} locked`, false),
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      component_id: componentId,
      component_key: meta?.key ?? null,
      component_name: meta?.name ?? null,
      component_set_id: meta?.componentSetId ?? null,
      component_set_name: componentSetName(meta?.componentSetId ?? null),
      in_component_definition: pending.inComponentDefinition,
      characters,
      font_family: text.family,
      font_size: text.size,
      font_weight: text.weight,
      fill_style_id: refs.fill,
      stroke_style_id: refs.stroke,
      text_style_id: refs.text,
      effect_style_id: refs.effect,
      grid_style_id: refs.grid,
    };
    nodes.push(row);
    nodeById.set(nodeId, row);

    if (nodeType === 'COMPONENT' || nodeType === 'COMPONENT_SET') {
      const metaEntry = nodeType === 'COMPONENT' ? components.get(nodeId) : undefined;
      const setEntry = nodeType === 'COMPONENT_SET' ? componentSets.get(nodeId) : undefined;
      if (nodeType === 'COMPONENT') {
        componentRows.set(nodeId, {
          node_id: nodeId,
          component_key: metaEntry?.key ?? null,
          name: metaEntry?.name ?? name,
          description: metaEntry?.description ?? null,
          component_set_id: metaEntry?.componentSetId ?? null,
          component_set_name: componentSetName(metaEntry?.componentSetId ?? null),
          remote: metaEntry?.remote ?? false,
          page_id: pageId,
          page_name: pageName,
        });
      } else {
        componentSetRows.set(nodeId, {
          node_id: nodeId,
          set_key: setEntry?.key ?? null,
          name: setEntry?.name ?? name,
          description: setEntry?.description ?? null,
          remote: setEntry?.remote ?? false,
          page_id: pageId,
          page_name: pageName,
        });
      }
    }

    const children = node.children === undefined ? [] : arrayValue(node.children, `node ${nodeId} children`);
    const inside = pending.inComponentDefinition || nodeType === 'COMPONENT' || nodeType === 'COMPONENT_SET';
    for (let child = children.length - 1; child >= 0; child--) {
      stack.push({
        node: objectValue(children[child], `node ${nodeId} child`),
        pageId,
        pageName,
        parentId: nodeId,
        depth: depth + 1,
        inComponentDefinition: inside,
        frame,
        topLevel,
      });
    }
  }

  for (const [nodeId, entry] of components) {
    if (!componentRows.has(nodeId)) {
      componentRows.set(nodeId, {
        node_id: nodeId,
        component_key: entry.key,
        name: entry.name,
        description: entry.description,
        component_set_id: entry.componentSetId,
        component_set_name: componentSetName(entry.componentSetId),
        remote: entry.remote,
        page_id: null,
        page_name: null,
      });
    }
  }
  for (const [nodeId, entry] of componentSets) {
    if (!componentSetRows.has(nodeId)) {
      componentSetRows.set(nodeId, {
        node_id: nodeId,
        set_key: entry.key,
        name: entry.name,
        description: entry.description,
        remote: entry.remote,
        page_id: null,
        page_name: null,
      });
    }
  }

  return {
    fileInfo,
    pages,
    nodes,
    components: [...componentRows.values()].sort((a, b) => String(a.node_id).localeCompare(String(b.node_id))),
    componentSets: [...componentSetRows.values()].sort((a, b) => String(a.node_id).localeCompare(String(b.node_id))),
    styles: [...styles.values()]
      .map((style) => ({
        style_id: style.styleId,
        style_key: style.key,
        name: style.name,
        description: style.description,
        style_type: style.styleType,
        remote: style.remote,
      }))
      .sort((a, b) => String(a.style_id).localeCompare(String(b.style_id))),
    nodeById,
  };
}

interface CommentInput {
  raw: Record<string, unknown>;
  id: string;
  parentId: string | null;
  created: string;
  resolved: string | null;
}

function threadId(comment: CommentInput, byId: Map<string, CommentInput>): string | null {
  let current: CommentInput | undefined = comment;
  const seen = new Set<string>();
  while (current?.parentId) {
    if (seen.has(current.id) || seen.size > 100) invalid(`Comment thread cycle at "${comment.id}"`);
    seen.add(current.id);
    const parent = byId.get(current.parentId);
    if (!parent) return current.parentId;
    current = parent;
  }
  return current?.id ?? null;
}

function commentPosition(value: unknown, context: string): { nodeId: string | null; x: number | null; y: number | null } {
  if (value === undefined || value === null) return { nodeId: null, x: null, y: null };
  const meta = objectValue(value, context);
  const nodeId = stringValue(meta.node_id, `${context}.node_id`);
  const offset = meta.node_offset === undefined ? undefined : objectValue(meta.node_offset, `${context}.node_offset`);
  return {
    nodeId: nodeId || null,
    x: numberValue(offset?.x ?? meta.x, `${context}.x`),
    y: numberValue(offset?.y ?? meta.y, `${context}.y`),
  };
}

/** Convert the comment list and resolve thread roots, nodes, and pages. */
export function convertComments(value: unknown, nodeById: Map<string, FigmaRow>): FigmaRow[] {
  const response = objectValue(value, 'comments response');
  const rawComments = arrayValue(response.comments, 'comments');
  const byId = new Map<string, CommentInput>();
  for (const rawComment of rawComments) {
    const raw = objectValue(rawComment, 'comment');
    const id = idValue(raw.id, 'comment id');
    if (byId.has(id)) invalid(`Duplicate comment id "${id}"`);
    const created = utc(raw.created_at, `comment ${id} created_at`);
    if (created === null) invalid(`Comment ${id} is missing created_at`);
    byId.set(id, {
      raw,
      id,
      parentId: stringValue(raw.parent_id, `comment ${id} parent_id`) || null,
      created,
      resolved: utc(raw.resolved_at, `comment ${id} resolved_at`),
    });
  }

  return [...byId.values()].map(({ raw, id, parentId, created, resolved }) => {
    const user = objectValue(raw.user, `comment ${id} user`);
    const position = commentPosition(raw.client_meta, `comment ${id} client_meta`);
    const node = position.nodeId ? nodeById.get(position.nodeId) : undefined;
    const isReply = parentId !== null;
    const resolutionHours =
      !isReply && resolved !== null
        ? Math.round(((Date.parse(`${resolved}Z`) - Date.parse(`${created}Z`)) / 3_600_000) * 100) / 100
        : null;
    const reactions = raw.reactions === undefined ? 0 : arrayValue(raw.reactions, `comment ${id} reactions`).length;
    return {
      comment_id: id,
      parent_id: parentId,
      thread_id: threadId(byId.get(id)!, byId),
      is_reply: isReply,
      message: stringValue(raw.message, `comment ${id} message`),
      author_id: stringValue(user.id, `comment ${id} user.id`),
      author_handle: stringValue(user.handle, `comment ${id} user.handle`),
      created_at: created,
      resolved_at: resolved,
      is_resolved: resolved !== null,
      resolution_hours: resolutionHours,
      order_id: stringValue(raw.order_id, `comment ${id} order_id`),
      node_id: position.nodeId,
      node_name: node ? stringValue(node.name, 'comment node name') : null,
      page_id: node ? stringValue(node.page_id, 'comment node page_id') : null,
      page_name: node ? stringValue(node.page_name, 'comment node page_name') : null,
      x: position.x,
      y: position.y,
      reactions,
    };
  });
}

/** Convert one version-history page. Pagination is followed by the reader. */
export function convertVersions(value: unknown): { versions: FigmaRow[]; nextPage: string | null } {
  const response = objectValue(value, 'versions response');
  const rawVersions = arrayValue(response.versions, 'versions');
  const versions: FigmaRow[] = rawVersions.map((rawVersion, index) => {
    const raw = objectValue(rawVersion, `version at index ${index}`);
    const id = idValue(raw.id, `version at index ${index} id`);
    const created = utc(raw.created_at, `version ${id} created_at`);
    if (created === null) invalid(`Version ${id} is missing created_at`);
    const user = objectValue(raw.user, `version ${id} user`);
    return {
      version_id: id,
      created_at: created,
      label: stringValue(raw.label, `version ${id} label`),
      description: stringValue(raw.description, `version ${id} description`),
      author_id: stringValue(user.id, `version ${id} user.id`),
      author_handle: stringValue(user.handle, `version ${id} user.handle`),
    };
  });
  const pagination = response.pagination === undefined ? undefined : objectValue(response.pagination, 'pagination');
  return { versions, nextPage: stringValue(pagination?.next_page, 'pagination.next_page') || null };
}

/** ENUMs list the documented values plus any value observed in this snapshot. */
export function columnType(column: FigmaColumn, rows: FigmaRow[]): string {
  if (!column.values) return column.type;
  const values = new Set(column.values);
  for (const row of rows) {
    const value = row[column.name];
    if (typeof value === 'string') values.add(value);
  }
  return `ENUM(${[...values].sort().map(sqlStringLiteral).join(', ')})`;
}

export async function createTable(
  conn: { run: (sql: string, values?: string[]) => Promise<unknown> },
  table: FigmaTable,
  rows: FigmaRow[]
): Promise<void> {
  const name = sqlIdentifier(table.name);
  const columns = table.columns.map(
    (entry) => `${sqlIdentifier(entry.name)} ${columnType(entry, rows)}${entry.notNull ? ' NOT NULL' : ''}`
  );
  await conn.run(`CREATE TABLE ${name} (${columns.join(', ')}, PRIMARY KEY (${sqlIdentifier(table.primaryKey)}))`);
  const structure = Object.fromEntries(table.columns.map((entry) => [entry.name, entry.values ? 'VARCHAR' : entry.type]));
  await conn.run(`INSERT INTO ${name} SELECT item.* FROM (SELECT unnest(from_json_strict($1::JSON, $2)) AS item)`, [
    JSON.stringify(rows),
    JSON.stringify([structure]),
  ]);
}