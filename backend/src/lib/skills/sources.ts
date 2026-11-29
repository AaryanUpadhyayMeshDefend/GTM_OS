import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { Pool } from "pg";
import { memoryPaths, type SkillId } from "./catalog.js";
import { meshdefendMemoryTemplates } from "./templates.js";

export const upstreamRoot = fileURLToPath(new URL("../../../../vendor/linkedin-skills/", import.meta.url));
// src/lib/skills and dist/lib/skills have the same depth relative to the project.
let resourcesPromise:Promise<string[]>|undefined;
export function resourcePaths(){return resourcesPromise??=scanResourcePaths();}
async function scanResourcePaths() {
  const files: string[] = ["SKILL.md"];
  async function walk(dir: string) {
    for (const item of await readdir(path.join(upstreamRoot,dir), { withFileTypes:true })) {
      const relative = `${dir}/${item.name}`;
      if (item.isDirectory()) await walk(relative);
      else if (item.name.endsWith(".md")) files.push(relative);
    }
  }
  await walk("references"); await walk("skills");
  return files;
}

import { resolveSharedBrandOwner } from "../../services/knowledge-brain.js";

export async function readResource(pool: Pool, owner: string, resource: string) {
  if (!(await resourcePaths()).includes(resource) && !memoryPaths.includes(resource as typeof memoryPaths[number])) throw new Error("Resource is outside the skill library.");
  if (memoryPaths.includes(resource as typeof memoryPaths[number])) {
    const memory = await pool.query("SELECT content FROM linkedin_skill_memory WHERE owner_oid=$1 AND path=$2",[resolveSharedBrandOwner(owner),resource]);
    if (memory.rows[0]) return memory.rows[0].content as string;
    if (meshdefendMemoryTemplates[resource]) return meshdefendMemoryTemplates[resource];
  }
  return readFile(path.join(upstreamRoot,resource),"utf8");
}

export async function loadSkillSources(pool: Pool, owner: string, skill: SkillId,documents?:Array<{path:string;content:string}>) {
  const paths = ["SKILL.md",`skills/${skill}/SKILL.md`, ...memoryPaths];
  return Promise.all(paths.map(async (resource) => ({path:resource,content:documents?.find(doc=>doc.path===resource)?.content??await readResource(pool,owner,resource)})));
}
