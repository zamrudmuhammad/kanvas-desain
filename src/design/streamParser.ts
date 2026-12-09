import type { DesignChildNode, DesignFrameNode, DesignScene } from "./scene";

/**
 * Unescapes a partial JSON string value starting right after its opening `"`.
 * Stops cleanly at an unescaped closing `"` or end of stream.
 */
function readPartialJsonString(raw: string, startQuoteIdx: number): string {
  let out = "";
  let i = startQuoteIdx + 1;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === "\"") break;
    if (ch === "\\") {
      if (i + 1 >= raw.length) break;
      const next = raw[i + 1];
      if (next === "n") out += "\n";
      else if (next === "r") out += "\r";
      else if (next === "t") out += "\t";
      else if (next === "\"" || next === "\\" || next === "/") out += next;
      else if (next === "u" && i + 5 < raw.length) {
        const code = parseInt(raw.slice(i + 2, i + 6), 16);
        if (!Number.isNaN(code)) out += String.fromCharCode(code);
        i += 4;
      } else {
        out += next;
      }
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Extracts complete JSON `{...}` objects from an array slice starting at `[`.
 * Returns parsed objects for every balanced `{...}` seen so far.
 */
function extractBalancedObjects(raw: string, arrayStart: number): Record<string, unknown>[] {
  const results: Record<string, unknown>[] = [];
  let inString = false;
  let escaped = false;
  let objStart = -1;
  let depth = 0;

  for (let i = arrayStart; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === "\"") {
        inString = false;
      }
      continue;
    }
    if (ch === "\"") {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) objStart = i;
      depth += 1;
    } else if (ch === "}") {
      if (depth > 0) depth -= 1;
      if (depth === 0 && objStart !== -1) {
        try {
          const parsed = JSON.parse(raw.slice(objStart, i + 1)) as Record<string, unknown>;
          results.push(parsed);
        } catch {
          // Ignore malformed partial object.
        }
        objStart = -1;
      }
    } else if (ch === "]" && depth === 0 && i > arrayStart) {
      break;
    }
  }
  return results;
}

function toValidChild(raw: Record<string, unknown>, idx: number): DesignChildNode | null {
  const type = raw.type;
  if (type !== "rect" && type !== "text") return null;
  const x = typeof raw.x === "number" ? raw.x : 0;
  const y = typeof raw.y === "number" ? raw.y : 0;
  const width = typeof raw.width === "number" ? raw.width : 120;
  const height = typeof raw.height === "number" ? raw.height : 40;
  const id = typeof raw.id === "string" ? raw.id : `stream-c-${idx}`;
  const name = typeof raw.name === "string" ? raw.name : type;
  const fill = typeof raw.fill === "string" ? raw.fill : "#18181b";

  if (type === "rect") {
    return {
      id,
      type: "rect",
      name,
      x,
      y,
      width,
      height,
      fill,
      stroke: typeof raw.stroke === "string" ? raw.stroke : undefined,
      radius: typeof raw.radius === "number" ? raw.radius : 0,
    };
  }

  return {
    id,
    type: "text",
    name,
    x,
    y,
    width,
    height,
    text: typeof raw.text === "string" ? raw.text : "",
    fontSize: typeof raw.fontSize === "number" ? raw.fontSize : 16,
    fontWeight: typeof raw.fontWeight === "number" ? raw.fontWeight : 400,
    fill,
  };
}

function toValidFrame(raw: Record<string, unknown>, idx: number): DesignFrameNode | null {
  if (typeof raw.width !== "number" || typeof raw.height !== "number") return null;
  const childrenRaw = Array.isArray(raw.children) ? raw.children : [];
  const children: DesignChildNode[] = [];
  for (let i = 0; i < childrenRaw.length; i++) {
    const item = childrenRaw[i];
    if (item && typeof item === "object") {
      const valid = toValidChild(item as Record<string, unknown>, i);
      if (valid) children.push(valid);
    }
  }
  return {
    id: typeof raw.id === "string" ? raw.id : `stream-f-${idx}`,
    type: "frame",
    name: typeof raw.name === "string" ? raw.name : `Frame ${idx + 1}`,
    x: typeof raw.x === "number" ? raw.x : idx * 1140,
    y: typeof raw.y === "number" ? raw.y : 1060,
    width: raw.width,
    height: raw.height,
    fill: typeof raw.fill === "string" ? raw.fill : "#ffffff",
    stroke: typeof raw.stroke === "string" ? raw.stroke : "#e4e4e7",
    radius: typeof raw.radius === "number" ? raw.radius : 16,
    children,
  };
}

/**
 * Parses a streaming `Write` tool `partial_json` buffer (`{"file_path":"...","content":"..."}`)
 * and returns any complete OR in-progress `DesignFrameNode`s so elements render live as Claude types!
 */
export function extractStreamingDesignScene(
  partialToolJson: string,
  baseScene?: DesignScene,
): DesignScene | null {
  if (!partialToolJson.includes("kanvas.design.json")) return null;
  const contentKeyIdx = partialToolJson.indexOf("\"content\"");
  if (contentKeyIdx === -1) return null;
  const colonIdx = partialToolJson.indexOf(":", contentKeyIdx + 9);
  if (colonIdx === -1) return null;
  const quoteIdx = partialToolJson.indexOf("\"", colonIdx + 1);
  if (quoteIdx === -1) return null;

  const content = readPartialJsonString(partialToolJson, quoteIdx);
  const framesKeyIdx = content.indexOf("\"frames\"");
  if (framesKeyIdx === -1) return null;
  const arrIdx = content.indexOf("[", framesKeyIdx);
  if (arrIdx === -1) return null;

  const frames: DesignFrameNode[] = [];
  const completed = extractBalancedObjects(content, arrIdx + 1);
  for (let i = 0; i < completed.length; i++) {
    const f = toValidFrame(completed[i], i);
    if (f) frames.push(f);
  }

  // Also check if there's an in-progress frame currently being streamed after the last completed frame!
  let lastDepthZeroEnd = arrIdx;
  let inStr = false;
  let esc = false;
  let depth = 0;
  for (let i = arrIdx + 1; i < content.length; i++) {
    const ch = content[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === "\"") inStr = false;
      continue;
    }
    if (ch === "\"") inStr = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      if (depth > 0) depth -= 1;
      if (depth === 0) lastDepthZeroEnd = i;
    }
  }

  if (depth > 0) {
    const tail = content.slice(lastDepthZeroEnd + 1);
    const openBrace = tail.indexOf("{");
    if (openBrace !== -1) {
      const partialSlice = tail.slice(openBrace);
      const numField = (key: string): number | null => {
        const m = partialSlice.match(new RegExp(`"${key}"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)`));
        return m ? Number(m[1]) : null;
      };
      const strField = (key: string): string | null => {
        const m = partialSlice.match(new RegExp(`"${key}"\\s*:\\s*"([^"\\\\]*)"`));
        return m ? m[1] : null;
      };
      const frameId = strField("id");
      const frameName = strField("name");
      const baseFrame = baseScene?.frames.find(
        (f) => (frameId && f.id === frameId) || (frameName && f.name === frameName),
      );
      const w = numField("width") ?? baseFrame?.width ?? null;
      const h = numField("height") ?? baseFrame?.height ?? null;
      const childrenIdx = partialSlice.indexOf("\"children\"");
      if ((w !== null && h !== null) || childrenIdx !== -1) {
        const childrenArrIdx = childrenIdx !== -1 ? partialSlice.indexOf("[", childrenIdx) : -1;
        const partialChildren: DesignChildNode[] = [];
        if (childrenArrIdx !== -1) {
          const objs = extractBalancedObjects(partialSlice, childrenArrIdx + 1);
          objs.forEach((o, ci) => {
            const c = toValidChild(o, ci);
            if (c) partialChildren.push(c);
          });
        }
        frames.push({
          id: frameId ?? baseFrame?.id ?? `stream-f-${frames.length}`,
          type: "frame",
          name: frameName ?? baseFrame?.name ?? `Frame ${frames.length + 1}`,
          x: numField("x") ?? baseFrame?.x ?? frames.length * 1140,
          y: numField("y") ?? baseFrame?.y ?? 1060,
          width: w ?? 1080,
          height: h ?? 1080,
          fill: strField("fill") ?? baseFrame?.fill ?? "#ffffff",
          stroke: strField("stroke") ?? baseFrame?.stroke ?? "#e4e4e7",
          radius: numField("radius") ?? baseFrame?.radius ?? 16,
          children: partialChildren,
        });
      }
    }
  }

  return frames.length > 0 ? { frames } : null;
}

function readJsonFieldString(raw: string, fieldName: string): string | null {
  const key = `"${fieldName}"`;
  const idx = raw.indexOf(key);
  if (idx === -1) return null;
  const colon = raw.indexOf(":", idx + key.length);
  if (colon === -1) return null;
  const quote = raw.indexOf("\"", colon + 1);
  if (quote === -1) return null;
  return readPartialJsonString(raw, quote);
}

/**
 * Parses a streaming `Edit` tool `partial_json` buffer (`{"file_path":"...","old_string":"...","new_string":"..."}`)
 * and patches matching frame(s) or children onto `baseScene` in real time.
 */
export function extractStreamingDesignEdit(
  partialToolJson: string,
  baseScene: DesignScene,
): DesignScene | null {
  if (!partialToolJson.includes("kanvas.design.json")) return null;
  const newStr = readJsonFieldString(partialToolJson, "new_string");
  if (!newStr) return null;

  // If new_string contains a full/partial frame object or `"frames": [...]`, reuse frame extraction
  if (newStr.includes("\"frames\"")) {
    const fakeWrite = JSON.stringify({ file_path: "kanvas.design.json", content: newStr });
    return extractStreamingDesignScene(fakeWrite, baseScene);
  }

  const oldStr = readJsonFieldString(partialToolJson, "old_string") ?? "";
  const idMatch = /"id"\s*:\s*"([^"]+)"/.exec(newStr) ?? /"id"\s*:\s*"([^"]+)"/.exec(oldStr);
  const nameMatch = /"name"\s*:\s*"([^"]+)"/.exec(newStr) ?? /"name"\s*:\s*"([^"]+)"/.exec(oldStr);

  // Locate target frame in baseScene
  let targetIdx = -1;
  if (idMatch) {
    targetIdx = baseScene.frames.findIndex((f) => f.id === idMatch[1]);
  }
  if (targetIdx === -1 && nameMatch) {
    targetIdx = baseScene.frames.findIndex((f) => f.name === nameMatch[1]);
  }
  if (targetIdx === -1 && oldStr.length > 12) {
    const snippet = oldStr.trim().slice(0, 60);
    targetIdx = baseScene.frames.findIndex((f) => JSON.stringify(f).includes(snippet));
  }
  if (targetIdx === -1) return null;

  const childrenIdx = newStr.indexOf("\"children\"");
  const arrStart = childrenIdx !== -1 ? newStr.indexOf("[", childrenIdx) : newStr.indexOf("[");
  const parsedObjs = arrStart !== -1 ? extractBalancedObjects(newStr, arrStart + 1) : [];

  // Check if parsedObjs are frames or children
  const validFrames = parsedObjs.map((o, i) => toValidFrame(o, i)).filter((x): x is DesignFrameNode => x !== null);
  if (validFrames.length > 0) {
    const nextFrames = [...baseScene.frames];
    const replacement = validFrames[0];
    nextFrames[targetIdx] = replacement;
    return { frames: nextFrames };
  }

  const validChildren = parsedObjs
    .map((o, i) => toValidChild(o, i))
    .filter((x): x is DesignChildNode => x !== null);
  if (validChildren.length === 0) return null;

  const nextFrames = baseScene.frames.map((f, idx) =>
    idx === targetIdx ? { ...f, children: validChildren } : f,
  );
  return { frames: nextFrames };
}
