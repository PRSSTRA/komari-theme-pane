import { Icon } from '../../ui/icons';

const ALLOWED_TAGS = new Set(['strong', 'b', 'em', 'i', 'code', 'br']);
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function appendSafeNodes(target: Node, source: Node, owner: Document): void {
  for (const child of Array.from(source.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      target.appendChild(owner.createTextNode(child.textContent ?? ''));
      continue;
    }
    if (!(child instanceof Element) || child.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
    const tag = child.localName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'template') continue;

    if (tag === 'a') {
      const href = child.getAttribute('href')?.trim();
      let url: URL | null = null;
      try {
        if (href) url = new URL(href, owner.location?.origin ?? 'https://localhost/');
      } catch {
        url = null;
      }
      if (url && ALLOWED_PROTOCOLS.has(url.protocol)) {
        const link = owner.createElement('a');
        link.href = url.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.className = 'underline underline-offset-2';
        appendSafeNodes(link, child, owner);
        target.appendChild(link);
      } else {
        appendSafeNodes(target, child, owner);
      }
      continue;
    }

    if (ALLOWED_TAGS.has(tag)) {
      const clean = owner.createElement(tag);
      appendSafeNodes(clean, child, owner);
      target.appendChild(clean);
    } else {
      appendSafeNodes(target, child, owner);
    }
  }
}

type NoticeContent = { text: string; html?: never } | { html: string; text?: never };

export function prepareSiteNotice(source: string, owner: Document = document): NoticeContent | null {
  if (!/<(?:\/?[a-z]|[!?])/i.test(source)) return source.trim() ? { text: source } : null;
  const template = owner.createElement('template');
  template.innerHTML = source;
  const output = owner.createElement('div');
  appendSafeNodes(output, template.content, owner);
  return output.textContent?.trim() ? { html: output.innerHTML } : null;
}

export function SiteNotice({ notice }: { notice: NoticeContent | null }) {
  return (
    <div id="notice-bar" data-slot="panel" class={`sg-notice-bar glass-panel relative z-10 ${notice ? 'flex' : 'hidden'} items-start justify-between gap-3 rounded-lg px-4 py-3 text-[13px]`}>
      <div class="flex min-w-0 items-start gap-2">
        <Icon name="megaphone" class="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        {notice?.html
          ? <span id="notice-text" class="sg-notice-text text-muted-foreground" dangerouslySetInnerHTML={{ __html: notice.html }} />
          : <span id="notice-text" class="sg-notice-text text-muted-foreground">{notice?.text}</span>}
      </div>
    </div>
  );
}
