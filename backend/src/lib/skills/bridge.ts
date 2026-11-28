import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

export const integrationTools = ["parse_linkedin_url", "render_approval_card", "fetch_post", "fetch_post_comments", "fetch_user_recent_comments", "fetch_post_engagers", "publish", "unpublish", "repost", "illustrate", "illustrate_set", "refine", "available_models", "card", "quote_card", "available_templates", "list_platform_connections", "get_post", "delete_post", "delete_comment", "create_reaction", "detector_spread"] as const;
const writes = new Set(["publish","unpublish","repost","delete_post","delete_comment","create_reaction"]);

export function validateIntegration(tool: string, args: Record<string,unknown>) {
  if (!integrationTools.includes(tool as typeof integrationTools[number])) throw new Error("Unknown integration tool.");
  if (writes.has(tool) && process.env.LINKEDIN_SKILLS_ALLOW_PUBLISH !== "true") throw new Error("LinkedIn publishing is disabled. Set LINKEDIN_SKILLS_ALLOW_PUBLISH=true to enable explicit approval actions; manual copy is available now.");
  if (writes.has(tool) && (!process.env.PUBLORA_API_KEY || !process.env.LINKEDIN_PLATFORM_ID)) throw new Error("Configure PUBLORA_API_KEY and LINKEDIN_PLATFORM_ID before approving a LinkedIn write.");
  for (const key of ["max_items","limit"]) if (args[key] !== undefined && (!Number.isInteger(args[key]) || Number(args[key])<1 || Number(args[key])>100)) throw new Error("Read requests are limited to 1–100 records per action.");
  // Users approve exact URLs; prevent local/network URLs from entering integrations.
  function check(value: unknown, key="") {
    if (Array.isArray(value)) return value.forEach((item)=>check(item,key));
    if (value && typeof value === "object") return Object.entries(value).forEach(([k,v])=>check(v,k));
    if (typeof value === "string" && /(?:url|uri)$/i.test(key)) {
      const url = new URL(value);
      if (url.protocol!=="https:" || url.username || url.password || url.port || url.hostname==="localhost" || /^(?:\d|\[)/.test(url.hostname) || url.hostname.endsWith(".local")) throw new Error("Only public HTTPS URLs are allowed.");
    }
    if (/^(?:path|file|output|api_key|token|base_url)$/i.test(key)) throw new Error("File paths and credentials cannot be supplied as tool arguments.");
  }
  check(args);
}

export async function runBridge(tool: string, args: Record<string,unknown> = {}) {
  const script = fileURLToPath(new URL("../../../scripts/linkedin-skills-bridge.py",import.meta.url));
  return new Promise<unknown>((resolve,reject)=>{
    const localPython=fileURLToPath(new URL(process.platform==="win32"?"../../../.venv-linkedin-skills/Scripts/python.exe":"../../../.venv-linkedin-skills/bin/python",import.meta.url));
    const child = spawn(process.env.LINKEDIN_SKILLS_PYTHON || (existsSync(localPython)?localPython:"python"),[script],{windowsHide:true,env:{...process.env,PYTHONIOENCODING:"utf-8"},stdio:["pipe","pipe","pipe"]});
    let output=""; let size=0;
    const timer=setTimeout(()=>{child.kill();reject(new Error("Integration timed out. Check provider history before retrying a write."));},240_000);
    child.stdout.on("data",(chunk:Buffer)=>{size+=chunk.length;if(size>2_000_000){child.kill();reject(new Error("Integration result exceeded its size limit."));}else output+=chunk.toString("utf8");});
    child.stderr.resume();
    child.on("error",(error)=>{clearTimeout(timer);reject(new Error(`Python integration unavailable: ${error.message}`));});
    child.on("close",()=>{clearTimeout(timer);try {const result=JSON.parse(output);if(result.error) reject(new Error(result.error));else resolve(result.result);}catch{reject(new Error("Integration did not return valid JSON. Check Python dependencies."));}});
    child.stdin.end(JSON.stringify({tool,args}));
  });
}
