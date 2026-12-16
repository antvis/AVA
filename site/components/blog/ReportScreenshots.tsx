import type { Locale } from '../../lib/i18n';

const models = [
  ['glm', 'GLM-5.3'],
  ['kimi', 'Kimi-K3'],
  ['deepseek', 'DeepSeek V4.1 Flash'],
] as const;

const screenshots = {
  population: {
    glm: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*lmW5RYKVMMIAAAAAfpAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*Vg2dQ72lt_wAAAAAXjAAAAgAegfkAQ/original',
    },
    kimi: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*2iTqTIktuz4AAAAASjAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*xwuxTqa-ELgAAAAAXDAAAAgAegfkAQ/original',
    },
    deepseek: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*drXTRbqyuCwAAAAASsAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*rl87TJoUc20AAAAAVlAAAAgAegfkAQ/original',
    },
  },
  stocks: {
    glm: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*-s9KR6BrKlMAAAAAZFAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*EvtLS6E7cVUAAAAAT7AAAAgAegfkAQ/original',
    },
    kimi: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*4_e0Qq_7kmEAAAAARtAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*NcQwRITCY9MAAAAATIAAAAgAegfkAQ/original',
    },
    deepseek: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*LJSqSLQ0HfIAAAAARqAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*2DXRTJQtcPkAAAAASRAAAAgAegfkAQ/original',
    },
  },
  retail: {
    glm: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*g85ZS678EoMAAAAAfRAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*RXKCTbzxWwUAAAAAUvAAAAgAegfkAQ/original',
    },
    kimi: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*xUVMTpgq3xEAAAAAVXAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*DYHcS6tvzh8AAAAAYXAAAAgAegfkAQ/original',
    },
    deepseek: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*wIQnQrkpLAgAAAAAYJAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*sQixSqzT24cAAAAASNAAAAgAegfkAQ/original',
    },
  },
  shopping: {
    glm: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*mem0SZj81I8AAAAAbtAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*eyAiQYnnJb8AAAAAV_AAAAgAegfkAQ/original',
    },
    kimi: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*wtK7Qo8qOSQAAAAAUVAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*Hg-nR5akWAsAAAAAWzAAAAgAegfkAQ/original',
    },
    deepseek: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*8rm6SJogvBEAAAAAUbAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*JVSnQ60SGD8AAAAARnAAAAgAegfkAQ/original',
    },
  },
  housing: {
    glm: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*QEDxSpclONsAAAAAgBAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*Gzx7SIPYwU8AAAAAUMAAAAgAegfkAQ/original',
    },
    kimi: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*oQqYTYe1vgkAAAAASRAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*QKALRKcrW8YAAAAAaJAAAAgAegfkAQ/original',
    },
    deepseek: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*eGmPTq5CpSsAAAAAX1AAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*CuSARL63KI4AAAAARXAAAAgAegfkAQ/original',
    },
  },
  air: {
    glm: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*tMKgSoYmSagAAAAAarAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*a0-FT5q9zqkAAAAAX4AAAAgAegfkAQ/original',
    },
    kimi: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*MTg2RZOpT-IAAAAAU3AAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*dwuwQ4259BYAAAAAYkAAAAgAegfkAQ/original',
    },
    deepseek: {
      baseline: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*pNLWSIT7CGMAAAAAREAAAAgAegfkAQ/original',
      skill: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*3YbkRqhvf3gAAAAARtAAAAgAegfkAQ/original',
    },
  },
};

type Props = {
  locale: Locale;
  topic: keyof typeof screenshots;
  title: string;
};

export default function ReportScreenshots({ locale, topic, title }: Props) {
  const zh = locale === 'zh';
  const variants = [
    ['baseline', zh ? '未使用 Skill' : 'Without the skill'],
    ['skill', zh ? '使用 AVA Skill' : 'With AVA Skill'],
  ] as const;

  return (
    <details className="eval-gallery">
      <summary>
        <span>{zh ? '效果截图对比' : 'Compare report screenshots'}</span>
        <span>{zh ? '3 个模型 · 6 张长图' : '3 models · 6 full reports'}</span>
      </summary>
      <div className="eval-gallery-body">
        {models.map(([id, model]) => (
          <div className="eval-pair" key={id}>
            <strong>{model}</strong>
            {variants.map(([variant, label]) => {
              const src = screenshots[topic][id][variant];
              return (
                <a href={src} target="_blank" rel="noopener noreferrer" key={variant}>
                  <span>{label}<span aria-hidden="true"> ↗</span></span>
                  <img
                    src={src}
                    alt={`${title} · ${model} · ${label} · ${zh ? '在新标签页查看完整报告截图' : 'Open full report screenshot in a new tab'}`}
                    loading="lazy"
                  />
                </a>
              );
            })}
          </div>
        ))}
      </div>
    </details>
  );
}
