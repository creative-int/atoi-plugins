import { lstatSync } from "node:fs";
import { posix } from "node:path";
import { join } from "node:path";

import { lineOf, readText, refuse, repoFiles } from "./files.ts";

/** The anchor GitHub gives a heading. */
const anchorOf = (heading: string) =>
  heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");

function anchorsIn(text: string): Set<string> {
  const anchors = new Set<string>();
  for (const [, heading] of text.replace(/^```[\s\S]*?^```/gm, "").matchAll(/^#{1,6} +(.+?) *#*$/gm)) {
    const anchor = anchorOf(heading);
    let unique = anchor;
    for (let count = 1; anchors.has(unique); count += 1) unique = `${anchor}-${count}`;
    anchors.add(unique);
  }
  return anchors;
}

/** Follows every relative link and image in every Markdown page. Links to websites are not opened. */
export function checkLinks(root: string): string {
  const pages = repoFiles(root).filter((path) => path.endsWith(".md") && !lstatSync(join(root, path)).isSymbolicLink());
  let count = 0;
  for (const page of pages) {
    const raw = readText(root, page);
    const blank = (match: string) => match.replace(/[^\n]/g, " ");
    const text = raw.replace(/^```[\s\S]*?^```/gm, blank).replace(/`[^`\n]*`(?!\]\()/g, blank);
    const links = [...text.matchAll(/\]\(<?([^)\s>]+)>?(?: "[^"]*")?\)/g), ...text.matchAll(/(?:src|href)="([^"]+)"/g), ...text.matchAll(/^\[[^\]]+\]: +(\S+)/gm)];
    // A person gets the skill without the rest of the repository.
    const skill = /^plugins\/[^/]+\/skills\/[^/]+\//.exec(page)?.[0];
    for (const link of links) {
      if (/^[a-z][a-z+.-]*:/i.test(link[1])) continue;
      const fail = (message: string) => refuse(`${page}:${lineOf(raw, link.index)} the link ${link[1]} ${message}`);
      const [file, anchor] = link[1].split("#");
      const target = file ? posix.normalize(posix.join(posix.dirname(page), decodeURIComponent(file))) : page;
      if (target.startsWith("..") || file.startsWith("/")) fail("leaves the repository");
      if (skill && !target.startsWith(skill)) fail("leaves the skill, and an installed skill is alone");
      if (!lstatSync(join(root, target), { throwIfNoEntry: false })) fail("leads to no file");
      if (anchor && target.endsWith(".md") && !anchorsIn(readText(root, target)).has(anchor)) fail("leads to no heading");
      count += 1;
    }
  }
  return `${count} relative links in ${pages.length} pages lead to a file and a heading`;
}
