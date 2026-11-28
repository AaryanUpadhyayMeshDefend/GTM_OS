import type {Pool} from "pg";
export async function assertRunActive(pool:Pool,runId:string,owner:string){
  if((await pool.query("SELECT 1 FROM linkedin_cancelled_runs WHERE run_id=$1 AND owner_oid=$2",[runId,owner])).rowCount)throw new Error("Draft request was cancelled.");
}
