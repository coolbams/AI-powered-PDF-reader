import test from "node:test";
import assert from "node:assert/strict";
import { parseMarkdownToHtml } from "./markdown.js";

test("parseMarkdownToHtml adds target=_blank and rel=noopener noreferrer to http/https links", () => {
    const httpsHtml = parseMarkdownToHtml('[Docs](https://example.com "Example Docs")');
    assert.match(httpsHtml, /<a target="_blank" rel="noopener noreferrer" href="https:\/\/example\.com" title="Example Docs">Docs<\/a>/);

    const httpHtml = parseMarkdownToHtml("[Local](http://example.org/path)");
    assert.match(httpHtml, /<a target="_blank" rel="noopener noreferrer" href="http:\/\/example\.org\/path">Local<\/a>/);
});

test("parseMarkdownToHtml keeps relative and hash links in the same tab", () => {
    const hashHtml = parseMarkdownToHtml("[Section](#section-1)");
    assert.match(hashHtml, /<a href="#section-1">Section<\/a>/);
    assert.doesNotMatch(hashHtml, /target="_blank"/);

    const relHtml = parseMarkdownToHtml("[Guide](/guide)");
    assert.match(relHtml, /<a href="\/guide">Guide<\/a>/);
    assert.doesNotMatch(relHtml, /target="_blank"/);
});
