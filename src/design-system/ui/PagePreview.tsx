import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { PageHead } from "../types";

interface PagePreviewProps {
  head: PageHead;
  /** HTML placed inside the previewed page's <body>. */
  body: string;
  label: string;
}

const MIN_HEIGHT = 48;

function escapeAttr(value: string): string {
  return value.replace(/"/g, "&quot;");
}

/** Renders snippets inside a sandboxed frame that carries the source page's head, so they look like the page. */
export function PagePreview({ head, body, label }: PagePreviewProps) {
  const id = useId();
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(MIN_HEIGHT);

  const srcDoc = useMemo(
    () => `<!doctype html>
<html class="${escapeAttr(head.htmlClass)}">
<head>
<meta charset="utf-8" />
${head.html}
<style>
  html, body { min-height: 0 !important; height: auto !important; }
  body { margin: 0; padding: 14px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
</style>
</head>
<body class="${escapeAttr(head.bodyClass)}" style="${escapeAttr(head.bodyStyle)}">
${body}
<script>
  (function () {
    var send = function () {
      parent.postMessage({ dsPreviewHeight: document.body.scrollHeight, id: ${JSON.stringify(id)} }, "*");
    };
    window.addEventListener("load", function () {
      if (window.lucide && window.lucide.createIcons) window.lucide.createIcons();
      send();
    });
    if (window.ResizeObserver) new ResizeObserver(send).observe(document.body);
  })();
</script>
</body>
</html>`,
    [head, body, id],
  );

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data as { dsPreviewHeight?: number; id?: string } | null;
      if (data?.id === id && typeof data.dsPreviewHeight === "number") {
        setHeight(Math.max(MIN_HEIGHT, Math.ceil(data.dsPreviewHeight)));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [id]);

  return (
    <iframe
      ref={frame}
      className="ds-preview"
      title={label}
      sandbox="allow-scripts"
      srcDoc={srcDoc}
      style={{ height }}
    />
  );
}
