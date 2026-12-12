import { Marked, Renderer } from "marked";
import DOMPurify from "dompurify";

const defaultLinkRenderer = Renderer.prototype.link;

const markdownParser = new Marked({
    renderer: {
        link(token) {
            const html = defaultLinkRenderer.call(this, token);
            if (typeof token?.href === "string" && /^https?:\/\//i.test(token.href) && html.startsWith("<a ")) {
                return html.replace("<a ", '<a target="_blank" rel="noopener noreferrer" ');
            }
            return html;
        },
    },
});

/**
 * Parse Markdown text to HTML, adding target="_blank" and rel="noopener noreferrer"
 * on external http/https links so clicking citations or URLs keeps the app open.
 */
export function parseMarkdownToHtml(text) {
    return markdownParser.parse(text || "");
}

/**
 * Parse and sanitize Markdown text for safe insertion via dangerouslySetInnerHTML.
 */
export function renderSafeMarkdown(text) {
    return DOMPurify.sanitize(parseMarkdownToHtml(text), { ADD_ATTR: ["target"] });
}
