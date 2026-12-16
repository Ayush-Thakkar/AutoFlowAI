import React from "react";

function inlineMarkdown(text, keyPrefix) {
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  return text.split(pattern).filter(Boolean).map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={key}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`")) return <code key={key}>{part.slice(1, -1)}</code>;
    if (part.startsWith("*") && part.endsWith("*")) return <em key={key}>{part.slice(1, -1)}</em>;
    return part;
  });
}

export default function AssistantMessageContent({ content }) {
  const lines = String(content || "").split(/\r?\n/);
  const blocks = [];
  let paragraph = [];
  let list = [];
  let listType = "ul";
  const flushParagraph = () => {
    if (paragraph.length) blocks.push(<p key={`p-${blocks.length}`}>{paragraph.map((line, index) => <React.Fragment key={index}>{index > 0 && <br />}{inlineMarkdown(line, `p-${blocks.length}-${index}`)}</React.Fragment>)}</p>);
    paragraph = [];
  };
  const flushList = () => {
    if (list.length) {
      const List = listType;
      blocks.push(<List key={`list-${blocks.length}`}>{list.map((line, index) => <li key={index}>{inlineMarkdown(line, `l-${blocks.length}-${index}`)}</li>)}</List>);
    }
    list = [];
  };
  lines.forEach((line) => {
    const heading = line.match(/^#{1,3}\s+(.+)$/);
    const bullet = line.match(/^\s*[-*•]\s+(.+)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (heading) {
      flushParagraph(); flushList();
      blocks.push(<h3 key={`h-${blocks.length}`}>{inlineMarkdown(heading[1], `h-${blocks.length}`)}</h3>);
    } else if (bullet || numbered) {
      flushParagraph();
      const nextType = numbered ? "ol" : "ul";
      if (list.length && listType !== nextType) flushList();
      listType = nextType;
      list.push((bullet || numbered)[1]);
    } else if (!line.trim()) {
      flushParagraph(); flushList();
    } else {
      flushList(); paragraph.push(line);
    }
  });
  flushParagraph(); flushList();
  return <div className="assistant-rich-content">{blocks.length ? blocks : <p />}</div>;
}
