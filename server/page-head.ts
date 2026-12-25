// The head tags of a shared game link, so a chat or social preview names the game. Titles and blurbs come from strangers.

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

const MAX_DESCRIPTION = 200;

/** What a shared game link says under its title. A long blurb is cut, never the maker's name. */
export function gameDescription(title: string, blurb?: string, by?: string): string {
  const plain = `Play ${title} in your browser, alone or with friends.`;
  if (!by) return blurb || plain;
  if (!blurb) return `A game made by ${by}. ${plain}`;
  const made = ` Made by ${by}.`, room = MAX_DESCRIPTION - [...made].length;
  const text = [...(/[.!?…]$/.test(blurb) ? blurb : `${blurb}.`)];
  return (text.length > room ? `${text.slice(0, room - 1).join('').trimEnd()}…` : text.join('')) + made;
}

export type PageHead = { title: string; description: string; url: string; image: string; noindex?: boolean };

/** The page's own HTML with its title, description and preview tags replaced by the given ones. */
export function pageHead(html: string, head: PageHead): string {
  const title = escapeHtml(head.title), description = escapeHtml([...head.description].slice(0, MAX_DESCRIPTION).join(''));
  const url = escapeHtml(head.url), image = escapeHtml(head.image);
  const tags = [
    ...Object.entries({ 'og:type': 'website', 'og:site_name': 'BUIDL', 'og:title': title, 'og:description': description, 'og:url': url, 'og:image': image })
      .map(([name, value]) => `<meta property="${name}" content="${value}" />`),
    ...Object.entries({ 'twitter:card': 'summary_large_image', 'twitter:title': title, 'twitter:description': description, 'twitter:image': image })
      .map(([name, value]) => `<meta name="${name}" content="${value}" />`),
    ...(head.noindex ? ['<meta name="robots" content="noindex" />'] : []),
  ].join('\n    ');
  // Replacements are functions: a title may contain $& or $1.
  return html
    .replace(/[ \t]*<meta\s+(?:property|name)="(?:og|twitter):[^"]*"[^>]*>\r?\n?/g, () => '') // the site's defaults
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${title}</title>`)
    .replace(/(<meta\s+name="description"\s+content=")[^"]*(")/, (_, open: string, close: string) => open + description + close)
    .replace('</head>', () => `  ${tags}\n  </head>`);
}
