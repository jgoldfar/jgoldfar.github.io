/**
 * Workspace state besides procedures and variables (which live in the
 * interpreter): property lists, and the names BURY hides from listings
 * (PO-style commands, CONTENTS, ERALL) without erasing them.
 *
 * Names are case-insensitive, as everywhere in Logo; a property keeps the
 * spelling it was first given, for PLIST.
 */
import { LogoList, type Datum } from "./types.ts";

export class Plists {
  private readonly lists = new Map<string, Map<string, { readonly prop: string; value: Datum }>>();

  put(list: string, prop: string, value: Datum): void {
    const key = list.toLowerCase();
    let props = this.lists.get(key);
    if (!props) this.lists.set(key, (props = new Map()));
    const p = props.get(prop.toLowerCase());
    if (p) p.value = value;
    else props.set(prop.toLowerCase(), { prop, value });
  }

  /** GPROP: undefined if there's no such property. */
  get(list: string, prop: string): Datum | undefined {
    return this.lists.get(list.toLowerCase())?.get(prop.toLowerCase())?.value;
  }

  remove(list: string, prop: string): void {
    const key = list.toLowerCase();
    const props = this.lists.get(key);
    if (!props) return;
    props.delete(prop.toLowerCase());
    if (props.size === 0) this.lists.delete(key);
  }

  /** PLIST: [prop value prop value ...], the newest property first, as UCBLogo. */
  plist(list: string): LogoList {
    const out: Datum[] = [];
    for (const { prop, value } of this.lists.get(list.toLowerCase())?.values() ?? []) out.unshift(prop, value);
    return LogoList.adopt(out);
  }

  /** The property lists that have any properties, lowercase. */
  names(): string[] {
    return [...this.lists.keys()];
  }

  erase(list: string): void {
    this.lists.delete(list.toLowerCase());
  }
}

/** Names hidden by BURY, lowercase, by kind. */
export class Buried {
  readonly procs = new Set<string>();
  readonly vars = new Set<string>();
  readonly plists = new Set<string>();
}

/**
 * A contents list, as PO, BURY, ERASE... take it: a word or a list of words
 * (procedure names), or [[procedures] [variables] [property lists]].
 */
export interface Contents {
  readonly procs: readonly string[];
  readonly vars: readonly string[];
  readonly plists: readonly string[];
}
