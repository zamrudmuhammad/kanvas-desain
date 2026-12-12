import { Fragment, type ReactNode } from "react";
import { Icon } from "../icons";
import { parseFileRef, visualForFile } from "./fileBadges";

const HTTP_URL = /^https?:\/\/[^\s`\\]+$/i;

function FileChip({ label, target }: { label: string; target: string }) {
  const visual = visualForFile(target);
  return (
    <span className="md-file-chip" title={target}>
      {visual.kind === "badge" ? (
        <span className="md-file-badge" style={{ color: visual.color, borderColor: `${visual.color}33`, background: `${visual.color}12` }}>
          {visual.label}
        </span>
      ) : (
        <Icon name={visual.name} size={12} />
      )}
      <span className="md-file-chip-label">{label}</span>
    </span>
  );
}

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|``[\s\S]*?``|`[^`\n]+`|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s<>()[\]"`\\]+)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(text.slice(last, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(<strong key={key++}>{renderInline(token.slice(2, -2))}</strong>);
    } else if (token.startsWith("``") && token.endsWith("``")) {
      let body = token.slice(2, -2);
      if (body.length > 2 && body.startsWith(" ") && body.endsWith(" ")) body = body.slice(1, -1);
      nodes.push(<code key={key++}>{body}</code>);
    } else if (token.startsWith("`") && token.endsWith("`")) {
      const body = token.slice(1, -1);
      const file = parseFileRef(body);
      const url = body.replace(/\\+$/, "");
      if (file) {
        nodes.push(<FileChip key={key++} label={file.label} target={file.target} />);
      } else if (HTTP_URL.test(url)) {
        nodes.push(
          <a key={key++} className="md-web-link" href={url} target="_blank" rel="noreferrer">
            <Icon name="globe" size={12} />
            <span>{url}</span>
          </a>,
        );
      } else {
        nodes.push(<code key={key++}>{body}</code>);
      }
    } else if (HTTP_URL.test(token)) {
      const url = token.replace(/[.,;:!?\\]+$/, "");
      nodes.push(
        <a key={key++} className="md-web-link" href={url} target="_blank" rel="noreferrer">
          <Icon name="globe" size={12} />
          <span>{url}</span>
        </a>,
      );
      if (url.length < token.length) nodes.push(token.slice(url.length));
    } else if (token.startsWith("[")) {
      const mid = token.indexOf("](");
      const label = token.slice(1, mid);
      const href = token.slice(mid + 2, -1);
      if (href.startsWith("file://")) {
        const clean = decodeURIComponent(href.replace(/^file:\/\//, ""));
        const base = clean.split("/").pop() || label;
        nodes.push(<FileChip key={key++} label={label || base} target={clean} />);
      } else {
        nodes.push(
          <a key={key++} className="md-web-link" href={href} target="_blank" rel="noreferrer">
            <Icon name="globe" size={12} />
            <span>{label}</span>
          </a>,
        );
      }
    }
    last = pattern.lastIndex;
  }

  if (last < text.length) {
    nodes.push(text.slice(last));
  }
  return nodes;
}

/** The cells of one table row: split on `|`, but not inside `code` and not on `\|`; the outer pipes are optional. */
function tableCells(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inCode = false;
  const row = line.trim();
  for (let i = 0; i < row.length; i++) {
    const char = row[i];
    if (char === "`") inCode = !inCode;
    if (char === "\\" && row[i + 1] === "|") {
      current += "|";
      i++;
    } else if (char === "|" && !inCode) {
      cells.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  if (row.startsWith("|")) cells.shift();
  if (row.endsWith("|") && !row.endsWith("\\|")) cells.pop();
  return cells;
}

const isTableRule = (line: string | undefined) =>
  !!line && line.includes("-") && /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(line) && line.includes("|");
const startsTable = (lines: string[], at: number) => lines[at].includes("|") && isTableRule(lines[at + 1]);

interface ListEntry {
  kind: "bullet" | "numbered";
  depth: number;
  index: string;
  text: string;
}

export function MarkdownText({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    const fence = /^```(\w*)\s*$/.exec(line.trim());
    if (fence) {
      const lang = fence[1] || "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        <pre key={key++} className="md-pre" data-lang={lang || undefined}>
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    if (line.trim() === "") {
      i++;
      continue;
    }

    if (/^\s*---+\s*$/.test(line)) {
      blocks.push(<hr key={key++} className="md-hr" />);
      i++;
      continue;
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(line.trim());
    if (heading) {
      const level = heading[1].length;
      const content = renderInline(heading[2]);
      if (level <= 2) blocks.push(<h3 key={key++} className="md-h md-h2">{content}</h3>);
      else if (level === 3) blocks.push(<h4 key={key++} className="md-h md-h3">{content}</h4>);
      else blocks.push(<h5 key={key++} className="md-h md-h4">{content}</h5>);
      i++;
      continue;
    }

    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      const buf = [quote[1]];
      i++;
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      blocks.push(
        <blockquote key={key++} className="md-quote">
          {buf.map((qLine, idx) => (
            <Fragment key={idx}>
              {idx > 0 && <br />}
              {renderInline(qLine)}
            </Fragment>
          ))}
        </blockquote>,
      );
      continue;
    }

    if (startsTable(lines, i)) {
      const head = tableCells(line);
      const align = tableCells(lines[i + 1]).map((cell) =>
        cell.startsWith(":") && cell.endsWith(":") ? "center" : cell.endsWith(":") ? "right" : "left",
      );
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() !== "" && lines[i].includes("|")) {
        rows.push(tableCells(lines[i]));
        i++;
      }
      const columns = Math.max(head.length, ...rows.map((row) => row.length));
      const cell = (value: string | undefined, column: number) => ({
        children: renderInline(value ?? ""),
        style: { textAlign: align[column] ?? "left" } as const,
      });
      blocks.push(
        <div key={key++} className="md-table-wrap md-table-card">
          <table className="md-table">
            <thead>
              <tr>
                {Array.from({ length: columns }, (_, column) => (
                  <th key={column} {...cell(head[column], column)} />
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => {
                const isDivider = row.every((c) => c === "");
                if (isDivider) {
                  return (
                    <tr key={r} className="md-table-divider">
                      <td colSpan={columns} />
                    </tr>
                  );
                }
                return (
                  <tr key={r}>
                    {Array.from({ length: columns }, (_, column) => (
                      <td key={column} {...cell(row[column], column)} />
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (/^(\s*)(?:[-*]|\d+\.)\s+/.test(line)) {
      const entries: ListEntry[] = [];
      while (i < lines.length) {
        const mBullet = /^(\s*)[-*]\s+(.*)$/.exec(lines[i]);
        const mNum = /^(\s*)(\d+)\.\s+(.*)$/.exec(lines[i]);
        if (mBullet) {
          entries.push({ kind: "bullet", depth: Math.min(2, Math.floor(mBullet[1].length / 2)), index: "•", text: mBullet[2] });
          i++;
        } else if (mNum) {
          entries.push({ kind: "numbered", depth: Math.min(2, Math.floor(mNum[1].length / 2)), index: `${mNum[2]}.`, text: mNum[3] });
          i++;
        } else {
          break;
        }
      }
      blocks.push(
        <div key={key++} className="md-list-card">
          {entries.map((entry, idx) => (
            <div
              key={idx}
              className={`md-list-row depth-${entry.depth}${idx > 0 && entry.depth === 0 ? " top-sep" : ""}`}
            >
              <span className={entry.kind === "numbered" ? "md-list-marker num" : "md-list-marker"}>
                {entry.index}
              </span>
              <div className="md-list-content">{renderInline(entry.text)}</div>
            </div>
          ))}
        </div>,
      );
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("```") &&
      !/^\s*---+\s*$/.test(lines[i]) &&
      !/^(#{1,6})\s+/.test(lines[i].trim()) &&
      !/^>\s?/.test(lines[i]) &&
      !/^(\s*)(?:[-*]|\d+\.)\s+/.test(lines[i]) &&
      !startsTable(lines, i)
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={key++} className="md-p">
        {paraLines.map((pLine, idx) => (
          <Fragment key={idx}>
            {idx > 0 && <br />}
            {renderInline(pLine)}
          </Fragment>
        ))}
      </p>,
    );
  }

  return <div className="md-body">{blocks}</div>;
}
