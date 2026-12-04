import { Marked } from "marked";

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const md = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html({ raw }) {
      return escapeHtml(raw);
    },
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      const safeHref =
        href && /^https?:\/\//i.test(href) ? escapeHtml(href) : "#";
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
      return `<a href="${safeHref}"${titleAttr} target="_blank" rel="noopener noreferrer">${text}</a>`;
    },
  },
});

export function renderMarkdown(source: string): string {
  if (!source) return "";
  return md.parse(source, { async: false });
}
