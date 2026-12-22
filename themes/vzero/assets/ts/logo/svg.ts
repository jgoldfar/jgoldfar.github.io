/**
 * The drawing as an SVG file, from the display list: the turtle's screen
 * (SETSCREENSIZE) as the viewBox, one unit a screen unit, on the
 * background colour. Exact for PENPAINT lines, arcs, labels and FILLED
 * shapes (polygons); PENERASE
 * draws in the background colour (UCBLogo's own meaning), PENREVERSE as
 * paint (SVG has no XOR). FILL is pixel-based, so a drawing with fills is
 * saved as PNG only (the console checks before calling).
 */
import type { DisplayList, Painter, Shape } from "./display.ts";
import type { PenEvent } from "./events.ts";

export interface SvgOptions {
  /** The screen, in screen units. */
  readonly width: number;
  readonly height: number;
  readonly background: string;
  /** The thinnest line and the label size, in screen units (as they look on the sheet). */
  readonly minWidth: number;
  readonly labelSize: number;
  readonly font: string;
}

/** Short, exact enough numbers: three decimals, no "-0". */
const f = (n: number): string => String(Math.round(n * 1000) / 1000 + 0);

const escape = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function toSVG(list: DisplayList, o: SvgOptions): string {
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(-o.width / 2)} ${f(-o.height / 2)} ${f(o.width)} ${f(o.height)}" width="${f(o.width)}" height="${f(o.height)}">`,
    `<rect x="${f(-o.width / 2)}" y="${f(-o.height / 2)}" width="${f(o.width)}" height="${f(o.height)}" fill="${escape(o.background)}"/>`,
  ];
  const color = (s: PenEvent): string => escape(s.mode === "erase" ? o.background : s.color);
  const stroke = (s: PenEvent): string =>
    `fill="none" stroke="${color(s)}" stroke-width="${f(Math.max(o.minWidth, s.width))}" stroke-linecap="round" stroke-linejoin="round"`;
  // SVG's y runs down: every y is negated.
  const painter: Painter = {
    segments(d, start, end, style) {
      let path = "";
      let lx = NaN;
      let ly = NaN;
      for (let i = start; i < end; i += 4) {
        const x0 = d[i]!, y0 = d[i + 1]!, x1 = d[i + 2]!, y1 = d[i + 3]!;
        if (x0 !== lx || y0 !== ly) path += `M${f(x0)} ${f(-y0)}`;
        path += `L${f(x1)} ${f(-y1)}`;
        lx = x1;
        ly = y1;
      }
      out.push(`<path d="${path}" ${stroke(style)}/>`);
    },
    shape(e: Shape, style) {
      if (e.t === "label") {
        out.push(
          `<text x="${f(e.x)}" y="${f(-e.y)}" font-family="${escape(o.font)}" font-size="${f(o.labelSize)}" fill="${color(style)}">${escape(e.text)}</text>`,
        );
      } else if (e.t === "arc") {
        if (Math.abs(e.a) >= 360) {
          out.push(`<ellipse cx="${f(e.x)}" cy="${f(-e.y)}" rx="${f(e.rx)}" ry="${f(e.ry)}" ${stroke(style)}/>`);
          return;
        }
        const at = (h: number): string => {
          const r = (h * Math.PI) / 180;
          return `${f(e.x + e.rx * Math.sin(r))} ${f(-(e.y + e.ry * Math.cos(r)))}`;
        };
        const large = Math.abs(e.a) > 180 ? 1 : 0;
        const sweep = e.a > 0 ? 1 : 0; // clockwise, with y down
        out.push(`<path d="M${at(e.h)}A${f(e.rx)} ${f(e.ry)} 0 ${large} ${sweep} ${at(e.h + e.a)}" ${stroke(style)}/>`);
      }
      else if (e.t === "poly") {
        // FILLED goes behind everything drawn so far (the canvas uses
        // destination-over): just after the background, before earlier shapes.
        let points = "";
        for (let i = 0; i < e.pts.length; i += 2) points += `${i > 0 ? " " : ""}${f(e.pts[i]!)},${f(-e.pts[i + 1]!)}`;
        out.splice(2, 0, `<polygon points="${points}" fill="${escape(e.color)}" fill-rule="evenodd"/>`);
      }
      // "fill": not representable; the console saves those drawings as PNG.
    },
  };
  list.replay(painter);
  out.push("</svg>");
  return out.join("\n");
}
