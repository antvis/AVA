import { readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { getMethodArtwork } from './analysis-method-artwork';
import type { Locale } from './i18n';

type Method = { id: string; name: string; href: string; artwork: ReturnType<typeof getMethodArtwork> };

export type SkillStrategy = {
  id: string;
  name: string;
  href: string;
  stages: { heading: string; key: string; methods: Method[] }[];
};

const skillRoot = resolve(process.cwd(), '../skills/ava');
const sourceUrl = 'https://github.com/antvis/AVA/blob/ai/skills/ava/';

function readSkillFile(path: string) {
  return readFileSync(resolve(skillRoot, path), 'utf8');
}

function localizedTitle(markdown: string, locale: Locale) {
  const heading = markdown.split('\n', 1)[0].replace(/^# (?:M\d+ )?/, '');
  const [en, zh] = heading.split(' / ');
  return locale === 'zh' ? zh || en : en;
}

/** Keep the homepage in sync with the routing table and each strategy's Analysis Workflow at static build time. */
export function getSkillStrategies(locale: Locale): SkillStrategy[] {
  const files = [...readSkillFile('SKILL.md').matchAll(/\]\((references\/analysis\/strategies\/[\w-]+\.md)\)/g)];
  return [...new Set(files.map((match) => match[1]))].map((file) => {
    const markdown = readSkillFile(file);
    const workflow = markdown.split(/^## Analysis Workflow[ \t]*\r?$/m)[1]?.split(/^## /m)[0];
    if (!workflow) throw new Error(`Missing Analysis Workflow in ${file}`);
    const stages = workflow
      .trim()
      .split(/^### \d+\. /m)
      .slice(1)
      .map((stage) => {
        const heading = stage.split('\n', 1)[0].trim();
        const links = [...stage.matchAll(/\]\(\.\.\/(methods\/[\w-]+\/[\w-]+\.md)\)/g)];
        const methods = [...new Set(links.map((match) => match[1]))].map((method) => {
          const path = posix.join(posix.dirname(file), '..', method);
          const source = readSkillFile(path);
          const id = source.match(/^# (M\d+) /)?.[1];
          if (!id) throw new Error(`Missing method ID in ${path}`);
          return {
            id,
            name: localizedTitle(source, locale),
            href: sourceUrl + path,
            artwork: getMethodArtwork(path, locale),
          };
        });
        return { heading, key: heading.toLowerCase().replace(/[^a-z0-9]+/g, '-'), methods };
      });
    return {
      id: file.split('/').pop()!.replace(/\.md$/, ''),
      name: localizedTitle(markdown, locale),
      href: sourceUrl + file,
      stages,
    };
  });
}
