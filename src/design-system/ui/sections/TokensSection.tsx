import { useMemo } from "react";
import { useLang } from "../../../i18n";
import { sectionMarkdown } from "../../markdown";
import { buildTokens, type Token, type TokenGroup } from "../../tokens";
import type { PanelContext, SectionProps } from "../context";
import { SectionShell } from "../Section";

const SCALE_STEP = /^--color-(.+)-(\d+)$/;
const BRAND_ORDER = ["--color-primary", "--color-secondary", "--color-tertiary", "--color-neutral"];

function Visual({ group, token }: { group: TokenGroup["id"]; token: Token }) {
  switch (group) {
    case "color":
      return <span className="ds-tvis ds-tvis-swatch" style={{ background: token.value }} />;
    case "radius":
      return <span className="ds-tvis ds-tvis-radius" style={{ borderRadius: token.value }} />;
    case "space":
      return (
        <span className="ds-tvis ds-tvis-space">
          <i style={{ width: token.value }} />
        </span>
      );
    case "shadow":
      return <span className="ds-tvis ds-tvis-shadow" style={{ boxShadow: token.value }} />;
    case "font":
      return (
        <span className="ds-tvis ds-tvis-font" style={{ fontFamily: token.value }}>
          Aa
        </span>
      );
    default:
      return <span className="ds-tvis" />;
  }
}

interface TokenTableProps {
  group: TokenGroup["id"];
  tokens: Token[];
  ctx: PanelContext;
}

/** One row per token: preview, what it is for, its name and its value. Click copies `var(--name)`. */
function TokenTable({ group, tokens, ctx }: TokenTableProps) {
  const { tr } = useLang();
  const seen = new Set<string>();
  return (
    <div className="ds-ttable">
      <div className="ds-trow ds-thead" aria-hidden="true">
        <span />
        <span>{tr("Role", "Peran")}</span>
        <span>{tr("Token", "Token")}</span>
        <span className="ds-tvalue">{tr("Value", "Nilai")}</span>
      </div>
      {tokens.map((token) => {
        // Repeated generic roles (e.g. every spacing step) are only spelled out once.
        const label = seen.has(token.usage) ? "" : token.usage;
        seen.add(token.usage);
        const key = `token:${token.name}`;
        return (
          <button key={token.name} type="button" className="ds-trow" onClick={() => ctx.copy(key, `var(${token.name})`)}>
            <Visual group={group} token={token} />
            <span className="ds-tlabel">{label}</span>
            <code>{token.name}</code>
            <span className="ds-tvalue">{ctx.copied === key ? tr("Copied", "Disalin") : token.value}</span>
          </button>
        );
      })}
    </div>
  );
}

/** One ramp per palette; the dot marks the step that equals the palette's base color. */
function ScaleStrips({ tokens, ctx }: { tokens: Token[]; ctx: PanelContext }) {
  const bases = new Map(tokens.filter((t) => !SCALE_STEP.test(t.name)).map((t) => [t.name, t.value.toLowerCase()]));
  const palettes = new Map<string, Token[]>();
  for (const token of tokens) {
    const match = SCALE_STEP.exec(token.name);
    if (match) palettes.set(match[1], [...(palettes.get(match[1]) ?? []), token]);
  }
  return (
    <>
      {[...palettes].map(([name, steps]) => {
        const baseHex = bases.get(`--color-${name}`);
        const matches = steps.filter((t) => t.value.toLowerCase() === baseHex);
        const baseToken = matches.find((t) => t.name.endsWith("-500")) ?? matches[0];
        return (
        <div key={name} className="ds-tscale">
          <span className="ds-tscale-name">{name}</span>
          <div className="ds-tscale-strip">
            {steps.map((token) => {
              const key = `token:${token.name}`;
              const step = SCALE_STEP.exec(token.name)?.[2];
              const isBase = token === baseToken;
              return (
                <button
                  key={token.name}
                  type="button"
                  className="ds-tscale-cell"
                  title={`${token.name} ${token.value}`}
                  onClick={() => ctx.copy(key, `var(${token.name})`)}
                >
                  <span className="ds-tscale-chip" style={{ background: token.value }}>
                    {isBase && <i />}
                  </span>
                  <small>{ctx.copied === key ? "✓" : step}</small>
                </button>
              );
            })}
          </div>
        </div>
        );
      })}
    </>
  );
}

export function TokensSection({ ds, ctx }: SectionProps) {
  const { tr } = useLang();
  const groups = useMemo(() => buildTokens(ds).filter((g) => g.id !== "type"), [ds]);
  const total = groups.reduce((n, g) => n + g.tokens.length, 0);
  return (
    <SectionShell
      id="tokens"
      icon="sliders"
      title={tr("Tokens", "Token")}
      meta={tr(`${total} tokens`, `${total} token`)}
      markdown={sectionMarkdown("tokens", ds)}
      ctx={ctx}
    >
      <p className="ds-lede">
        {tr(
          "The only values agents may use. Locking writes them to DESIGN.md and design-tokens.css.",
          "Satu-satunya nilai yang boleh dipakai agen. Saat dikunci, ditulis ke DESIGN.md dan design-tokens.css.",
        )}
      </p>
      {groups.map((group) => {
        if (group.id !== "color") {
          return (
            <div key={group.id} className="ds-token-group">
              <span className="ds-subhead">{group.title}</span>
              <TokenTable group={group.id} tokens={group.tokens} ctx={ctx} />
            </div>
          );
        }
        const base = group.tokens.filter((t) => !SCALE_STEP.test(t.name));
        const palette = BRAND_ORDER.flatMap((name) => base.filter((t) => t.name === name));
        const ui = base.filter((t) => !BRAND_ORDER.includes(t.name));
        const scales = group.tokens.filter((t) => SCALE_STEP.test(t.name));
        return (
          <div key={group.id} className="ds-token-group">
            <span className="ds-subhead">{group.title}</span>
            {!palette.some((t) => t.name === "--color-primary") && (
              <p className="ds-note">
                {tr(
                  "No brand primary detected: the page has no dominant colored hue, so the darkest neutral acts as the brand color.",
                  "Brand primary tidak terdeteksi: halaman tidak punya warna berwarna yang dominan, jadi netral paling gelap dipakai sebagai warna brand.",
                )}
              </p>
            )}
            <span className="ds-tsub">{tr("Palette", "Palet")}</span>
            <TokenTable group="color" tokens={palette} ctx={ctx} />
            <span className="ds-tsub">{tr("Interface roles", "Peran antarmuka")}</span>
            <TokenTable group="color" tokens={ui} ctx={ctx} />
            <span className="ds-tsub">{tr("Scales", "Skala")}</span>
            <ScaleStrips tokens={[...palette, ...scales]} ctx={ctx} />
          </div>
        );
      })}
    </SectionShell>
  );
}
